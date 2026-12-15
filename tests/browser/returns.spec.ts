import {test,expect} from './fixtures.ts';
import { openDestination, openApp, seed } from './helpers.ts';
test('income entry, corrections, CSV duplicates and return audit render on desktop and mobile',async({page,request})=>{
 const {a,i}=await seed(request,'f03');
 await request.post('/api/transactions',{data:{accountId:a.id,instrumentId:i.id,date:'2025-01-01',action:'buy',quantity:'10',quote:'100',fee:'0'}});
 for(const [date,quote] of [['2025-12-31','100'],['2026-12-31','110']])await request.post('/api/prices',{data:{instrumentId:i.id,date,quote}});
 await openApp(page);await openDestination(page, 'Investment income');
 await expect(page.getByText('No recorded income payments.')).toBeVisible();await page.screenshot({path:test.info().outputPath('income-empty.png'),fullPage:true});
 await expect(page.getByLabel('Net amount received',{exact:true})).toBeHidden();
 await page.getByRole('button',{name:'Add income',exact:true}).click();
 await page.getByRole('combobox',{name:'Payment account',exact:true}).selectOption(a.id);await page.getByRole('combobox',{name:'Payment instrument',exact:true}).selectOption(i.id);await page.getByLabel('Payment date',{exact:true}).fill('2026-12-31');await page.getByLabel('Net amount received',{exact:true}).fill('50');
 await page.getByRole('button',{name:'Save income',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Income saved'})).toBeVisible();
 await page.screenshot({path:test.info().outputPath('income-success.png'),fullPage:true});
 await openDestination(page, 'Reports');await page.getByLabel('Report account').selectOption(a.id);await page.getByLabel('From date',{exact:true}).fill('01/01/2026');await page.getByLabel('To date',{exact:true}).fill('31/12/2026');await page.getByRole('button',{name:'Update reports'}).click();await expect(page.getByRole('button',{name:'Update reports'})).toBeEnabled();
 const section=page.locator('details[data-report="investment-return"]');await section.locator(':scope > summary').click();const instrument = section.getByRole('table',{name:'Return results by instrument'}).getByRole('row').filter({hasText:i.name});await expect(instrument).toContainText('150.00 EUR');await expect(instrument).toContainText('50.00 EUR');await expect(section.getByRole('columnheader',{name:/XIRR/})).toHaveCount(0);await expect(section.locator('.positive-proceeds')).toHaveCount(0);
 await page.locator('details[data-report="history"] > summary').click();await section.screenshot({path:test.info().outputPath('returns-desktop.png')});
 await section.getByText('Cash-flow audit',{exact:true}).click();await section.getByRole('searchbox',{name:'Search return cash-flow audit'}).fill('no match');await expect(section).toContainText('No matching records');await expect(instrument).toContainText('150.00 EUR');await section.getByRole('searchbox',{name:'Search return cash-flow audit'}).fill('');
 await page.setViewportSize({width:390,height:844});await section.scrollIntoViewIfNeeded();await page.screenshot({path:test.info().outputPath('returns-mobile.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();await page.setViewportSize({width:1440,height:1000});
 await openDestination(page, 'Investment income');const row=page.getByRole('table',{name:'Income payments'}).getByRole('row').filter({hasText:a.name});await row.getByRole('button',{name:'Edit'}).click();await page.getByLabel('Net amount received',{exact:true}).fill('0');await page.getByRole('button',{name:'Update income'}).click();await expect(page.getByRole('status').filter({hasText:'Income updated'})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 await row.getByRole('button',{name:'Edit',exact:true}).click();
 const remove = row.getByRole('button',{name:'Delete',exact:true});
 await remove.press('Enter');
 const cancelDelete = page.getByRole('button',{name:'Cancel delete',exact:true});
 await expect(cancelDelete).toBeFocused();
 await expect(cancelDelete).toBeInViewport();
 await cancelDelete.press('Enter');
 await expect(remove).toBeFocused();
 await expect(page.getByLabel('Net amount received',{exact:true})).toHaveValue('0');
 await remove.press('Enter');
 await page.getByRole('button',{name:'Confirm delete income'}).click();
 await expect(page.getByText('No recorded income payments.')).toBeVisible();
 await page.setViewportSize({width:1440,height:1000});
 await openDestination(page, 'CSV import');await page.getByLabel('CSV type').selectOption('income');const csv=`date,account,instrument,payment_type,amount\n2026-12-31,${a.id},${i.id},dividend,50\n2026-12-31,${a.id},${i.id},dividend,50`;
 await page.getByLabel('CSV file',{exact:true}).setInputFiles({name:'income.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});await page.getByRole('button',{name:'Preview',exact:true}).click();await page.getByLabel('Row 2 decision').selectOption('keep');await expect(page.getByRole('button',{name:'Save import'})).toBeEnabled();await page.screenshot({path:test.info().outputPath('income-import-review.png'),fullPage:true});await page.getByRole('button',{name:'Save import'}).click();await expect(page.getByRole('status').filter({hasText:'Created 2'})).toBeVisible();
});

test('return empty data, missing values, source prices, loading and error states',async({page,request})=>{
 const {a,i}=await seed(request,'f03-states');
 await openApp(page);await openDestination(page, 'Reports');await page.getByLabel('Report account').selectOption(a.id);await page.getByLabel('From date',{exact:true}).fill('01/01/2026');await page.getByLabel('To date',{exact:true}).fill('31/12/2026');await page.getByRole('button',{name:'Update reports'}).click();await expect(page.getByRole('button',{name:'Update reports'})).toBeEnabled();
 const section=page.locator('details[data-report="investment-return"]');await section.locator(':scope > summary').click();await expect(section).toContainText('No investment activity or holdings');await section.screenshot({path:test.info().outputPath('returns-empty.png')});
 await request.post('/api/transactions',{data:{date:'2025-01-01',accountId:a.id,instrumentId:i.id,action:'buy',quantity:'10',quote:'100',fee:'0'}});await request.delete(`/api/prices/${i.id}/2025-01-01`);
 await page.getByRole('button',{name:'Update reports'}).click();await expect(section.getByRole('table',{name:'Return results by instrument'})).toContainText('Unavailable');await expect(section.locator('.notice')).toHaveCount(0);await section.screenshot({path:test.info().outputPath('returns-incomplete.png')});
 await request.post('/api/prices',{data:{instrumentId:i.id,date:'2025-12-01',quote:'100'}});await page.getByRole('button',{name:'Update reports'}).click();await section.getByText('Cash-flow audit',{exact:true}).click();await expect(section.getByRole('table',{name:'Return cash-flow audit'})).toContainText('01/12/2025');
 await page.getByLabel('From date',{exact:true}).fill('01/12/2026');await page.getByRole('button',{name:'Update reports'}).click();await expect(section.locator('.notice')).toHaveCount(0);
 await page.route('**/api/reports/returns?*',async route=>{await new Promise(r=>setTimeout(r,500));await route.continue();});await page.getByRole('button',{name:'Update reports'}).click();await expect(page.getByRole('status').filter({hasText:'Loading recorded history'})).toBeVisible();await page.screenshot({path:test.info().outputPath('returns-loading.png'),fullPage:true});await expect(page.getByRole('button',{name:'Update reports'})).toBeEnabled();await page.unroute('**/api/reports/returns?*');
 await page.route('**/api/reports/returns?*',route=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({code:'server_error',errors:[{message:'Return service unavailable.'}]})}));await page.getByRole('button',{name:'Update reports'}).click();await expect(page.getByRole('alert')).toContainText('previous report');await page.screenshot({path:test.info().outputPath('returns-error.png'),fullPage:true});
});
test('income save locks navigation, preserves failed drafts and safely completes delayed writes',async({page,request})=>{
 const {a,i}=await seed(request,'f03-pending');
 expect((await request.post('/api/income',{data:{accountId:a.id,instrumentId:i.id,date:'2026-01-01',paymentType:'coupon',amount:'7'}})).ok()).toBeTruthy();
 await openApp(page);await openDestination(page, 'Investment income');await page.getByRole('button',{name:'Add income',exact:true}).click();await page.getByRole('combobox',{name:'Payment account',exact:true}).selectOption(a.id);await page.getByRole('combobox',{name:'Payment instrument',exact:true}).selectOption(i.id);await page.getByLabel('Net amount received',{exact:true}).fill('25');
 await page.route('**/api/income',async route=>{if(route.request().method()==='POST')await route.fulfill({status:422,contentType:'application/json',body:JSON.stringify({code:'validation',errors:[{message:'Check the payment amount.'}]})});else await route.continue();});await page.getByRole('button',{name:'Save income',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Check the payment');await expect(page.getByLabel('Net amount received',{exact:true})).toHaveValue('25');await page.screenshot({path:test.info().outputPath('income-error.png'),fullPage:true});await page.unroute('**/api/income');
 let release:()=>void=()=>{};const hold=new Promise<void>(resolve=>{release=resolve;});await page.route('**/api/income',async route=>{if(route.request().method()==='POST')await hold;await route.continue();});await page.getByRole('button',{name:'Save income',exact:true}).click();await expect(page.getByRole('button',{name:'Reports',exact:true})).toBeDisabled();await page.screenshot({path:test.info().outputPath('income-saving.png'),fullPage:true});release();await expect(page.getByRole('status').filter({hasText:'Income saved'})).toBeVisible();await expect(page.getByRole('button',{name:'Reports',exact:true})).toBeEnabled();await expect(page.getByRole('table',{name:'Income payments'})).toContainText('25.00 EUR');
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:test.info().outputPath('income-mobile.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
});

test('income editor opens on demand, collapses with its draft, and returns focus after save and cancel',async({page,request})=>{
 const {a,i}=await seed(request,'f03-editor');await request.post('/api/income',{data:{accountId:a.id,instrumentId:i.id,date:'2026-01-01',paymentType:'coupon',amount:'20'}});
 await openApp(page);await openDestination(page, 'Investment income');const add=page.getByRole('button',{name:'Add income',exact:true});await expect(add).toBeVisible();await expect(page.getByLabel('Net amount received',{exact:true})).toBeHidden();await add.click();await page.getByLabel('Net amount received',{exact:true}).fill('7');await page.getByRole('button',{name:'Hide income form'}).click();await add.click();await expect(page.getByLabel('Net amount received',{exact:true})).toHaveValue('7');await page.getByRole('button',{name:'Cancel income'}).click();await expect(add).toBeFocused();
 const row=page.getByRole('table',{name:'Income payments'}).getByRole('row').filter({hasText:a.name});const edit=row.getByRole('button',{name:'Edit',exact:true});await edit.click();await page.getByRole('button',{name:'Cancel income'}).click();await expect(edit).toBeFocused();await edit.click();await page.getByLabel('Net amount received',{exact:true}).fill('21');await page.getByRole('button',{name:'Update income',exact:true}).click();await expect(edit).toBeFocused();await expect(page.getByLabel('Net amount received',{exact:true})).toBeHidden();await expect(row).toContainText('21.00 EUR');
 await add.click();await page.getByRole('combobox',{name:'Payment account',exact:true}).selectOption(a.id);await page.getByRole('combobox',{name:'Payment instrument',exact:true}).selectOption(i.id);await page.getByLabel('Net amount received',{exact:true}).fill('10');await page.getByRole('button',{name:'Save and add another income',exact:true}).click();await expect(page.getByLabel('Net amount received',{exact:true})).toHaveValue('');await expect(page.getByLabel('Net amount received',{exact:true})).toBeFocused();await expect(page.getByRole('combobox',{name:'Payment account',exact:true})).toHaveValue(a.id);await page.getByRole('button',{name:'Cancel income'}).click();
 await page.screenshot({path:test.info().outputPath('income-editor-closed.png'),fullPage:true});
});
