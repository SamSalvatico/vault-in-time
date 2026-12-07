import { test, expect } from './fixtures.ts';
import { openApp, seed } from './helpers.ts';

// Review captures and interaction checks use only the test server's temporary ledger.
test('Signal preserves table context, record details, and narrow navigation', async ({ page, request }) => {
  const {a,i}=await seed(request,'signal');
  for (const [date,quantity] of [['2026-11-29','12.125'],['2026-11-30','8']]) {
    const result=await request.post('/api/transactions',{data:{accountId:a.id,instrumentId:i.id,date,action:'buy',quantity,quote:'102.40',fee:'2',transactionRef:'signal-'+date}});
    expect(result.ok()).toBeTruthy();
  }
  await openApp(page);
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(navigation.locator('.nav-label')).toHaveText(['Portfolio', 'Records', 'Manage']);
  await expect(navigation.getByRole('button')).toHaveText([
    'Overview', 'Reports', 'Bond calendar', 'Transactions', 'Investment income', 'Cash snapshots', 'Price history',
    'Accounts', 'Instruments', 'Import', 'Automatic pricing', 'Sync', 'Settings',
  ]);
  const currentDestination = navigation.getByRole('button', { name: 'Transactions', exact: true });
  await currentDestination.click();
  await currentDestination.hover();
  await expect(currentDestination).toHaveCSS('background-color', 'rgb(229, 198, 44)');
  await page.getByRole('searchbox',{name:'Search saved transactions'}).fill(i.name);
  const table=page.getByRole('table',{name:'Saved transactions'});
  const row=table.getByRole('row').filter({hasText:'signal-2026-11-29'});
  await row.getByRole('button',{name:'Edit',exact:true}).click();
  await expect(page.getByLabel('Quantity or nominal amount')).toHaveValue('12.125');
  await expect(row).toHaveClass('selected-record');
  await row.getByRole('button',{name:'Edit',exact:true}).hover();
  await expect(row).toHaveCSS('background-color', 'rgb(255, 248, 213)');
  await expect(row.locator('.row-action-cell')).toHaveCSS('background-color', 'rgb(255, 248, 213)');
  const panel=page.locator('#transactions-editor');
  const panelBox=(await panel.boundingBox())!,tableBox=(await table.boundingBox())!;
  expect(panelBox.x).toBeGreaterThan(tableBox.x);
  expect(panelBox.y).toBeLessThan(tableBox.y + tableBox.height);
  expect(panelBox.y + panelBox.height).toBeGreaterThan(tableBox.y);
  await page.screenshot({path:test.info().outputPath('signal-desktop-editor.png'),fullPage:true,animations:"disabled"});
  await page.keyboard.press('Escape');
  await row.locator('.row-more > summary').click();
  await expect(row.getByRole('button',{name:'Delete',exact:true})).toBeVisible();
  await expect(row.getByRole('button',{name:'Move earlier'})).toBeDisabled();
  await page.getByRole('button',{name:'More columns',exact:true}).click();
  await expect(table.getByRole('columnheader',{name:'Date',exact:true})).toBeVisible();
  await expect(row).toContainText('signal-2026-11-29');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Menu',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sync',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Automatic pricing',exact:true})).toBeVisible();
  await page.screenshot({path:test.info().outputPath('signal-narrow-navigation.png'),fullPage:true,animations:"disabled"});
  await navigation.getByRole('button',{name:'Transactions',exact:true}).click();
  await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeFocused();
  await expect(navigation).toBeHidden();
  await page.getByRole('button',{name:'Fewer columns',exact:true}).click();
  await page.getByLabel('Sort transactions',{exact:true}).selectOption('quantity');
  await expect(table.locator('tbody tr').first()).toContainText('8.00');
  const narrowRegion = page.getByRole('region', { name: 'Saved transactions', exact: true });
  expect(await narrowRegion.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  await page.screenshot({path:test.info().outputPath('signal-narrow-records.png'),fullPage:true,animations:"disabled"});
  await table.locator('tbody tr').first().getByRole('button',{name:'Edit',exact:true}).click();
  await expect(page.getByLabel('Date',{exact:true})).toBeFocused();
  await expect(table.locator('tbody tr').first()).toHaveCSS('outline-style', 'solid');
  await page.screenshot({path:test.info().outputPath('signal-narrow-editor.png'),fullPage:true,animations:"disabled"});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Menu',exact:true}).click();
  await navigation.getByRole('button',{name:'Reports',exact:true}).click();
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeFocused();
});
