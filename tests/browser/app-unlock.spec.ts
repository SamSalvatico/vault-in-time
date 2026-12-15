import {test,expect} from './fixtures.ts';
import {openDestination,openApp,unlockApp,fillTransaction,seed} from './helpers.ts';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {openDatabase} from '@financial-life/data/node/db';
import {buildApp} from '../../apps/api/src/app.ts';
import {createAppAccess} from '../../apps/api/src/access.ts';
import {issueLocalAccessCapability} from '../../apps/api/src/access-control.ts';
import {listenerHosts} from '../../apps/api/src/access-http.ts';
import {accessDirectory} from '../../apps/api/src/paths.ts';
import {browserUiDirectory} from './web-build.ts';
import type {BrowserContext,Page} from '@playwright/test';
const pin='123456';
function localLink(purpose:'setup'|'recover',databasePath:string) {
 const result=spawnSync(process.execPath,['apps/api/src/access-cli.ts',purpose,'--database',databasePath],{encoding:'utf8'});
 expect(result.status,result.stderr).toBe(0);return result.stdout.trim();
}
async function restorePin(origin:string,databasePath:string) {
 const values=new URLSearchParams(new URL(localLink('recover',databasePath)).hash.slice(1));
 const result=await fetch(origin+'/api/access/setup',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({capability:values.get('capability'),purpose:'recover',pin,confirmation:pin})});expect(result.status).toBe(200);
}
async function visibility(page:any,visible:boolean) {
 await page.evaluate((value:boolean)=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:value?'visible':'hidden'});document.dispatchEvent(new Event('visibilitychange'));},visible);
}
async function openWithCredentials(page:Page,context:BrowserContext) {
 const issued=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/access/unlock'&&response.ok());
 await openApp(page);
 const {proof}=await (await issued).json();
 const cookie=(await context.cookies()).find(value=>value.name==='app_session')!;
 return {cookie:`${cookie.name}=${cookie.value}`,'x-app-proof':proof};
}
async function retryUntilLocked(page:Page) {
 const retry=page.getByRole('button',{name:'Retry lock',exact:true});
 const pinField=page.getByLabel('PIN',{exact:true});
 await expect(retry.or(pinField)).toBeVisible();
 if(await retry.isVisible())await retry.click({timeout:1000}).catch(async error=>{if(!await pinField.isVisible())throw error;});
 await expect(pinField).toBeVisible();
}
test('Unlock aligns with the PIN field on wide and narrow screens', async ({page}) => {
 await page.goto('/');
 const field = page.getByLabel('PIN', {exact: true});
 const unlock = page.getByRole('button', {name: 'Unlock', exact: true});
 await expect(field).toBeVisible();
 await expect(unlock).toBeVisible();

 for (const width of [1440, 390]) {
  await page.setViewportSize({width, height: 1000});
  const fieldBounds = await field.boundingBox();
  const buttonBounds = await unlock.boundingBox();
  expect(buttonBounds?.x, `Left edge at ${width}px`).toBe(fieldBounds!.x);
 }
});

test('lock screen sections use consistent vertical spacing', async ({page}) => {
 await page.goto('/');
 const sections = [
  page.getByRole('img', {name: 'Vault In Time', exact: true}),
  page.getByRole('heading', {name: 'Unlock Vault In Time', exact: true}),
  page.getByText('Your local records are locked. Enter your PIN to continue.'),
  page.locator('label').filter({has: page.getByLabel('PIN', {exact: true})}),
  page.getByText('Enter your six-digit PIN.'),
  page.getByRole('button', {name: 'Unlock', exact: true}),
  page.locator('label').filter({has: page.getByRole('combobox', {name: 'App language'})}),
  page.getByText('Forgot your PIN?', {exact: false}),
 ];

 for (const width of [1440, 390]) {
  await page.setViewportSize({width, height: 1000});
  const [logo, heading, intro, pin, hint, unlock, language, recovery] = await Promise.all(
   sections.map(section => section.evaluate(element => {
    const {top, bottom} = element.getBoundingClientRect();
    return {top, bottom};
   })),
  );
  const gap = heading.top - logo.bottom;
  expect(pin.top - intro.bottom, `Intro to PIN at ${width}px`).toBeCloseTo(gap);
  expect(language.top - unlock.bottom, `Unlock to language at ${width}px`).toBeCloseTo(gap);
  expect(recovery.top - language.bottom, `Language to recovery at ${width}px`).toBeCloseTo(gap);
  expect(hint.top - pin.bottom).toBeLessThan(unlock.top - hint.bottom);
  expect(unlock.top - hint.bottom).toBeLessThan(gap);
 }
});

