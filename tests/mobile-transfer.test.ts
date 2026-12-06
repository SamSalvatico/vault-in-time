import {test} from 'node:test';
import assert from 'node:assert/strict';
import {closeSync,existsSync,mkdtempSync,openSync,readFileSync,readdirSync,rmSync,statSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {TestContext} from 'node:test';
import {parseBackupDocument} from '../apps/mobile/src/backup-document.ts';
import {createExportStaging} from '../apps/mobile/src/export-staging.ts';
import { createTranslator, restoreResultText, syncStatusText } from '../packages/i18n/src/index.ts';

test('active restore and sync text comes from stable status in Italian', () => {
  const t = createTranslator('it');
  assert.match(restoreResultText(t, 'succeeded'), /^Set di dati sostituito/);
  assert.match(restoreResultText(t, 'not-applied'), /^La sostituzione non è stata applicata/);
  assert.equal(syncStatusText(t, 'pending'), 'Modifiche in attesa');
});
test('selected JSON documents cannot invoke the private recovery action or cancellation sentinel',()=>{
  for(const json of ['"recovery"','null','[]','1','true','"backup"'])assert.throws(()=>parseBackupDocument(json),/backup object/i);
  assert.deepEqual(parseBackupDocument('{"application":"Financial Life"}'),{application:'Financial Life'});
});

function stagedExports(t:TestContext) {
  const directory=mkdtempSync(join(tmpdir(),'android-export-'));
  const cache=mkdtempSync(join(tmpdir(),'android-old-cache-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  t.after(()=>rmSync(cache,{recursive:true,force:true}));
  const day=86400000;
  let now=Date.UTC(2026,0,1),sequence=0,partialWrite=false,handedOff:string|undefined;
  let receive:(path:string)=>Promise<void>=async()=>{};
  function file(name:string,parent=directory) {
    const uri=join(parent,name);
    return {name,uri,get exists(){return existsSync(uri);},get modificationTime(){return statSync(uri).mtimeMs;},
      create:()=>closeSync(openSync(uri,'wx')),delete:()=>rmSync(uri),write(contents:string){
        writeFileSync(uri,partialWrite?contents.slice(0,4):contents);
        utimesSync(uri,now/1000,now/1000);
        if(partialWrite)throw Error('Partial write');
      }};
  }
  const exports=createExportStaging({
    list:()=>readdirSync(directory).map(name=>file(name)),
    listLegacy:()=>readdirSync(cache).map(name=>file(name,cache)),file,now:()=>now,
    newId:()=>`a1000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`,
    share:async path=>{handedOff=path;await receive(path);},
  });
  return {exports,directory,cache,day,advance:(ms:number)=>now+=ms,
    breakWrite:()=>partialWrite=true,receive:(work:typeof receive)=>receive=work,handedOff:()=>handedOff};
}

test('a partial write or failed handoff removes its staged export',async t=>{
  for(const failure of ['write','handoff']){
    const f=stagedExports(t);
    if(failure==='write')f.breakWrite();
    else f.receive(async()=>{throw Error('Could not launch chooser');});
    await assert.rejects(f.exports.share({accounts:[]},'backup'));
    if(failure==='write')assert.equal(f.handedOff(),undefined);
    assert.deepEqual(readdirSync(f.directory),[]);
  }
});

test('chooser completion retains exports for delayed readers and cleanup expires only staged files',async t=>{
  const f=stagedExports(t),unrelated=join(f.directory,'unrelated.json');
  writeFileSync(unrelated,'keep');utimesSync(unrelated,0,0);
  // Expo resolves both a cancelled chooser and an accepted handoff without a result.
  await f.exports.share({accounts:[]},'backup');const cancelled=f.handedOff()!;
  await f.exports.share({accounts:[{name:'Synthetic'}]},'sync-recovery');const selected=f.handedOff()!;
  assert.match(cancelled,/vault-in-time-backup-/);
  assert.match(selected,/vault-in-time-sync-recovery-/);
  f.advance(f.day-1000);f.exports.prune();
  assert.equal(existsSync(cancelled),true);
  assert.equal(JSON.parse(readFileSync(selected,'utf8')).accounts[0].name,'Synthetic');
  f.advance(1001);
  await f.exports.share({accounts:[]},'backup');
  assert.equal(existsSync(cancelled),false);assert.equal(existsSync(selected),false);
  assert.equal(readFileSync(unrelated,'utf8'),'keep');
});
test('upgrade cleanup expires old exports in the cache root and preserves other entries',t=>{
  const f=stagedExports(t);
  const oldStaged=join(f.directory,'financial-life-backup-a1000000-0000-4000-8000-000000000001.json');
  writeFileSync(oldStaged,'synthetic');utimesSync(oldStaged,0,0);
  const expired=join(f.cache,'financial-life-backup-1767052800000.json');
  const recent=join(f.cache,'financial-life-sync-recovery-1767225600000.json');
  const unrelated=join(f.cache,'financial-life-metadata-1767052800000.json');
  for(const path of [expired,recent,unrelated])writeFileSync(path,'synthetic');
  utimesSync(expired,1767052800,1767052800);utimesSync(recent,1767225600,1767225600);utimesSync(unrelated,0,0);
  f.exports.prune();
  assert.equal(existsSync(oldStaged),false);
  assert.equal(existsSync(expired),false);
  assert.equal(existsSync(recent),true);
  assert.equal(existsSync(unrelated),true);
});
