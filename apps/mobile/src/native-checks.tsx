import NativePairingChecks from "./sync/native-pairing-checks";
import {nativeSyncChecks} from './sync/native-checks';
import { useEffect, useState } from 'react';
import { Linking, ScrollView, Text } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { openExpoDatabase } from '@financial-life/data/expo';
import fixture from './native-fixture.json';
import { backups, openLocalDatabase } from './storage';
import { createMetadata, listRecords, mutateRecord, saveBatch, saveManualTransaction } from '@financial-life/data/portable/records';
import { holdingsAt } from '@financial-life/data/portable/reports';
import { portableTables, checksum, datasetGeneration } from '@financial-life/data/portable/backups';
import { monthlyReview } from '@financial-life/data/portable/reviews';
import { initializeReplica } from '@financial-life/sync/local';
import { initializeGuideDraft, readGuideDraft, writeGuideDraft, type GuideDraft } from './guide-draft';
import { keepGuide, previewGuide } from './guide-portfolio';
const config={staleDays:7,priceDateGapDays:7};
const fixtureData={...fixture.backup.data, pension_funds: [], pension_snapshots: [],opening_positions:[],broker_import_formats:[]};
function equal(actual:unknown,expected:unknown,label:string){if(checksum({value:actual})!==checksum({value:expected}))throw new Error(label+' differs');}
function expectThrow(operation:()=>unknown,label:string){try{operation();}catch{return;}throw new Error(label+' did not reject');}
function checkGuide() {
  const memory = () => openLocalDatabase(':memory:');
  const db = memory();
  try {
    initializeReplica(db);
    initializeGuideDraft(db);
    const draft: GuideDraft = {
      id: 'native-guide', generation: datasetGeneration(db), route: 'purchase',
      account: { create: { name: 'Fictional broker', institution: 'Example', kind: 'broker', holdsCash: true } },
      instrument: { create: { name: 'Fictional stock', assetType: 'stock', exposure: 'equity', quotation: 'per-unit' } },
      purchase: { date: '2026-11-01', quantity: '5', quote: '100', fee: '0', actualTotal: null },
    };
    writeGuideDraft(db, draft);
    const preview = previewGuide(db, memory, draft);
    equal(preview.report.investmentValue, '500', 'guide preview value');
    equal(preview.report.cashValue, null, 'guide missing cash');
    equal(listRecords(db, 'transactions'), [], 'guide preview stays local');
    equal(keepGuide(db, memory, draft.id, preview.token).status, 'kept', 'guide commit');
    equal(readGuideDraft(db), null, 'guide draft cleared');
    equal(listRecords(db, 'transactions').length, 1, 'guide writes one purchase');
    equal(listRecords(db, 'prices')[0].quote, '100', 'guide writes purchase quote');
  } finally { db.close(); }
}
const marker=new File(Paths.document,'interruption-expected.json');
function checkDatabaseEncryption() {
  const name = `migration-check-${Date.now()}.sqlite`;
  const encrypted = name + '.encrypted';
  const file = (filename: string) => new File('file://' + SQLite.defaultDatabaseDirectory, filename);
  const old = openExpoDatabase(fileName => SQLite.openDatabaseSync(fileName, { useNewConnection: true }), name);
  try {
    createMetadata(old, 'accounts', { name: 'Fictional previous record', institution: 'Example', kind: 'broker', holdsCash: true });
    const preview = backups.previewRestore(old, fixture.backup, config);
    backups.restoreBackup(old, fixture.backup, config, preview.token, 'encryption-migration');
  } finally { old.close(); }
  try {
    const migrated = openLocalDatabase(name);
    try {
      equal(backups.createBackup(migrated, config).data, fixtureData, 'encrypted database data');
      const recovery = migrated.prepare('SELECT backup_json FROM backup_recovery WHERE singleton=1').get() as { backup_json: string };
      if (!recovery?.backup_json.includes('Fictional previous record')) throw new Error('The previous recovery copy is missing.');
    } finally { migrated.close(); }

    for (const suffix of ['', '-wal', '-shm', '-journal'])
      if (file(name + suffix).exists) throw new Error('Plaintext migration file was retained.');
    const withoutKey = SQLite.openDatabaseSync(encrypted, { useNewConnection: true });
    try { expectThrow(() => withoutKey.getFirstSync('SELECT name FROM accounts LIMIT 1'), 'encrypted read without key'); }
    finally { withoutKey.closeSync(); }
    const reopened = openLocalDatabase(name);
    try { equal(backups.createBackup(reopened, config).data, fixtureData, 'encrypted database after reopen'); }
    finally { reopened.close(); }
  } finally {
    for (const filename of [name, encrypted])
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        const fixtureFile = file(filename + suffix);
        if (fixtureFile.exists) fixtureFile.delete();
      }
  }
}

