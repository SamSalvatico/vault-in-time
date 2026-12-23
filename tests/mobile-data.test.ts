import { test } from 'node:test';
import assert from 'node:assert/strict';
import NativeDatabase from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '@financial-life/data/node/db';
import { openExpoDatabase } from '@financial-life/data/expo';
import { migrations } from '@financial-life/data/migrations';
import { sha256 } from '@financial-life/data/portable/crypto';
import { createBackupService } from '@financial-life/data/portable/backups';
import { createMetadata, listRecords, saveBatch, saveManualTransaction, saveOpeningPosition, mutateRecord } from '@financial-life/data/portable/records';
import { holdingsAt, realizedProfitLoss } from '@financial-life/data/portable/reports';
import { createBackup as desktopBackup, previewRestore as desktopPreview, restoreBackup as desktopRestore } from '@financial-life/data/node/backups';
import { monthlyReview, saveReviewEvidence, decideReviewCheck, completeReviewAccount, completeMonthlyReview } from '@financial-life/data/node/reviews';
import { emptyReviewEvidence } from '@financial-life/domain/reviews';

// Exercise the Expo sync API contract over real SQLite. Native checks also run this adapter on Android.
export function openNative(name: string) {
  const native = new NativeDatabase(name);
  return {
    execSync(sql: string) { native.exec(sql); },
    getAllSync<T>(sql: string, ...params: any[]): T[] { const statement=native.prepare(sql); if (!statement.reader) {statement.run(...params);return [];} return statement.all(...params) as T[]; },
    prepareSync(sql: string) {
      const statement = native.prepare(sql);
      return {
        executeSync(...params: any[]) {
          if (statement.reader) { const rows = statement.all(...params); return { getAllSync: () => rows, getFirstSync: () => rows[0], changes:0, lastInsertRowId:0 }; }
          const result = statement.run(...params);
          return { ...result, getAllSync: () => [], getFirstSync: () => null };
        },
        finalizeSync() {},
      };
    },
    closeSync() { native.close(); },
  };
}
const mobile = (name=':memory:') => openExpoDatabase(openNative, name);
const backups = createBackupService(()=>mobile(), '0.1.0');
const config = {staleDays:7,priceDateGapDays:7};
function seed(db: ReturnType<typeof mobile>) {
  const account = createMetadata(db,'accounts',{name:'Broker',institution:'Bank',kind:'broker',holdsCash:true});
  const instrument = createMetadata(db,'instruments',{name:'Bond',assetType:'bond',exposure:'government-bonds',quotation:'percentage'});
  saveBatch(db,{kind:'cash',rows:[{accountId:account.id,date:'2026-10-01',balance:'-123.45'}]});
  const buy=saveManualTransaction(db,{accountId:account.id,instrumentId:instrument.id,date:'2026-10-02',action:'buy',quantity:'1000.1234',quote:'98',fee:'2',actualTotal:'990.1234',saveId:'buy'});
  const sell=saveManualTransaction(db,{accountId:account.id,instrumentId:instrument.id,date:'2026-10-03',action:'sell',quantity:'200',quote:'99',fee:'1',actualTotal:null,saveId:'sell'});
  return {account,instrument,buy,sell};
}
test('portable SHA-256 matches Node including Unicode evidence',()=>{
  for(const value of ['', 'Financial Life', '€ 📈 è 中文', 'x'.repeat(100000)]) assert.equal(sha256(value),createHash('sha256').update(value).digest('hex'));
});
test('bundled migrations are byte-identical to desktop SQL assets',()=>{
  const names=readdirSync('packages/data/migrations').filter(n=>n.endsWith('.sql')).sort();
  assert.equal(migrations.length,names.length);
  names.forEach((name,i)=>assert.equal(migrations[i].sql,readFileSync('packages/data/migrations/'+name,'utf8')));
});
test('Expo adapter matches desktop financial results and rejects invalid histories',()=>{
  const db=mobile(), desktop=openDatabase(':memory:');
  try {
    const {buy,account}=seed(db), b=backups.createBackup(db,config);
    const p=desktopPreview(desktop,b,config); desktopRestore(desktop,b,config,p.token,'parity');
    assert.deepEqual(holdingsAt(db,'2026-10-31',{includeCash:true}),holdingsAt(desktop,'2026-10-31',{includeCash:true}));
    assert.equal(listRecords(db,'cash')[0].balance,'-123.45');
    assert.throws(()=>mutateRecord(db,'transactions',[buy.id]));
    assert.throws(()=>mutateRecord(db,'accounts',[account.id]));
    assert.deepEqual(backups.createBackup(db,config).data,b.data);
  } finally {db.close();desktop.close();}
});
test('nested transactions roll back financial writes and native reopen retains committed data',()=>{
  const dir=mkdtempSync(join(tmpdir(),'expo-data-')),path=join(dir,'db.sqlite');let db=mobile(path);
  try {
    seed(db); const before=backups.createBackup(db,config).data;
    assert.throws(()=>db.transaction(()=>{ db.exec("UPDATE accounts SET name='Temporary'");db.transaction(()=>{db.exec("UPDATE accounts SET institution='Temporary'");throw new Error('interrupt');}).immediate();}).immediate());
    assert.deepEqual(backups.createBackup(db,config).data,before);
    db.close();db=mobile(path);assert.deepEqual(backups.createBackup(db,config).data,before);
  } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});
