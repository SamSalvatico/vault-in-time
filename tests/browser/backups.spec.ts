import { test,expect } from './fixtures.ts';
import { openDestination, openApp, reloadApp, seed,fillTransaction,confirmPin } from './helpers.ts';
async function settings(page:any){await openDestination(page, 'Settings');await expect(page.getByRole('heading',{name:'Backup and restore',exact:true})).toBeVisible();}
async function upload(page:any,backup:any){await page.getByLabel('Select backup',{exact:true}).setInputFiles({name:'financial-life-test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});await page.getByRole('button',{name:'Preview replacement',exact:true}).click();await expect(page.getByRole('heading',{name:'Review complete dataset replacement',exact:true})).toBeVisible();}
async function capture(page:any,testInfo:any,name:string){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath(name),fullPage:true});}
test('Settings downloads validated JSON, previews replacement, confirms empty deletion and restores recovery',async({page,request},testInfo)=>{
 await seed(request,'backup-'+Date.now());await openApp(page);await settings(page);await capture(page,testInfo,'backup-desktop-ready.png');const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download backup',exact:true}).click();await confirmPin(page);expect((await download).suggestedFilename()).toMatch(/^vault-in-time-.*\.json$/);await expect(page.getByText('Backup prepared. Download started; check your browser downloads for the file.',{exact:true})).toBeVisible();
 const response=await request.post('/api/backups/download',{headers:{'x-app-pin':'123456'},data:{configuration:{staleDays:3}}}),b=await response.json();const original=b;for(const key of Object.keys(b.data))b.data[key]=[];
 // Obtain a genuine empty backup through the server: no edits to checksummed files in the supported UI workflow.
 const {checksum}=await import('@financial-life/data/node/backups');b.checksum=checksum(b);await upload(page,b);await expect(page.getByText('This is a valid empty backup. Replacement will remove all current financial records and saved review history.',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Replace dataset',exact:true})).toBeDisabled();await capture(page,testInfo,'backup-desktop-empty-preview.png');await page.setViewportSize({width:390,height:844});await capture(page,testInfo,'backup-mobile-empty-preview.png');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.getByLabel('I understand that this will replace the complete current dataset.',{exact:true}).check();await page.getByRole('button',{name:'Replace dataset',exact:true}).click();await confirmPin(page);await expect(page.getByText('Dataset replaced. The previous dataset is available as the recovery copy.',{exact:true})).toBeVisible();await expect.poll(async()=>(await request.get('/api/accounts')).json()).toEqual([]);await reloadApp(page);await expect(page.getByText('Dataset replaced. The previous dataset is available as the recovery copy.',{exact:true})).toBeVisible();await capture(page,testInfo,'backup-mobile-success-reopened.png');
 await page.getByRole('button',{name:'Restore recovery copy',exact:true}).click();await expect(page.getByRole('table',{name:'Replacement record counts',exact:true})).toContainText('Accounts');await page.getByLabel('I understand that this will replace the complete current dataset.',{exact:true}).check();await page.getByRole('button',{name:'Replace dataset',exact:true}).click();await confirmPin(page);await expect.poll(async()=>(await (await request.get('/api/accounts')).json()).length).toBeGreaterThan(0);await capture(page,testInfo,'backup-mobile-recovery-restored.png');
});
test('replacement clears stale forms and previews in another tab even after a GET learns the new dataset',async({page,context,request},testInfo)=>{
 const {a,i}=await seed(request,'backup-tabs-'+Date.now());const marker='Old source '+Date.now();await request.post('/api/transactions',{data:{accountId:a.id,instrumentId:i.id,date:'2026-10-01',action:'buy',quantity:'1',quote:'1',fee:'0',note:marker}});await openApp(page);const other=await context.newPage();await openApp(other);await openDestination(other, 'Transactions');await expect(other.getByRole('button',{name:'Edit',exact:true}).first()).toBeVisible();await other.getByRole('button',{name:'Add transaction',exact:true}).click();await other.getByLabel('Quantity or nominal amount',{exact:true}).fill('987.12345');
 const b=await (await request.post('/api/backups/download',{headers:{'x-app-pin':'123456'},data:{configuration:{staleDays:3}}})).json();await settings(page);await upload(page,b);await page.getByLabel('I understand that this will replace the complete current dataset.',{exact:true}).check();await page.getByRole('button',{name:'Replace dataset',exact:true}).click();await confirmPin(page);await expect(other.getByText('The dataset was replaced. Current data has been reloaded. Old unsaved forms and previews were cleared.',{exact:true})).toBeVisible();await openDestination(other, 'Transactions');await expect(other.getByLabel('Quantity or nominal amount',{exact:true})).not.toHaveValue('987.12345');await other.getByRole('button',{name:'Add transaction',exact:true}).click();await expect(other.getByLabel('Quantity or nominal amount',{exact:true})).not.toHaveValue('987.12345');await capture(other,testInfo,'backup-other-tab-fresh-form.png');await other.close();
});
test('invalid files and changed destination block replacement; retry loads current preview and pending guard remains active',async({page,request},testInfo)=>{
 await seed(request,'backup-errors-'+Date.now());await openApp(page);await settings(page);await page.getByLabel('Select backup',{exact:true}).setInputFiles({name:'truncated.json',mimeType:'application/json',buffer:Buffer.from('{')});await expect(page.getByRole('alert')).toContainText('not complete JSON');await capture(page,testInfo,'backup-file-error.png');const b=await (await request.post('/api/backups/download',{headers:{'x-app-pin':'123456'},data:{configuration:{staleDays:7}}})).json();await upload(page,b);await expect(page.getByText('Configuration differences',{exact:true})).toBeVisible();await request.post('/api/accounts',{data:{name:'Changed after preview '+Date.now(),institution:'Bank',kind:'bank'}});await page.getByLabel('I understand that this will replace the complete current dataset.',{exact:true}).check();await page.getByRole('button',{name:'Replace dataset',exact:true}).click();await confirmPin(page);await expect(page.getByRole('alert')).toContainText('Create a new restore preview');await capture(page,testInfo,'backup-stale-destination.png');
 await page.route('**/api/backups/preview',async route=>{await new Promise(r=>setTimeout(r,500));await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'server',errors:[{message:'Backup validation unavailable'}]})});});const preview=page.getByRole('button',{name:'Preview replacement',exact:true}).click();await expect(page.getByRole('button',{name:'Records',exact:true})).toBeDisabled();await capture(page,testInfo,'backup-validation-loading.png');await preview;await expect(page.getByRole('alert')).toContainText('Backup validation unavailable');await capture(page,testInfo,'backup-validation-error.png');await page.unroute('**/api/backups/preview');await page.getByRole('button',{name:'Preview replacement',exact:true}).click();await expect(page.getByRole('heading',{name:'Review complete dataset replacement',exact:true})).toBeVisible();await capture(page,testInfo,'backup-desktop-warning-preview.png');
});
test('generation and transfer failures report failure with a working retry; unknown outcomes can be checked',async({page,request},testInfo)=>{
 await seed(request,'backup-failure-'+Date.now());await openApp(page);await settings(page);await page.route('**/api/backups/download',route=>route.abort());await page.getByRole('button',{name:'Download backup',exact:true}).click();await confirmPin(page);await expect(page.getByRole('alert')).toContainText('Could not reach');await expect(page.getByText('Backup prepared. Download started; check your browser downloads for the file.',{exact:true})).toHaveCount(0);await capture(page,testInfo,'backup-download-error.png');await page.unroute('**/api/backups/download');await page.getByRole('button',{name:'Download backup',exact:true}).click();await confirmPin(page);await expect(page.getByText('Backup prepared. Download started; check your browser downloads for the file.',{exact:true})).toBeVisible();
 await page.evaluate(()=>localStorage.setItem('financial-life-restore-operation','unknown-operation'));await reloadApp(page);await expect(page.getByText(/The server has no saved result/)).toBeVisible();await capture(page,testInfo,'backup-unknown-operation.png');await page.getByRole('button',{name:'Check operation result',exact:true}).click();await expect(page.getByText(/The server has no saved result/)).toBeVisible();
});

