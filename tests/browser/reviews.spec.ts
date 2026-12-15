import { test,expect } from './fixtures.ts';
import { openApp, reloadApp, seed } from './helpers.ts';

test('monthly review setup opens the corresponding management page', async ({page,request}) => {
  const {a} = await seed(request, 'review-setup');
  await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));
  await page.route('**/api/reviews/2026-10?*', async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), accounts: [] } });
  });
  await openApp(page, '/?view=review');
  await page.getByRole('button', {name:'Set up accounts',exact:true}).press('Enter');
  await expect(page.getByRole('heading', {name:'Accounts',level:1})).toBeFocused();
  await page.unroute('**/api/reviews/2026-10?*');
  await reloadApp(page);
  await page.getByLabel('Review account', {exact:true}).selectOption(a.id);
  const edit = page.getByRole('button', {name:/^(Add|Edit) statement evidence$/});
  const setup = page.getByRole('button', {name:'Set up an instrument',exact:true});
  if (await edit.isVisible()) await edit.click();
  await setup.press('Enter');
  await expect(page.getByRole('heading', {name:'Instruments',level:1})).toBeFocused();
});
test('monthly review saves evidence, compares full precision, completes exceptions and retains prior versions',async({page,request},testInfo)=>{
 // Each confirmation recalculates the month for all accounts in the shared test database.
 test.setTimeout(90_000);
 const {a,i}=await seed(request,'review-'+Date.now());
 await request.post('/api/cash',{data:{accountId:a.id,date:'2026-08-31',balance:'1000'}});
 await request.post('/api/transactions',{data:{accountId:a.id,instrumentId:i.id,date:'2026-09-01',action:'buy',quantity:'3.12345',quote:'20',fee:'0',actualTotal:'200',cashAdjustment:true}});
 await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));
 await openApp(page, '/?view=review');
 await expect(page.getByLabel('Review month',{exact:true})).toHaveValue('2026-10');await page.getByLabel('Review account',{exact:true}).selectOption(a.id);
 await expect(page.getByLabel('Statement balance date',{exact:true})).toBeHidden();
 await page.getByRole('button',{name:'Add statement evidence',exact:true}).click();
 await page.getByLabel('Statement balance date',{exact:true}).fill('2026-10-31');await page.getByLabel('Statement issue date',{exact:true}).fill('2026-11-03');await page.getByLabel('Statement reference',{exact:true}).fill('October reference');await page.getByLabel('Statement cash EUR',{exact:true}).fill('850');
 await page.getByRole('button',{name:'Add statement position',exact:true}).click();await page.getByLabel('Statement position label 1',{exact:true}).fill('ETF statement');await page.getByLabel('Statement instrument 1',{exact:true}).selectOption(i.id);await page.getByLabel('Statement quantity 1',{exact:true}).fill('3.12');await page.getByLabel('All statement positions are entered',{exact:true}).check();await page.getByLabel('All statement income is entered',{exact:true}).check();await page.getByRole('button',{name:'Save statement evidence',exact:true}).click();await expect(page.getByText('Statement evidence saved.',{exact:true})).toBeVisible();
 await expect(page.getByRole('table',{name:'Quantity comparisons',exact:true})).toContainText('0.00345');await expect(page.getByRole('table',{name:'Cash comparison',exact:true})).toContainText('800.00 EUR');await expect(page.getByRole('table',{name:'Cash comparison',exact:true})).toContainText('50.00 EUR');
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-desktop-comparisons.png'),fullPage:true});
 await reloadApp(page);await page.getByLabel('Review account',{exact:true}).selectOption(a.id);await page.getByRole('button',{name:'Edit statement evidence',exact:true}).click();await expect(page.getByLabel('Statement reference',{exact:true})).toHaveValue('October reference');await page.getByRole('button',{name:'Hide statement form',exact:true}).click();
 const checks=page.getByRole('region',{name:'Review checks',exact:true});for(const label of ['Statement evidence','Cash balances','Investment quantities','Price observations','Recorded income']){const region=checks.getByRole('group',{name:label,exact:true});if(await region.getByLabel('Exception reason',{exact:true}).isVisible())await region.getByLabel('Exception reason',{exact:true}).fill('Inspected; waiting for corrected statement.');await region.getByRole('button',{name:'Confirm '+label,exact:true}).click();await expect(region.getByText('Inspected',{exact:true})).toBeVisible({timeout:15_000});}
 await page.getByRole('button',{name:'Complete account review',exact:true}).click();await expect(page.getByTestId('selected-review-status')).toHaveText('Completed with exceptions',{timeout:15_000});
 await page.getByRole('button',{name:'Completion history',exact:true}).click();await expect(page.getByRole('region',{name:'Completion history',exact:true})).toContainText('October reference');await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-desktop-completed.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-mobile-completed.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('review keeps unidentified draft, error recovery and pending navigation guard',async({page,request},testInfo)=>{
 const {a}=await seed(request,'review-unknown-'+Date.now());await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));await openApp(page, '/?view=review');await page.getByLabel('Review account',{exact:true}).selectOption(a.id);
 await page.getByRole('button',{name:'Add statement evidence',exact:true}).click();
 await page.getByRole('button',{name:'Add statement position',exact:true}).click();await page.getByLabel('Statement position label 1',{exact:true}).fill('Unidentified fund');await page.getByLabel('Statement quantity 1',{exact:true}).fill('1.2345');await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-mobile-statement-form.png'),fullPage:true});await page.setViewportSize({width:1440,height:1000});
 await page.route('**/api/reviews/2026-10/accounts/*/evidence?*',async route=>{await new Promise(resolve=>setTimeout(resolve,500));await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'server',errors:[{message:'Test server unavailable'}]})});});
 const pending=page.getByRole('button',{name:'Save statement evidence',exact:true}).click();await expect(page.getByRole('button',{name:'Records',exact:true})).toBeDisabled();await pending;await expect(page.getByRole('alert')).toContainText('Test server unavailable');await expect(page.getByLabel('Statement position label 1',{exact:true})).toHaveValue('Unidentified fund');await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-error-preserved-draft.png'),fullPage:true});await page.unroute('**/api/reviews/2026-10/accounts/*/evidence?*');await page.getByRole('button',{name:'Save statement evidence',exact:true}).click();await expect(page.getByRole('table',{name:'Quantity comparisons',exact:true})).toContainText('Unidentified fund');await expect(page.getByRole('table',{name:'Quantity comparisons',exact:true})).toContainText('Unavailable');
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-mobile-incomplete.png'),fullPage:true});
});
test('review loading and read failure keep a working retry and current-month preparation stays open',async({page,request},testInfo)=>{
 await seed(request,'review-load-'+Date.now());await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));let first=true;
 await page.route('**/api/reviews/2026-10?*',async route=>{if(first){first=false;await new Promise(resolve=>setTimeout(resolve,800));await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'server',errors:[{message:'Review read unavailable'}]})});}else await route.continue();});await openApp(page, '/?view=review');await expect(page.getByText('Loading monthly review…',{exact:true})).toBeVisible();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-loading.png'),fullPage:true});await expect(page.getByRole('alert')).toContainText('Review read unavailable');await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-read-error.png'),fullPage:true});await page.getByRole('button',{name:'Refresh review',exact:true}).click();await expect(page.getByLabel('Review account',{exact:true})).toBeVisible();await page.getByLabel('Review month',{exact:true}).fill('2026-11');await expect(page.getByText('This month stays open until it has ended. You can save evidence and inspect checks now.',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Complete month review',exact:true})).toBeDisabled();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('review-current-month.png'),fullPage:true});
});