test('direct unauthenticated API rejection and reload session reuse',async({page,playwright,baseURL})=>{
 const raw=await playwright.request.newContext({baseURL});try{for(const path of ['/api/accounts','/api/sync/status','/api/sync/recoveries/one'])expect((await raw.get(path)).status()).toBe(401);}finally{await raw.dispose();}
 const financial:string[]=[];page.on('request',r=>{const path=new URL(r.url()).pathname;if(path.startsWith('/api/')&&!path.startsWith('/api/access/')&&path!=='/api/preferences/app-language')financial.push(path);});
 await page.goto('/');await expect(page.getByRole('heading',{name:'Unlock Vault In Time',exact:true})).toBeVisible();expect(financial).toEqual([]);
 await unlockApp(page);await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
 await page.reload();await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();await expect(page.getByLabel('PIN',{exact:true})).toHaveCount(0);
});
test('shared tabs unlock and lock while browser profiles remain separate',async({page,context,browser,baseURL})=>{
 await page.goto('/');await expect(page.getByLabel('PIN',{exact:true})).toBeVisible();
 const other=await context.newPage();await other.goto('/');await expect(other.getByLabel('PIN',{exact:true})).toBeVisible();
 await unlockApp(page);await expect(other.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
 const separate=await browser.newContext({baseURL});try{
  const profile=await separate.newPage();await openApp(profile);
  await openDestination(page, 'Settings');await page.getByRole('button',{name:'Lock now',exact:true}).click();
  await expect(page.getByLabel('PIN',{exact:true})).toBeVisible();await expect(other.getByLabel('PIN',{exact:true})).toBeVisible();
  await expect(profile.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
 }finally{await separate.close();}
});
test('storage clearing and old browser verifiers cannot reset the device PIN',async({page,context})=>{
 await openApp(page);await page.evaluate(()=>{localStorage.clear();localStorage.setItem('financial-life.app-unlock.pin','{"pin":"000000"}');});await context.clearCookies();await page.reload();
 await expect(page.getByRole('heading',{name:'Unlock Vault In Time',exact:true})).toBeVisible();
 await page.getByLabel('PIN',{exact:true}).fill('000000');await page.getByRole('button',{name:'Unlock',exact:true}).click();await expect(page.getByRole('alert')).toContainText('PIN is incorrect');await unlockApp(page);
});
test('local recovery preserves records and consumes its fragment',async({page,request,vault})=>{
 const marker='local recovery '+Date.now();await request.post('/api/accounts',{data:{name:marker,institution:'Bank',kind:'bank'}});
 try{
  await openApp(page);await page.goto(localLink('recover',vault.databasePath));
  await expect(page.getByRole('heading',{name:'Reset your PIN',exact:true})).toBeVisible();expect(new URL(page.url()).hash).toBe('');
  await page.getByLabel('New PIN',{exact:true}).fill('654321');await page.getByLabel('Confirm new PIN',{exact:true}).fill('654321');await page.getByRole('button',{name:'Create PIN',exact:true}).click();
  await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
  const accounts=await page.evaluate(()=>fetch('/api/accounts',{headers:{'x-app-proof':localStorage.getItem('financial-life-session-proof')!}}).then(r=>r.json()));expect(accounts.some((a:any)=>a.name===marker)).toBe(true);
 }finally{await restorePin(vault.origin,vault.databasePath);}
});
test('first PIN setup can resume after the launcher link expires', async ({page}) => {
 const directory = mkdtempSync(join(tmpdir(), 'browser-pin-setup-'));
 const databasePath = join(directory, 'financial-life.sqlite');
 const db = openDatabase(':memory:');
 let now = Date.now();
 const access = createAppAccess({statePath: join(accessDirectory(databasePath), 'state.json'), now: () => now});
 const allowedHosts: string[] = [];
 const app = buildApp({db, access, uiDirectory: browserUiDirectory(), allowedHosts});
 try {
  const origin = await app.listen({host: '127.0.0.1', port: 0});
  allowedHosts.push(...listenerHosts(origin));
  access.startLocalControl(origin, []);
  const setupLink = () => issueLocalAccessCapability({databasePath, purpose: 'setup'});
  const submitPIN = async () => {
   await page.getByLabel('New PIN', {exact: true}).fill(pin);
   await page.getByLabel('Confirm new PIN', {exact: true}).fill(pin);
   await page.getByRole('button', {name: 'Create PIN', exact: true}).click();
  };

  await page.goto(await setupLink());
  await expect(page.getByRole('button', {name: 'Create PIN', exact: true})).toBeVisible();
  now = Date.now() + 301_000;
  await submitPIN();
  await expect(page.getByText('Set up app PIN…', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Create PIN', exact: true})).toBeHidden();

  now = Date.now();
  await page.goto(await setupLink());
  await submitPIN();
  await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
 } finally {
  await app.close();
  access.close();
  db.close();
  rmSync(directory, {recursive: true, force: true});
 }
});
test('PIN change revokes every profile and requires the new PIN',async({page,browser,baseURL,vault})=>{
 const separate=await browser.newContext({baseURL});
 try{
  const profile=await separate.newPage();await openApp(profile);await openApp(page);
  await openDestination(page, 'Settings');await page.getByRole('button',{name:'Change PIN',exact:true}).click();
  await page.getByLabel('Current PIN',{exact:true}).fill(pin);await page.getByLabel('New PIN',{exact:true}).fill('654321');await page.getByLabel('Confirm new PIN',{exact:true}).fill('654321');await page.getByRole('button',{name:'Save PIN',exact:true}).click();
  await expect(page.getByLabel('PIN',{exact:true})).toBeVisible();await expect(profile.getByLabel('PIN',{exact:true})).toBeVisible({timeout:10000});
  await page.getByLabel('PIN',{exact:true}).fill('654321');await page.getByRole('button',{name:'Unlock',exact:true}).click();await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
 }finally{await separate.close();await restorePin(vault.origin,vault.databasePath);}
});
test('hidden tabs retain drafts and stop new financial requests',async({page,request})=>{
 const {a,i}=await seed(request,'hidden-draft-'+Date.now());await openApp(page);await openDestination(page, 'Transactions');await fillTransaction(page,a.name,i.name);await page.getByLabel('Quantity or nominal amount',{exact:true}).fill('987.12345');
 await visibility(page,false);await expect(page.getByLabel('Quantity or nominal amount',{exact:true})).toBeHidden();
 const financial:string[]=[];page.on('request',r=>{const path=new URL(r.url()).pathname;if(path.startsWith('/api/')&&!path.startsWith('/api/access/'))financial.push(path);});
 await page.clock.install();await page.clock.fastForward(10000);expect(financial).toEqual([]);await visibility(page,true);await expect(page.getByLabel('Quantity or nominal amount',{exact:true})).toHaveValue('987.12345');
});
test('a write finishing after lock is hidden and never replayed',async({page,request})=>{
 const {a,i}=await seed(request,'interrupted-'+Date.now());await openApp(page);await openDestination(page, 'Transactions');await fillTransaction(page,a.name,i.name);await page.getByLabel('Note',{exact:true}).fill('retain draft');
 let release!:()=>void;const held=new Promise<void>(r=>release=r);let writes=0;
 await page.route('**/api/transactions',async route=>{if(route.request().method()!=='POST')return route.continue();writes++;const response=await route.fetch();await held;await route.fulfill({response});});
 await page.getByRole('button',{name:'Save transaction',exact:true}).click();await expect.poll(()=>writes).toBe(1);await visibility(page,false);release();await visibility(page,true);
 await expect(page.getByRole('alert')).toContainText('Check the result');await expect(page.getByLabel('Note',{exact:true})).toHaveValue('retain draft');expect(writes).toBe(1);
});


test('failed Lock now covers shared tabs and reload until revocation succeeds',async({page,context})=>{
 const headers=await openWithCredentials(page,context);
 expect((await context.request.get('/api/accounts',{headers})).status()).toBe(200);
 const other=await context.newPage();await other.goto('/');
 await expect(other.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
 await context.route('**/api/access/lock',route=>route.abort('failed'));
 await openDestination(page, 'Settings');
 await page.getByRole('button',{name:'Lock now',exact:true}).click();
 await expect(page.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
 await expect(other.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
 await visibility(other,false);await visibility(other,true);
 await page.reload();
 await expect(page.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
 await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeHidden();
 await context.unroute('**/api/access/lock');
 await retryUntilLocked(page);
 expect((await context.request.get('/api/accounts',{headers})).status()).toBe(401);
 await unlockApp(page);
 await expect(other.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
});


for(const storageMode of ['quota','disabled'] as const) {
 test(`failed lock stays covered in shared tabs with ${storageMode} browser storage`,async({page,context})=>{
  await context.addInitScript((mode)=>{
   Storage.prototype.setItem=()=>{throw new DOMException('Storage unavailable','QuotaExceededError');};
   if(mode==='disabled')Storage.prototype.getItem=()=>{throw new DOMException('Storage unavailable','SecurityError');};
  },storageMode);
  const headers=await openWithCredentials(page,context);
  const other=await context.newPage();await other.goto('/');
  await expect(other.getByLabel('PIN',{exact:true})).toBeVisible();
  await context.route('**/api/access/lock',route=>route.abort('failed'));
  await openDestination(page, 'Settings');
  await page.getByRole('button',{name:'Lock now',exact:true}).click();
  await expect(page.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
  await expect(other.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
  await visibility(other,false);await visibility(other,true);
  await expect(other.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
  await context.unroute('**/api/access/lock');
  await retryUntilLocked(page);
  expect((await context.request.get('/api/accounts',{headers})).status()).toBe(401);
  await expect(other.getByLabel('PIN',{exact:true})).toBeVisible();
  await unlockApp(page);await page.reload();
  await expect(page.getByLabel('PIN',{exact:true})).toBeVisible();
 });
}

test('a persisted lock intent from before the proof upgrade clears after restart',async({page,context,baseURL})=>{
 const name='financial_life_pending_lock_'+new URL(baseURL!).port;
 await context.addCookies([{name,value:'6311213f-8bf2-4dcc-ae66-be50bc2c673e',url:baseURL!}]);
 await page.goto('/');
 await expect(page.getByLabel('PIN',{exact:true})).toBeVisible();
 expect((await context.cookies()).some(cookie=>cookie.name===name)).toBe(false);
});

test('a pending lock without storage clears only after the server invalidates the session',async({page,context})=>{
 const directory=mkdtempSync(join(tmpdir(),'browser-access-restart-'));
 const statePath=join(directory,'state.json'),db=openDatabase(':memory:');
 async function start(port:number) {
  const access=createAppAccess({statePath});
  if(!access.configured())await access.replaceCredential(pin,pin);
  const allowedHosts:string[]=[];
  const app=buildApp({db,access,uiDirectory:browserUiDirectory(),allowedHosts});
  app.addHook('onClose',async()=>access.close());
  const origin=await app.listen({host:'127.0.0.1',port});
  allowedHosts.push(...listenerHosts(origin));
  return {app,origin};
 }
 let server=await start(0);
 try {
  await context.addInitScript(()=>{Storage.prototype.setItem=()=>{throw new DOMException('Storage unavailable','QuotaExceededError');};});
  await page.goto(server.origin);await unlockApp(page);
  await context.route('**/api/access/lock',route=>route.abort('failed'));
  await openDestination(page, 'Settings');
  await page.getByRole('button',{name:'Lock now',exact:true}).click();
  await expect(page.getByRole('button',{name:'Retry lock',exact:true})).toBeVisible();
  await page.reload();
  const retry=page.getByRole('button',{name:'Retry lock',exact:true});
  await expect(retry).toBeVisible();
  const denied=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/access/lock'&&response.status()===401);
  await context.unroute('**/api/access/lock');
  await retry.click();await denied;
  await expect(retry).toBeVisible();
  const port=Number(new URL(server.origin).port);
  await server.app.close();server=await start(port);
  await retryUntilLocked(page);
  await unlockApp(page);
 }finally{await server.app.close();db.close();rmSync(directory,{recursive:true,force:true});}
});

test('Vite proxy keeps an origin-scoped session across reload',async({page,vault})=>{
 const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
 const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
 const previousPort = process.env.PORT;
 process.env.PORT = new URL(vault.origin).port;
 try {
  const server = await createServer({
   configFile: fileURLToPath(new URL('../../apps/web/vite.config.ts', import.meta.url)),
   server: { port: 0 },
  });
  try {
   await server.listen();
   const address = server.httpServer?.address();
   if (!address || typeof address === 'string') throw new Error('Vite has no loopback address');
   const viteOrigin = `http://127.0.0.1:${address.port}`;
   vault.developmentOrigins.push(viteOrigin);
   await page.goto(viteOrigin);await unlockApp(page);
   await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
   await page.reload();await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeVisible();
   await page.goto(vault.origin);
   await expect(page.getByLabel('PIN',{exact:true})).toBeVisible();
  } finally { await server.close(); }
 } finally {
  if (previousPort === undefined) delete process.env.PORT;
  else process.env.PORT = previousPort;
 }
});
