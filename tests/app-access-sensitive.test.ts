import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '@financial-life/data/node/db';
import {createBackup,previewRestore} from '@financial-life/data/node/backups';
import {createAuthenticatedApi} from './helpers/authenticated-api.ts';
import type {DesktopSync} from '../apps/api/src/sync/desktop.ts';
const configuration={staleDays:7,priceDateGapDays:7};
async function fixture(t:{after:(fn:()=>Promise<void>)=>void},sync?:unknown) {
 const db=openDatabase(':memory:'),client=await createAuthenticatedApi({db,sync:sync as DesktopSync});
 t.after(async()=>{await client.app.close();db.close();});return {db,...client};
}
test('backup exports and restore require another PIN',async t=>{
 const {db,inject,access}=await fixture(t);const backup=createBackup(db,configuration),preview=previewRestore(db,backup,configuration);
 for(const [url,payload] of [['/api/backups/download',{configuration}],['/api/backups/restore',{backup,configuration,token:preview.token,operationId:'restore',confirm:true}]] as const) {
   const missing=await inject({method:'POST',url,payload});assert.equal(missing.statusCode,409,missing.body);assert.equal(missing.json().code,'pin_required');
   assert.equal((await inject({method:'POST',url,headers:{'x-app-pin':'000000'},payload})).statusCode,401);
   assert.equal((await inject({method:'POST',url,headers:{'x-app-pin':'123456'},payload})).statusCode,200);
 }
 assert.equal(access.configured(),true);await access.verifyPin('123456');assert.equal(JSON.stringify(backup).includes('salt'),false);
});
test('recovery copy download requires another PIN',async t=>{
 let exports=0;const {inject}=await fixture(t,{exportRecovery:()=>{exports++;return {retained:true};}});
 const missing=await inject('/api/sync/recoveries/one');assert.equal(missing.statusCode,409);assert.equal(exports,0);
 const confirmed=await inject({url:'/api/sync/recoveries/one?download=1',headers:{'x-app-pin':'123456'}});assert.equal(confirmed.statusCode,200);assert.equal(exports,1);
});
test('sync replacement cannot bypass fresh verification',async t=>{
 let replacements=0;const {inject}=await fixture(t,{confirmJoin:async()=>{replacements++;return {};},publishReplacement:async()=>{replacements++;return {};}});
 for(const url of ['/api/sync/join/confirm','/api/sync/replacement/confirm']) {
  const payload={token:'preview',confirmed:true};
  const missing=await inject({method:'POST',url,payload});assert.equal(missing.statusCode,409);assert.equal(missing.json().code,'pin_required');
  assert.equal((await inject({method:'POST',url,payload,headers:{'x-app-pin':'123456'}})).statusCode,200);
 }
 assert.equal(replacements,2);
});
test('normal sync requires no second PIN',async t=>{
 let calls=0;const {inject}=await fixture(t,{startSync:async()=>{calls++;return {action:'synced'};},status:()=>({phase:'up-to-date'})});
 assert.equal((await inject({method:'POST',url:'/api/sync/now',payload:{}})).statusCode,200);assert.equal(calls,1);
});
test('initial sync verifies before creating its recovery secret',async t=>{
 const keys:string[]=[];const {inject}=await fixture(t,{startSync:async(beforeCreate?:()=>Promise<void>)=>{await beforeCreate?.();keys.push('secret');return {action:'create',secret:'private'};}});
 const missing=await inject({method:'POST',url:'/api/sync/now',payload:{}});assert.equal(missing.statusCode,409);assert.equal(missing.json().code,'pin_required');assert.equal(keys.length,0);
 assert.equal((await inject({method:'POST',url:'/api/sync/now',payload:{},headers:{'x-app-pin':'123456'}})).statusCode,200);assert.equal(keys.length,1);
});
test('desktop sync setup verifies the PIN and records a completed setup',async t=>{
 const events:string[]=[];
 const {inject,access}=await fixture(t,{setupSync:async()=>{
   events.push('setup');return {action:'synced'};
 }});
 const verify=access.verifySensitive;
 access.verifySensitive=async(...args)=>{await verify(...args);events.push('verified');};
 Object.assign(access,{recordEvent:(event:string)=>events.push(event)});
 const request=await inject({method:'POST',url:'/api/sync/setup',payload:{},headers:{'x-app-pin':'123456'}});
 assert.equal(request.statusCode,200,request.body);
 assert.deepEqual(events,['verified','setup','sync_setup_completed']);
});
test('accepted replacement finishes once after lock and blocks new work',async t=>{
 let started!:()=>void,release!:()=>void,calls=0;
 const entered=new Promise<void>(r=>started=r),waiting=new Promise<void>(r=>release=r);
 const {inject,access}=await fixture(t,{publishReplacement:async()=>{calls++;started();await waiting;return {finished:true};}});
 const pending=inject({method:'POST',url:'/api/sync/replacement/confirm',headers:{'x-app-pin':'123456'},payload:{token:'one',confirmed:true}}).then(r=>r);
 await entered;access.revokeAll();release();assert.equal((await pending).statusCode,200);assert.equal(calls,1);
 assert.equal((await inject('/api/accounts')).statusCode,401);
});
test('revocation during slow PIN verification prevents admission',async t=>{
 let calls=0;const {inject,access}=await fixture(t,{publishReplacement:async()=>{calls++;return {};}});
 const pending=inject({method:'POST',url:'/api/sync/replacement/confirm',headers:{'x-app-pin':'123456'},payload:{token:'one',confirmed:true}}).then(r=>r);
 await new Promise(r=>setTimeout(r,40));access.revokeAll();assert.equal((await pending).statusCode,401);assert.equal(calls,0);
});

test('sensitive failures and unlock share one persistent cooldown',async t=>{
 const {inject,access}=await fixture(t);
 for(let i=0;i<4;i++)assert.equal((await inject({method:'POST',url:'/api/backups/download',payload:{configuration},headers:{'x-app-pin':'000000'}})).statusCode,401);
 await assert.rejects(access.unlock('000000'),{code:'invalid_pin'});
 assert.ok(access.retryAt()>Date.now());
 assert.equal((await inject({method:'POST',url:'/api/backups/download',payload:{configuration},headers:{'x-app-pin':'123456'}})).statusCode,429);
 await assert.rejects(access.unlock('123456'),{status:429});
});