test('desktop completion evidence round trips through mobile restore, edit, export and desktop restore',()=>{
  const desktop=openDatabase(':memory:'),db=mobile(),target=openDatabase(':memory:');
  try {
    const {account}=seed(desktop), options={today:'2026-11-29',staleDays:7};
    const stock=createMetadata(desktop,'instruments',{name:'Imported shares',assetType:'stock',exposure:'equity',quotation:'per-unit'});
    const opening=saveOpeningPosition(desktop,{accountId:account.id,instrumentId:stock.id,date:'2026-10-10',quantity:'10',remainingCost:'100',sourceReference:'Broker statement'});
    saveManualTransaction(desktop,{accountId:account.id,instrumentId:stock.id,date:'2026-10-20',action:'sell',quantity:'4',quote:'15',fee:'0',actualTotal:null});
    monthlyReview(desktop,'2026-10',options);
    saveReviewEvidence(desktop,'2026-10',account.id,{...emptyReviewEvidence(),balanceDate:'2026-10-31',reference:'Retained statement',cash:'-123.45',positions:[{label:'Deleted instrument',instrumentId:null,quantity:'12'}]},options);
    const r=monthlyReview(desktop,'2026-10',options);
    for(const c of r.accounts[0].checks)decideReviewCheck(desktop,'2026-10',account.id,c.key,{decision:c.issues.length?'exception':'ok',reason:c.issues.length?'Inspected missing evidence':'',fingerprint:c.fingerprint},options);
    completeReviewAccount(desktop,'2026-10',account.id,options);completeMonthlyReview(desktop,'2026-10',options);
    const b=desktopBackup(desktop,config),p=backups.previewRestore(db,b,config);
    backups.restoreBackup(db,b,config,p.token,'from-desktop');
    assert.deepEqual(backups.createBackup(db,config).data,b.data);
    assert.deepEqual(listRecords(db,'openingPositions'),[opening]);
    const filter={includeCash:false,instrumentId:stock.id};
    const holding=holdingsAt(db,'2026-10-31',filter).holdings[0];
    assert.equal(holding.firstTrackedDate,'2026-10-10');
    assert.equal(holding.remainingCost,'60');
    assert.equal(realizedProfitLoss(db,'2026-10-01','2026-10-31',filter).total.profitLoss,'20');
    mutateRecord(db,'accounts',[account.id],{name:'Edited on phone'});
    monthlyReview(db,'2026-10',options);
    const exported=backups.createBackup(db,config),preview=desktopPreview(target,exported,config);
    desktopRestore(target,exported,config,preview.token,'from-phone');
    assert.deepEqual(desktopBackup(target,config).data,exported.data);
    assert.deepEqual(exported.data.review_versions,b.data.review_versions);
  } finally {desktop.close();db.close();target.close();}
});
test('replacement rollback, preview invalidation, recovery rotation and durable retry match desktop',()=>{
  const db=mobile(),incoming=mobile();
  try {
    seed(db);const original=backups.createBackup(db,config),empty=backups.createBackup(incoming,config);
    let p=backups.previewRestore(db,empty,config);db.exec("UPDATE accounts SET name='Changed'");
    assert.throws(()=>backups.restoreBackup(db,empty,config,p.token,'stale'),/preview/i);
    p=backups.previewRestore(db,empty,config);
    db.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON accounts BEGIN SELECT RAISE(ABORT,'injected interruption'); END");
    assert.throws(()=>backups.restoreBackup(db,empty,config,p.token,'fail'),/interruption/);
    assert.equal(backups.backupStatus(db).recovery,null);assert.equal(listRecords(db,'transactions').length,2);
    db.exec('DROP TRIGGER fail_delete');p=backups.previewRestore(db,empty,config);
    backups.restoreBackup(db,empty,config,p.token,'replace');const recovery=backups.backupStatus(db).recovery;
    backups.restoreBackup(db,empty,config,p.token,'replace');assert.deepEqual(backups.backupStatus(db).recovery,recovery);
    assert.equal(recovery?.counts.transactions,original.data.transactions.length);
    p=backups.previewRestore(db,'recovery',config);backups.restoreBackup(db,'recovery',config,p.token,'recover');
    assert.equal(listRecords(db,'accounts')[0].name,'Changed');
    for(const bad of [{...original,formatVersion:2},{...original,checksum:'0'.repeat(64)}])assert.throws(()=>backups.previewRestore(db,bad,config));
  } finally {db.close();incoming.close();}
});

