import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, readdirSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createAppAccess } from '../apps/api/src/access.ts';
function fixture(t: {after: (fn:()=>void)=>void}) {
  const dir = mkdtempSync(join(tmpdir(), 'credential-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const statePath = join(dir,'private','state.json');
  let time = 1000;
  return {statePath,eventPath:join(dir,'private','events.json'),now:()=>time,advance:(ms:number)=>{time+=ms;}};
}
test('validates six digits and confirmation', async t => {
  const f = fixture(t), a = createAppAccess(f);
  for (const [pin, confirmation] of [['12345','12345'],['abcdef','abcdef'],['123456','654321'],['1234567','1234567']])
    await assert.rejects(a.replaceCredential(pin, confirmation));
  assert.equal(a.configured(),false);
  await a.replaceCredential('012345','012345');
  await a.verifyPin('012345');
});
test('stores a salted verifier outside the database', async t => {
  const f = fixture(t), a = createAppAccess(f);
  await a.replaceCredential('123456','123456');
  const first = readFileSync(f.statePath,'utf8');
  assert.equal(first.includes('123456'),false);
  assert.equal(statSync(f.statePath).mode & 0o777, 0o600);
  assert.equal(statSync(join(f.statePath,'..')).mode & 0o777, 0o700);
  await a.replaceCredential('123456','123456');
  assert.notEqual(readFileSync(f.statePath,'utf8'),first);
  await createAppAccess(f).verifyPin('123456');
});
test('persists a shared attempt budget', async t => {
  const f = fixture(t), a = createAppAccess(f);
  await a.replaceCredential('123456','123456');
  for (let i=0;i<5;i++) await assert.rejects(a.verifyPin('000000'));
  assert.equal(a.retryAt(),31000);
  const history=()=>JSON.parse(readFileSync(f.eventPath,'utf8'));
  assert.deepEqual(history(),[{type:'pin_cooldown',at:new Date(f.now()).toISOString()}]);
  const reopened = createAppAccess(f);
  assert.equal(reopened.retryAt(),a.retryAt());
  await assert.rejects(reopened.verifyPin('123456'), {status:429});
  f.advance(30000);
  await reopened.verifyPin('123456');
  assert.equal(reopened.retryAt(),0);
  assert.deepEqual(history(),[{type:'pin_cooldown',at:new Date(1000).toISOString()}]);
});

test('PIN history keeps only the latest 100 private events after restart',async t=>{
  const f=fixture(t),access=createAppAccess(f);
  await access.replaceCredential('123456','123456');
  const previous=Array.from({length:100},(_,i)=>({type:'pin_cooldown',at:new Date(i).toISOString()}));
  writeFileSync(f.eventPath,JSON.stringify(previous));
  access.close();
  const reopened=createAppAccess(f),{token}=await reopened.unlock('123456');
  await assert.rejects(reopened.changePin(token,'123456','654321','012345'));
  assert.deepEqual(JSON.parse(readFileSync(f.eventPath,'utf8')),previous);
  await reopened.changePin(token,'123456','654321','654321');
  assert.equal(reopened.status(token).unlocked,false);
  assert.deepEqual(JSON.parse(readFileSync(f.eventPath,'utf8')),[...previous.slice(1),{type:'pin_changed',at:new Date(f.now()).toISOString()}]);
  assert.equal(statSync(f.eventPath).mode&0o777,0o600);
});

test('an event write failure reports a sanitized warning and keeps PIN revocation',async t=>{
  const f=fixture(t),access=createAppAccess(f);
  await access.replaceCredential('123456','123456');
  const {token}=await access.unlock('123456');
  const rename=fs.renameSync;
  const replacement=t.mock.method(fs,'renameSync',(from:fs.PathLike,to:fs.PathLike)=>{
    if(to===f.eventPath)throw Error('Simulated failure replacing the event log');
    rename(from,to);
  });
  syncBuiltinESMExports();
  t.after(()=>{replacement.mock.restore();syncBuiltinESMExports();});
  const warning=t.mock.method(console,'warn',()=>{});
  await access.changePin(token,'123456','654321','654321');
  assert.equal(access.status(token).unlocked,false);
  assert.deepEqual(warning.mock.calls.map(call=>call.arguments),[['Could not record local security history. Check access directory permissions.']]);
  assert.deepEqual(readdirSync(dirname(f.eventPath)),['state.json']);
  await assert.rejects(access.unlock('123456'),{code:'invalid_pin'});
  await access.unlock('654321');
});
test('rejects invalid credential state', async t => {
  const f = fixture(t), a = createAppAccess(f);
  await a.replaceCredential('123456','123456');
  for (const body of ['{','{}',JSON.stringify({...JSON.parse(readFileSync(f.statePath,'utf8')),N:2**30})]) {
    writeFileSync(f.statePath,body);
    const corrupt = createAppAccess(f);
    assert.equal(corrupt.recoveryRequired(),true);
    await assert.rejects(corrupt.verifyPin('123456'));
  }
});
test('parallel failures cannot evade the attempt budget', async t => {
  const f=fixture(t), a=createAppAccess(f);
  await a.replaceCredential('123456','123456');
  const results=await Promise.allSettled(Array.from({length:10},()=>a.verifyPin('000000')));
  assert.equal(results.every(r=>r.status==='rejected'),true);
  assert.equal(a.retryAt(),31000);
  await assert.rejects(a.verifyPin('123456'), {status:429});
});

test('credential JSON requires string salt and verifier values',async t=>{
 const f=fixture(t),a=createAppAccess(f);await a.replaceCredential('123456','123456');
 const saved=JSON.parse(readFileSync(f.statePath,'utf8'));
 for(const field of ['salt','key']) {
  writeFileSync(f.statePath,JSON.stringify({...saved,[field]:[saved[field]]}));
  const invalid=createAppAccess(f);assert.equal(invalid.recoveryRequired(),true);await assert.rejects(invalid.verifyPin('123456'));
 }
});