test('complete JSON with invalid root shows an error, including the recovery sentinel',async({page,request},testInfo)=>{
 await seed(request,'backup-root-'+Date.now());await openApp(page);await settings(page);
 for(const value of [null,false,0,'','recovery']){await page.getByLabel('Select backup',{exact:true}).setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});await expect(page.getByRole('alert')).toContainText('not a backup object');await expect(page.getByRole('heading',{name:'Review complete dataset replacement',exact:true})).toHaveCount(0);}
 await capture(page,testInfo,'backup-invalid-json-root.png');
});

test('uncertain unsent replacement retries the same operation and preserves the original recovery',async({page,request},testInfo)=>{
 await seed(request,'backup-retry-'+Date.now());const b=await (await request.post('/api/backups/download',{headers:{'x-app-pin':'123456'},data:{configuration:{staleDays:3}}})).json();await openApp(page);await settings(page);await upload(page,b);await page.route('**/api/backups/restore',route=>route.abort());await page.getByLabel('I understand that this will replace the complete current dataset.',{exact:true}).check();await page.getByRole('button',{name:'Replace dataset',exact:true}).click();await confirmPin(page);await expect(page.getByText(/The server has no saved result/)).toBeVisible();const id=await page.evaluate(()=>localStorage.getItem('financial-life-restore-operation'));await expect(page.getByRole('button',{name:'Retry same replacement',exact:true})).toBeVisible();await capture(page,testInfo,'backup-uncertain-retry.png');
 await reloadApp(page);await expect(page.getByText(/The server has no saved result/)).toBeVisible();await page.getByLabel('Select backup',{exact:true}).setInputFiles({name:'same-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(b))});await expect(page.getByRole('button',{name:'Retry same replacement',exact:true})).toBeVisible();await page.unroute('**/api/backups/restore');await page.getByRole('button',{name:'Retry same replacement',exact:true}).click();await confirmPin(page);await expect(page.getByText('Dataset replaced. The previous dataset is available as the recovery copy.',{exact:true})).toBeVisible();expect(await page.evaluate(()=>localStorage.getItem('financial-life-restore-operation'))).toBe(id);const saved=await (await request.get('/api/backups/status?operationId='+id)).json();expect(saved.operation.status).toBe('succeeded');await capture(page,testInfo,'backup-retry-success.png');
});
test('fresh raw GET does not bless an old unsaved form in an isolated tab', async ({page, browser, request, baseURL}, testInfo) => {
 const {a, i} = await seed(request, 'backup-stale');
 expect((await request.post('/api/transactions', {data: {
  accountId: a.id, instrumentId: i.id, date: '2026-10-01', action: 'buy', quantity: '1', quote: '1', fee: '0',
 }})).ok()).toBeTruthy();
 const isolated = await browser.newContext({baseURL, viewport: {width: 1440, height: 1000}});
 try {
  const other = await isolated.newPage();
  await openApp(other);
  await openDestination(other, 'Transactions');
  await expect(other.getByRole('button', {name: 'Edit', exact: true}).first()).toBeVisible();
  await fillTransaction(other, a.name, i.name);
  const quantity = other.getByLabel('Quantity or nominal amount', {exact: true});
  await quantity.fill('987.12345');
  // Keep the draft stale until its own write reaches the server.
  await other.route('**/api/{backups/status,sync/status}', route => route.abort());

  const backup = await request.post('/api/backups/download', {headers: {'x-app-pin': '123456'}, data: {configuration: {staleDays: 3}}});
  expect(backup.ok()).toBeTruthy();
  const originalGeneration = backup.headers()['x-dataset-generation'];
  expect(originalGeneration).toBeTruthy();
  await openApp(page);
  await settings(page);
  await upload(page, await backup.json());
  await page.getByLabel('I understand that this will replace the complete current dataset.', {exact: true}).check();
  await page.getByRole('button', {name: 'Replace dataset', exact: true}).click();
  await confirmPin(page);
  await expect(page.getByText('Dataset replaced. The previous dataset is available as the recovery copy.', {exact: true})).toBeVisible();

  const freshRead = await other.evaluate(async () => {
   const proof = localStorage.getItem('financial-life-session-proof');
   if (!proof) throw new Error('The isolated browser profile has no session proof');
   const response = await fetch('/api/accounts', {headers: {'x-app-proof': proof}});
   return {status: response.status, generation: response.headers.get('x-dataset-generation')};
  });
  expect(freshRead.status).toBe(200);
  expect(freshRead.generation).toBeTruthy();
  expect(freshRead.generation).not.toBe(originalGeneration);
  await expect(quantity).toHaveValue('987.12345');
  const attemptedSave = other.waitForResponse(response =>
   new URL(response.url()).pathname === '/api/transactions' && response.request().method() === 'POST'
  );
  await other.getByRole('button', {name: 'Save transaction', exact: true}).click();
  const rejectedSave = await attemptedSave;
  expect(rejectedSave.request().headers()['x-dataset-generation']).toBe(originalGeneration);
  expect(rejectedSave.status()).toBe(409);
  expect(await rejectedSave.json()).toMatchObject({code: 'dataset_replaced'});

  await other.unroute('**/api/{backups/status,sync/status}');
  await other.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(other.getByText('The dataset was replaced. Current data has been reloaded. Old unsaved forms and previews were cleared.', {exact: true})).toBeVisible();
  const records = await (await request.get('/api/transactions')).json();
  expect(records.some((record: {quantity: string}) => record.quantity === '987.12345')).toBe(false);
  await capture(other, testInfo, 'backup-isolated-stale-form-rejected.png');
 } finally { await isolated.close(); }
});

test('PIN confirmation keeps the focus ring clear of the actions', async ({ page }, testInfo) => {
 await openApp(page);
 await settings(page);
 const dialog = page.getByRole('dialog', { name: 'Confirm with your PIN' });
 const pin = dialog.getByLabel('App PIN', { exact: true });
 const confirm = dialog.getByRole('button', { name: 'Confirm action', exact: true });
 const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
 for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  await page.setViewportSize(viewport);
  await page.getByRole('button', { name: 'Download backup', exact: true }).click();
  await expect(pin).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath(`pin-layout-${viewport.width}.png`) });

  const panel = (await dialog.boundingBox())!;
  const heading = (await dialog.getByRole('heading').boundingBox())!;
  const field = (await pin.boundingBox())!;
  const primary = (await confirm.boundingBox())!;
  const secondary = (await cancel.boundingBox())!;
  const focusOutset = await pin.evaluate(input => {
   const style = getComputedStyle(input);
   return parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  });

  expect(focusOutset).toBeGreaterThan(0);
  expect(primary.y - (field.y + field.height)).toBeGreaterThan(focusOutset);
  expect(primary.x).toBeCloseTo(field.x);
  expect(heading.x).toBeCloseTo(field.x);
  expect(heading.y - panel.y).toBeCloseTo(panel.y + panel.height - secondary.y - secondary.height);
  const pageWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(panel.x + panel.width / 2).toBeCloseTo(pageWidth / 2, 0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
 }
});