test('in-flight quote response cannot mutate a replacement dataset',async()=>{
  const {fetchPrices}=await import('@financial-life/data/portable/prices');
  const db=mobile();
  try {
    const {instrument}=seed(db);
    mutateRecord(db,'instruments',[instrument.id],{eodhdTicker:'BOND',eodhdExchange:'MI',eodhdQuotationConfirmed:true});
    let release!:(value:{date:string;quote:string})=>void;
    const response=new Promise<{date:string;quote:string}>(resolve=>{release=resolve;});
    const fetching=fetchPrices(db,[instrument.id],'2026-10-20',7,()=>response);
    await Promise.resolve();
    const b=backups.createBackup(db,config),p=backups.previewRestore(db,b,config);
    backups.restoreBackup(db,b,config,p.token,'during-fetch');
    release({date:'2026-10-20',quote:'100'});
    const rows=await fetching;assert.equal(rows[0].status,'failed');
    assert.equal(backups.createBackup(db,config).data.eodhd_results.length,0);
  }finally{db.close();}
});

test('a legacy desktop backup restores without losing existing evidence',()=>{
  const fixture=JSON.parse(readFileSync('apps/mobile/src/native-fixture.json','utf8'));
  const expected={...fixture.backup.data, pension_funds: [], pension_snapshots: [],opening_positions:[],broker_import_formats:[]};
  const db=mobile(),desktop=openDatabase(':memory:');
  try{
    for(const rows of Object.values(fixture.backup.data))assert.ok((rows as unknown[]).length>0);
    const p=backups.previewRestore(db,fixture.backup,config);backups.restoreBackup(db,fixture.backup,config,p.token,'all-tables');
    assert.deepEqual(backups.createBackup(db,config).data,expected);
    assert.deepEqual(holdingsAt(db,'2026-10-31',{includeCash:true}),fixture.report);
    const exported=backups.createBackup(db,config),preview=desktopPreview(desktop,exported,config);
    desktopRestore(desktop,exported,config,preview.token,'all-tables-desktop');
    assert.deepEqual(desktopBackup(desktop,config).data,expected);
  }finally{db.close();desktop.close();}
});
test('newer native database schema is rejected without resetting data',()=>{
  const dir=mkdtempSync(join(tmpdir(),'expo-newer-')),path=join(dir,'db.sqlite');
  const native=new NativeDatabase(path);native.exec('PRAGMA user_version=999; CREATE TABLE future_record(value TEXT); INSERT INTO future_record VALUES(\'preserve\')');native.close();
  try{assert.throws(()=>mobile(path),/newer schema/);const verify=new NativeDatabase(path);assert.deepEqual(verify.prepare('SELECT * FROM future_record').all(),[{value:'preserve'}]);verify.close();}finally{rmSync(dir,{recursive:true,force:true});}
});

