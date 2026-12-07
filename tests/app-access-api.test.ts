import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeReplica,enrollReplica,blockReplica} from '../packages/sync/src/local.ts';
import {createBackup} from '@financial-life/data/node/backups';
import {openDatabase} from '@financial-life/data/node/db';
import {buildApp} from '../apps/api/src/app.ts';
import {createAppAccess} from '../apps/api/src/access.ts';
async function fixture(t:{after:(fn:()=>Promise<void>)=>void}, serveUI = false) {
 const dir=mkdtempSync(join(tmpdir(),'access-api-')),db=openDatabase(':memory:');
 const access=createAppAccess({statePath:join(dir,'state.json')});await access.replaceCredential('123456','123456');
 const uiDirectory = serveUI ? join(dir, 'ui') : undefined;
 if (uiDirectory) {
  mkdirSync(uiDirectory);
  writeFileSync(join(uiDirectory, 'index.html'), '<!doctype html><title>Vault In Time</title>');
 }
 const app=buildApp({db,access,uiDirectory,developmentOrigins:['http://localhost:5173']});
 t.after(async()=>{await app.close();db.close();rmSync(dir,{recursive:true,force:true});});
 const {token,session}=await access.unlock('123456','http://localhost');
 const headers={host:'localhost',origin:'http://localhost',cookie:`app_session=${token}`,'x-app-csrf':session.csrf,'x-app-proof':session.proof};
 return {db,access,app,headers,lockRef:session.id};
}
test('the packaged desktop UI declares that browsers must not frame it', async t => {
 const { app } = await fixture(t, true);
 const response = await app.inject('/');
 assert.equal(response.statusCode, 200);
 assert.equal(response.headers['content-security-policy'], "frame-ancestors 'none'");
 assert.equal(response.headers['x-frame-options'], 'DENY');
});
test('protects reads writes downloads and sync by default',async t=>{
 const {app,headers}=await fixture(t);
 for(const [method,url] of [['GET','/api/accounts'],['POST','/api/accounts'],['POST','/api/backups/download'],['GET','/api/sync/status'],['GET','/api/access/future'],['GET','/api/unknown']]) {
  const r=await app.inject({method:method as 'GET',url,payload:method==='POST'?{}:undefined});assert.equal(r.statusCode,401,r.body);assert.equal(r.json().code,'app_locked');
 }
 assert.equal((await app.inject({url:'/api/accounts',headers})).statusCode,200);
 const health=await app.inject('/api/health');assert.deepEqual(health.json(),{status:'ok'});assert.equal(health.headers['x-dataset-generation'],undefined);
 assert.equal((await app.inject('/api/access/status')).json().csrf,undefined);
 assert.equal((await app.inject('/api/accounts')).headers['cache-control'],'no-store');
});
test('PIN unlock issues a fresh independent 32-byte session proof',async t=>{
 const {app}=await fixture(t);
 const unlock=()=>app.inject({method:'POST',url:'/api/access/unlock',headers:{host:'localhost',origin:'http://localhost'},payload:{pin:'123456'}});
 const first=await unlock(),second=await unlock();
 assert.equal(first.statusCode,200);
 assert.equal(second.statusCode,200);
 assert.match(first.json().proof,/^[a-f0-9]{64}$/);
 assert.match(second.json().proof,/^[a-f0-9]{64}$/);
 assert.notEqual(first.json().proof,second.json().proof);
 assert.notEqual(first.json().proof,first.json().csrf);
 assert.ok(!String(first.headers['set-cookie']).includes(first.json().proof));
});
test('only a matching cookie and proof grant desktop session access',async t=>{
 const {app,access,headers,lockRef}=await fixture(t);
 const previous=access.issue('http://localhost').session.proof;
 for(const changes of [{cookie:''},{'x-app-proof':''},{'x-app-proof':'0'.repeat(64)},{'x-app-proof':previous},
  {host:'localhost:5173',origin:'http://localhost:5173'}]) {
  const credentials={...headers,...changes};
  const status=(await app.inject({url:'/api/access/status',headers:credentials})).json();
  assert.deepEqual(status,{configured:true,recoveryRequired:false,retryAt:0,unlocked:false});
  for(const [method,url,payload] of [
   ['GET','/api/accounts',undefined],['POST','/api/accounts',{}],
   ['POST','/api/access/presence',{tabId:'tab',visible:true,activity:true}],
   ['POST','/api/access/lock',{lockRef}],
  ] as const)assert.equal((await app.inject({method,url,payload,headers:credentials})).statusCode,401);
 }
 const status=(await app.inject({url:'/api/access/status',headers})).json();
 assert.equal(status.csrf,headers['x-app-csrf']);assert.equal(status.lockRef,lockRef);assert.equal(status.proof,undefined);
 const presence=await app.inject({method:'POST',url:'/api/access/presence',headers,payload:{tabId:'tab',visible:true,activity:true}});
 assert.equal(presence.statusCode,200);assert.equal(presence.json().proof,undefined);
 const lock=()=>app.inject({method:'POST',url:'/api/access/lock',headers,payload:{lockRef}});
 assert.equal((await lock()).json().lockConfirmed,true);
 assert.equal((await lock()).json().lockConfirmed,true);
});
test('a pending lock also revokes a replacement session in the same browser origin',async t=>{
 const {app,access,headers,lockRef}=await fixture(t);
 const next=access.issue('http://localhost');
 const current={...headers,cookie:`app_session=${next.token}`,'x-app-proof':next.session.proof,'x-app-csrf':next.session.csrf};
 const lock=(credentials:typeof current)=>app.inject({method:'POST',url:'/api/access/lock',headers:credentials,payload:{lockRef}});
 assert.equal((await lock({...current,'x-app-proof':''})).statusCode,401);
 assert.equal((await lock(current)).json().lockConfirmed,false);
 assert.equal((await app.inject({url:'/api/accounts',headers:current})).statusCode,401);
 assert.equal((await lock(headers)).json().lockConfirmed,true);
});