test('PIN confirmation cancels without sending and clears on hide',async({page},testInfo)=>{
 await openApp(page);await settings(page);let exports=0;
 page.on('request',r=>{if(new URL(r.url()).pathname==='/api/backups/download')exports++;});
 await page.getByRole('button',{name:'Download backup',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Confirm with your PIN'});await expect(dialog).toBeVisible();await dialog.getByLabel('App PIN',{exact:true}).fill('123');
 await page.screenshot({path:testInfo.outputPath('fresh-pin-desktop.png'),fullPage:true});await page.keyboard.press('Escape');await expect(dialog).toBeHidden();expect(exports).toBe(0);
 await page.getByRole('button',{name:'Download backup',exact:true}).click();await expect(dialog.getByLabel('App PIN',{exact:true})).toHaveValue('');
 await dialog.getByLabel('App PIN',{exact:true}).fill('123');await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});await expect(dialog).toBeHidden();
 await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();expect(exports).toBe(0);
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Download backup',exact:true}).click();await expect(dialog.getByLabel('App PIN',{exact:true})).toHaveValue('');await page.screenshot({path:testInfo.outputPath('fresh-pin-mobile.png'),fullPage:true});await dialog.getByRole('button',{name:'Cancel',exact:true}).click();expect(exports).toBe(0);
});


test('restore reports unavailable receipt storage before sending replacement',async({page,request})=>{
 const backup=await (await request.post('/api/backups/download',{headers:{'x-app-pin':'123456'},data:{configuration:{staleDays:3}}})).json();
 await openApp(page);await settings(page);await upload(page,backup);
 await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('Full','QuotaExceededError');};});
 let replacements=0;page.on('request',r=>{if(new URL(r.url()).pathname==='/api/backups/restore')replacements++;});
 await page.getByLabel('I understand that this will replace the complete current dataset.',{exact:true}).check();
 await page.getByRole('button',{name:'Replace dataset',exact:true}).click();await confirmPin(page);
 await expect(page.getByRole('alert')).toContainText('Browser storage is unavailable');
 expect(replacements).toBe(0);
});