test('queued quote requests keep their origin generation while waiting for another fetch',async()=>{
  const {fetchPrices}=await import('@financial-life/data/portable/prices');const db=mobile();
  try{
    const {instrument}=seed(db);mutateRecord(db,'instruments',[instrument.id],{eodhdTicker:'BOND',eodhdExchange:'MI',eodhdQuotationConfirmed:true});
    let release!:(value:{date:string;quote:string})=>void;
    const pending=new Promise<{date:string;quote:string}>(resolve=>{release=resolve;});
    const first=fetchPrices(db,[instrument.id],'2026-10-20',7,()=>pending);
    await Promise.resolve();
    const second=fetchPrices(db,[instrument.id],'2026-10-21',7,async()=>({date:'2026-10-21',quote:'101'}));
    const b=backups.createBackup(db,config),p=backups.previewRestore(db,b,config);backups.restoreBackup(db,b,config,p.token,'queued-restore');
    release({date:'2026-10-20',quote:'100'});await first;await second.catch(()=>[]);
    assert.equal(backups.createBackup(db,config).data.eodhd_results.length,0);
  }finally{db.close();}
});

test('portable histories and full backups do not require ES2023 array copying methods',()=>{
  const saved=Array.prototype.toSorted;
  try{
    delete (Array.prototype as any).toSorted;
    const db=mobile();try{seed(db);assert.doesNotThrow(()=>backups.createBackup(db,config));}finally{db.close();}
  }finally{Array.prototype.toSorted=saved;}
});

test('queued quote request cannot silently switch to a newly confirmed listing',async()=>{
  const {fetchPrices}=await import('@financial-life/data/portable/prices');const db=mobile();
  try{
    const {instrument}=seed(db);mutateRecord(db,'instruments',[instrument.id],{eodhdTicker:'OLD',eodhdExchange:'MI',eodhdQuotationConfirmed:true});
    let release!:(value:{date:string;quote:string})=>void;const waiting=new Promise<{date:string;quote:string}>(resolve=>{release=resolve;});
    const first=fetchPrices(db,[instrument.id],'2026-10-20',7,()=>waiting);await Promise.resolve();
    let requests=0;const second=fetchPrices(db,[instrument.id],'2026-10-21',7,async()=>{requests++;return {date:'2026-10-21',quote:'101'};});
    mutateRecord(db,'instruments',[instrument.id],{eodhdTicker:'NEW',eodhdQuotationConfirmed:true});
    release({date:'2026-10-20',quote:'100'});await first;await second;
    assert.equal(requests,0);assert.equal(backups.createBackup(db,config).data.eodhd_results.length,0);
  }finally{db.close();}
});
test('a stale multi-instrument fetch stops before making further provider requests',async()=>{
  const {fetchPrices}=await import('@financial-life/data/portable/prices');const db=mobile();
  try{
    const {instrument}=seed(db);mutateRecord(db,'instruments',[instrument.id],{eodhdTicker:'ONE',eodhdExchange:'MI',eodhdQuotationConfirmed:true});
    const other=createMetadata(db,'instruments',{name:'Second',assetType:'stock',exposure:'equity',quotation:'per-unit',eodhdTicker:'TWO',eodhdExchange:'MI',eodhdQuotationConfirmed:true});
    let release!:(value:{date:string;quote:string})=>void;const waiting=new Promise<{date:string;quote:string}>(resolve=>{release=resolve;});let requests=0;
    const fetching=fetchPrices(db,[instrument.id,other.id],'2026-10-20',7,async()=>{requests++;return waiting;});await Promise.resolve();
    const b=backups.createBackup(db,config),p=backups.previewRestore(db,b,config);backups.restoreBackup(db,b,config,p.token,'batch-replacement');
    release({date:'2026-10-20',quote:'100'});await fetching;assert.equal(requests,1);
  }finally{db.close();}
});