test('a pending lock from before the session-proof upgrade can finish after restart',async t=>{
 const {app}=await fixture(t);
 const response=await app.inject({method:'POST',url:'/api/access/lock',payload:{lockRef:'6311213f-8bf2-4dcc-ae66-be50bc2c673e'}});
 assert.equal(response.statusCode,200);
 assert.equal(response.json().lockConfirmed,true);
});
test('new child routes inherit protection',async t=>{
 const {app,headers}=await fixture(t);
 app.register(async child=>{child.get('/api/future',async()=>({secret:true}));child.get('/alternate-export',async()=>({secret:true}));});
 assert.equal((await app.inject('/api/future')).statusCode,401);
 assert.equal((await app.inject('/alternate-export')).statusCode,401);
 assert.deepEqual((await app.inject({url:'/api/future',headers})).json(),{secret:true});
});
test('rejects foreign Host and Origin',async t=>{
 const {app,headers}=await fixture(t);
 for(const patch of [{host:'evil.example'},{origin:'https://evil.example'},{'sec-fetch-site':'cross-site'}])
  assert.equal((await app.inject({url:'/api/accounts',headers:{...headers,...patch}})).statusCode,403);
 assert.equal((await app.inject({method:'POST',url:'/api/access/unlock',payload:{pin:'123456'}})).statusCode,403);
});
test('requires CSRF for state changes',async t=>{
 const {app,headers,lockRef}=await fixture(t);
 assert.equal((await app.inject({method:'POST',url:'/api/access/lock',headers:{...headers,'x-app-csrf':''},payload:{lockRef}})).statusCode,403);
 for(const payload of [{pin:'123456',extra:true},{pin:'1'.repeat(10000)}])
  assert.ok([400,413].includes((await app.inject({method:'POST',url:'/api/access/unlock',headers,payload})).statusCode));
 for(let i=0;i<5;i++) await app.inject({method:'POST',url:'/api/access/unlock',headers,payload:{pin:'000000'}});
 const cooldown=await app.inject({method:'POST',url:'/api/access/unlock',headers,payload:{pin:'123456'}});
 assert.equal(cooldown.statusCode,429);assert.ok(Number(cooldown.headers['retry-after'])>0);
});
test('access endpoints bypass financial dataset guards',async t=>{
 const {app,headers,db,lockRef}=await fixture(t);
 await app.ready(); initializeReplica(db);enrollReplica(db,{datasetId:'test',generationId:'one'},createBackup(db,{staleDays:7,priceDateGapDays:7}));blockReplica(db,'Conflict',{kind:'records'},[]);
 const stale={...headers,'x-dataset-generation':'stale'};
 const status=await app.inject({url:'/api/access/status',headers:stale});assert.equal(status.statusCode,200);assert.equal(status.headers['x-dataset-generation'],undefined);
 assert.equal((await app.inject({method:'POST',url:'/api/access/lock',headers:stale,payload:{lockRef}})).statusCode,200);
 assert.equal((await app.inject({method:'POST',url:'/api/access/unlock',headers:stale,payload:{pin:'123456'}})).statusCode,200);
});


test('listener host policy accepts the default HTTP port after URL normalization',async t=>{
 const {listenerHosts}=await import('../apps/api/src/access-http.ts');
 const dir=mkdtempSync(join(tmpdir(),'default-host-')),db=openDatabase(':memory:');
 const access=createAppAccess({statePath:join(dir,'state.json')});
 const app=buildApp({db,access,allowedHosts:listenerHosts('http://127.0.0.1:80')});
 t.after(async()=>{await app.close();db.close();rmSync(dir,{recursive:true,force:true});});
 for(const host of ['127.0.0.1','localhost']) {
  assert.equal((await app.inject({url:'/api/health',headers:{host}})).statusCode,200);
  assert.equal((await app.inject({url:'/api/accounts',headers:{host}})).statusCode,401);
 }
 assert.equal((await app.inject({url:'/api/health',headers:{host:'evil.example'}})).statusCode,403);
});
