import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {issueLocalAccessCapability} from '../apps/api/src/access-control.ts';
const root=fileURLToPath(new URL('../',import.meta.url));
const web=fileURLToPath(new URL('../apps/web/',import.meta.url));

test('Vite resolves a file policy that excludes runtime data and signing files', t=>{
 const fixture=mkdtempSync(join(root,'.vite-file-policy-'));
 t.after(()=>rmSync(fixture,{recursive:true,force:true}));
 const privateFiles=['ledger.sqlite','ledger.sqlite-journal','ledger.sqlite-wal','ledger.sqlite-shm',
  'ledger.sqlite.access/state.json','android-release.keystore'].map(name=>join(fixture,name));
 mkdirSync(join(fixture,'ledger.sqlite.access'));
 for(const path of privateFiles)writeFileSync(path,'synthetic fixture');

 const output=execFileSync(process.execPath,['--input-type=module','-e',`
   import {isFileLoadingAllowed,normalizePath,resolveConfig} from 'vite';
   const config=await resolveConfig({},'serve');
   const client={...config,...config.environments.client};
   const accepts=path=>isFileLoadingAllowed(client,normalizePath(path));
   console.log(JSON.stringify({workspaceAllowed:accepts(process.argv[1]),files:process.argv.slice(2).map(accepts)}));
 `,join(root,'.'),...privateFiles,...privateFiles.map(path=>join(web,path.slice(root.length)))],{cwd:web,encoding:'utf8'});
 const policy=JSON.parse(output);
 assert.equal(policy.workspaceAllowed,false);
 assert.deepEqual(policy.files,privateFiles.flatMap(()=>[false,false]));
});

test('Vite proxy preserves real cookies permitted Origin and CSRF',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'vite access with spaces-')),databasePath=join(directory,'data.sqlite');
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 function child(entry:string,env:NodeJS.ProcessEnv,cwd=root,args:string[] = []) {
  const process=spawn(globalThis.process.execPath,[entry,...args],{cwd,env:{...globalThis.process.env,...env},stdio:['ignore','pipe','pipe']});
  let output='';process.stdout.on('data',data=>output+=data);process.stderr.on('data',data=>output+=data);
  const exited=once(process,'exit');t.after(async()=>{if(process.exitCode===null&&process.signalCode===null)process.kill('SIGTERM');await exited;});
  return {process,output:()=>output};
 }
 const reservation=createServer().listen(0,'127.0.0.1');
 await once(reservation,'listening');
 const address=reservation.address();
 assert.ok(address && typeof address!=='string');
 const origin=`http://127.0.0.1:${address.port}`;
 await new Promise<void>(resolve=>reservation.close(()=>resolve()));
 const api=child(join(root,'tests/helpers/start-test-api.ts'),{PORT:'0',FINANCIAL_LIFE_DB:databasePath},root,[origin]);
 async function wait(predicate:()=>boolean|Promise<boolean>) {
  for(let i=0;i<250;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,20));}assert.fail('The owned development server did not become ready');
 }
 await wait(()=>{assert.equal(api.process.exitCode,null,api.output());return !!api.output().match(/Financial Life: http:\/\/127.0.0.1:\d+/);});
 const apiOrigin=api.output().match(/Financial Life: (http:\/\/127.0.0.1:\d+)/)![1];
 const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
 const vite=child(join(require.resolve('vite/package.json'),'../bin/vite.js'),{PORT:new URL(apiOrigin).port},web,['--port',String(address.port)]);
 await wait(async()=>{assert.equal(vite.process.exitCode,null,vite.output());try{return (await fetch(origin+'/api/health')).ok;}catch{return false;}});
 assert.match(await (await fetch(origin+'/favicon.svg')).text(),/<svg/);
 assert.match(await (await fetch(origin+'/@fs'+join(root,'packages/domain/src/contracts.ts'))).text(),/assetTypes/);
 assert.equal((await fetch(origin+'/api/accounts')).status,401);
 const link=await issueLocalAccessCapability({databasePath,purpose:'setup',uiOrigin:origin});assert.equal(new URL(link).origin,origin);
 const capability=new URLSearchParams(new URL(link).hash.slice(1)).get('capability');
 const setup=await fetch(origin+'/api/access/setup',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({capability,purpose:'setup',pin:'123456',confirmation:'123456'})});
 assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie')!.split(';')[0],{csrf,proof}=await setup.json();
 assert.equal((await fetch(origin+'/api/accounts',{headers:{cookie,'x-app-proof':proof}})).status,200);
 const post=(extra:Record<string,string>)=>fetch(origin+'/api/accounts',{method:'POST',headers:{origin,cookie,'x-app-proof':proof,'content-type':'application/json',...extra},body:JSON.stringify({name:'Proxy account',institution:'Bank',kind:'bank'})});
 assert.equal((await post({})).status,403);assert.equal((await post({'x-app-csrf':csrf})).status,201);
 assert.equal((await post({'x-app-csrf':csrf,origin:'http://evil.example'})).status,403);
 assert.equal(api.output().includes(capability!),false);assert.equal(vite.output().includes(capability!),false);
 assert.equal(api.output().includes(proof),false);assert.equal(vite.output().includes(proof),false);
});