async function checks(phase:string,log:(message:string)=>void){
  const db=openLocalDatabase('native-checks.sqlite');
  try{
    if(phase==='recover'){
      const expected=JSON.parse(await marker.text());
      equal(backups.createBackup(db,config).data,expected.data,'post-kill dataset');
      equal(backups.backupStatus(db).recovery,expected.recovery,'post-kill recovery');
      const result=backups.backupStatus(db,'interrupted-native-restore').operation;
      if(result?.status!=='not-applied')throw new Error('Interrupted operation status was not durable');
      log('PASS: force-stop rollback, previous dataset, recovery and not-applied receipt survive process death');
      return;
    }
    checkDatabaseEncryption();
    log('PASS: plaintext SQLite migration preserves financial records and recovery data, removes old files, and reopens only with the install key');
    checkGuide();
    log('PASS: Android guide previews staged records and commits the purchase and its price together');
    await nativeSyncChecks(log);
    const preview=backups.previewRestore(db,fixture.backup,config);
    backups.restoreBackup(db,fixture.backup,config,preview.token,'native-'+Date.now());
    equal(backups.createBackup(db,config).data,fixtureData,'complete portable table import');
    equal(holdingsAt(db,'2026-10-31',{includeCash:true}),fixture.report,'desktop holdings parity');
    log('PASS: actual Expo SQLite matches desktop financial report and all portable tables');
    const a=createMetadata(db,'accounts',{name:'Phone offline account',institution:'Example',kind:'broker',holdsCash:true});
    const i=createMetadata(db,'instruments',{name:'Phone offline instrument',assetType:'etf',exposure:'equity',quotation:'per-unit'});
    saveBatch(db,{kind:'cash',rows:[{accountId:a.id,date:'2026-11-01',balance:'-12.34'}]});
    const input={accountId:a.id,instrumentId:i.id,date:'2026-11-02',action:'buy' as const,quantity:'5',quote:'10',fee:'2',actualTotal:null,saveId:'native-manual-'+Date.now()};
    const buy=saveManualTransaction(db,input);equal(saveManualTransaction(db,input),buy,'manual retry');
    saveManualTransaction(db,{...input,date:'2026-11-03',action:'sell',quantity:'2',fee:'0',saveId:input.saveId+'sell'});
    expectThrow(()=>mutateRecord(db,'transactions',[buy.id]),'invalid history deletion');
    const holding=holdingsAt(db,'2026-11-30',{includeCash:true}).holdings.find(h=>h.instrumentId===i.id);
    equal(holding?.quantity,'3','remaining quantity');equal(holding?.remainingCost,'31.2','weighted cost');
    equal(listRecords(db,'cash').find(c=>c.accountId===a.id)?.balance,'-12.34','independent negative snapshot');
    expectThrow(()=>mutateRecord(db,'accounts',[a.id]),'dependent account deletion');
    const before=backups.createBackup(db,config);
    expectThrow(()=>db.transaction(()=>{db.exec("UPDATE accounts SET name='Uncommitted'");db.transaction(()=>{throw new Error('interrupt');}).immediate();}).immediate(),'nested rollback');
    equal(backups.createBackup(db,config).data,before.data,'nested rollback data');
    log('PASS: offline CRUD, weighted cost, negative cash, sale validation, nested rollback, duplicate retry');
    const secret='native-test-provider-secret';await SecureStore.setItemAsync('financial-life-native-check-key',secret);
    equal(await SecureStore.getItemAsync('financial-life-native-check-key'),secret,'secure credential');
    if(JSON.stringify(backups.createBackup(db,config)).includes(secret))throw new Error('Credential entered backup');
    await SecureStore.deleteItemAsync('financial-life-native-check-key');
    log('PASS: Android SecureStore works and credentials stay outside financial backups');
    // Preserve review versions and re-evaluate current flags exactly as desktop does after editing.
    mutateRecord(db,'accounts',[String(fixture.backup.data.accounts[0].id)],{name:'Edited on Android'});
    monthlyReview(db,'2026-10',{staleDays:7,today:'2026-11-30'});
    const exported=backups.createBackup(db,config);
    equal(exported.data.review_versions,fixture.backup.data.review_versions,'retained completion evidence');
    const exportFile=new File(Paths.document,'native-export.json');exportFile.create({overwrite:true});await exportFile.write(JSON.stringify(exported));
    const serialized=JSON.stringify(exported);
    for(let offset=0;offset<serialized.length;offset+=2500)console.log('FL_EXPORT '+serialized.slice(offset,offset+2500));
    log('PASS: edited native export retains complete desktop evidence');
    const p=backups.previewRestore(db,fixture.backup,config),retryId='native-retry-'+Date.now();
    backups.restoreBackup(db,fixture.backup,config,p.token,retryId);
    const recovery=backups.backupStatus(db).recovery;
    backups.restoreBackup(db,fixture.backup,config,p.token,retryId);
    equal(backups.backupStatus(db).recovery,recovery,'restore retry recovery');
    log('PASS: restore retry does not rotate recovery');
    if(phase==='prepare-crash'){
      const current=backups.createBackup(db,config);
      marker.create({overwrite:true});await marker.write(JSON.stringify({data:current.data,recovery:backups.backupStatus(db).recovery}));
      db.prepare('INSERT OR REPLACE INTO restore_operations VALUES(?,?,?)').run('interrupted-native-restore','test',JSON.stringify({id:'interrupted-native-restore',status:'not-applied',at:new Date().toISOString(),message:'Previous dataset remains',generation:backups.backupStatus(db).generation}));
      db.exec('BEGIN IMMEDIATE');
      for(const table of [...portableTables].reverse())db.exec('DELETE FROM '+table);
      db.exec("UPDATE backup_recovery SET backup_json='broken-uncommitted'");
      log('READY_TO_KILL: uncommitted replacement and recovery mutation');
      // Deliberately retain the open transaction until adb force-stop kills this test process.
      return 'keep-open';
    }
  }finally{if(phase!=='prepare-crash')db.close();}
}
function ExistingChecks(){const [lines,setLines]=useState<string[]>([]);useEffect(()=>{
  const log=(line:string)=>{console.log('FL_CHECK '+line);setLines(previous=>[...previous,line]);};
  Linking.getInitialURL().then(url=>{const phase=url?new URL(url).searchParams.get('phase')??'run':'run';return checks(phase,log);}).then(result=>{if(result!=='keep-open')log('ALL_NATIVE_CHECKS_PASSED');}).catch(error=>log('FAIL: '+String(error?.stack??error)));
},[]);return <ScrollView contentContainerStyle={{padding:32,paddingTop:64}}>{lines.map((line,index)=><Text key={index} style={{fontSize:16,marginBottom:16}}>{line}</Text>)}</ScrollView>;}

export default function NativeChecks() {
  const [result, setResult] = useState("");
  if (!result) {
    return <NativePairingChecks
      complete={(message) => {
        console.log("FL_CHECK " + (message === "PASS" ? "PASS: packaged Matrix WASM, restricted WebView and Android SAS and Olm" : "FAIL: " + message));
        setResult(message);
      }}
    />;
  }
  return result === "PASS" ? <ExistingChecks /> : <Text>{result}</Text>;
}
