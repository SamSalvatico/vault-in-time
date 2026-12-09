import { openApp, reloadApp } from "./helpers.ts";
import { test, expect } from "./fixtures.ts";

test("pricing settings mask the key, save zero spacing, and translate validation", async ({ page, request }) => {
  const path = "/api/pricing-settings";
  await openApp(page);
  await page.getByRole("button", { name: "Automatic pricing", exact: true }).click();
  await page.getByRole("button", { name: "Open pricing settings", exact: true }).click();
  const panel = page.locator('section[aria-labelledby="automatic-pricing-settings"]');
  const key = panel.getByLabel("EODHD API key", { exact: true });
  await expect(key).toHaveAttribute("type", "password");
  try {
    await key.fill("browser-test-key");
    await panel.getByRole("button", { name: "Save and use local key" }).click();
    await expect(key).toHaveValue("");
    await expect(panel.getByText("Using the API key saved on this device.")).toBeVisible();
    const gap = panel.getByLabel(/Minimum price-date gap/);
    await gap.fill("0");
    await panel.getByRole("button", { name: "Save price-date spacing" }).click();
    await expect.poll(async () => (await (await request.get(path)).json()).priceDateGapDays).toBe(0);
    await page.getByLabel("App language").selectOption("it");
    await panel.getByLabel(/Intervallo minimo tra le date dei prezzi/).fill("-1");
    await panel.getByRole("button", { name: "Salva l’intervallo tra le date dei prezzi" }).click();
    await expect(panel.getByRole("alert")).toHaveText("Inserisci un numero intero di giorni maggiore o uguale a zero.");
  } finally {
    await request.post(path, { data: { action: "remove-local-key" } });
    await request.post(path, { data: { action: "save-gap", days: 7 } });
  }
});

test("automatic pricing starts unselected and asks before replacing an existing price", async ({page,request}) => {
 const instrument = await (await request.post("/api/instruments",{data:{name:"EOD sample",assetType:"etf",quotation:"per-unit",eodhdTicker:"SAMPLE",eodhdExchange:"MI",eodhdQuotationConfirmed:true}})).json();
 let commits=0;
 await page.route("**/api/eodhd/status", route=>route.fulfill({json:{configured:true}}));
 await page.route("**/api/eodhd/fetch", route=>route.fulfill({json:[{instrumentId:instrument.id,status:"success",quote:"12"}]}));
 await page.route("**/api/eodhd/review", route=>route.fulfill({json:{token:"token",rows:[{instrumentId:instrument.id,name:"EOD sample",ticker:"SAMPLE",exchange:"MI",date:"2026-11-20",quote:"12",existing:"10",action:"replace",quotation:"per-unit"}]}}));
 await page.route("**/api/eodhd/commit", route=>{ commits++; return route.fulfill({json:{saved:1}}); });
 await openApp(page); await page.getByRole("button",{name:"Automatic pricing"}).click();
 const picker=page.getByRole("checkbox",{name:/EOD sample/}); await expect(picker).not.toBeChecked();
 await page.getByLabel("Price date", { exact: true }).fill("2026-11-20"); await page.getByRole("button",{name:"Select all",exact:true}).click(); await expect(picker).toBeChecked();
 await page.getByRole("button",{name:"Fetch prices",exact:true}).click();
 await expect(page.getByText("10",{exact:true})).toBeVisible();
 const replace=page.getByRole("checkbox",{name:"Replace existing price"}); await expect(replace).not.toBeChecked();
 await expect(page.getByRole("button",{name:"Save selected prices"})).toBeDisabled();
 await replace.check(); await page.getByRole("button",{name:"Save selected prices"}).click();
 await expect(page.getByRole("status").filter({hasText:"1 price observation saved."})).toBeVisible(); expect(commits).toBe(1);
});

test("automatic pricing defaults to the previous local calendar day", async ({page}) => {
 await page.clock.setFixedTime(new Date(2027, 0, 1, 12));
 await openApp(page);
 await page.getByRole("button",{name:"Automatic pricing"}).click();
 await expect(page.getByLabel("Price date", { exact: true })).toHaveValue("2026-12-31");
 await page.getByLabel("Price date", { exact: true }).fill("2027-01-01");
 await expect(page.getByLabel("Price date", { exact: true })).toHaveValue("2027-01-01");
});

test("cached quotes remain readable after reopening during a sync conflict without fetching or saving", async ({page,request}) => {
 const instrument = await (await request.post("/api/instruments",{data:{name:"Cached conflict quote",assetType:"etf",quotation:"per-unit",eodhdTicker:"CACHE",eodhdExchange:"MI",eodhdQuotationConfirmed:true}})).json();
 await page.route("**/api/sync/status", route=>route.fulfill({json:{enrolled:true,blocked:true,phase:"conflict",message:"Resolve conflicting records",pendingChanges:1,pendingUploads:0,lastSyncAt:null,connection:null,details:null,frontier:[]}}));
 await page.route("**/api/eodhd/status", route=>route.fulfill({json:{configured:false}}));
 let fetches=0,commits=0;
 await page.route("**/api/eodhd/fetch", route=>{fetches++;return route.fulfill({status:409,json:{code:"sync_conflict",errors:[{message:"Financial edits are blocked"}]}});});
 await page.route("**/api/eodhd/commit", route=>{commits++;return route.fulfill({status:409,json:{code:"sync_conflict",errors:[{message:"Financial edits are blocked"}]}});});
 await page.route("**/api/eodhd/review", route=>{
  expect(route.request().postDataJSON()).toEqual({date:"2026-11-20",ids:[instrument.id]});
  return route.fulfill({json:{token:"cached-review",rows:[{instrumentId:instrument.id,name:"Cached conflict quote",ticker:"CACHE",exchange:"MI",date:"2026-11-20",quote:"12.34",existing:"10",action:"replace",quotation:"per-unit"}]}});
 });
 await openApp(page);
 await reloadApp(page);
 await page.getByRole("button",{name:"Automatic pricing",exact:true}).click();
 await page.getByLabel("Price date",{exact:true}).fill("2026-11-20");
 await page.getByRole("checkbox",{name:/Cached conflict quote/}).check();
 await expect(page.getByRole("button",{name:"Fetch prices",exact:true})).toBeDisabled();
 await page.getByRole("button",{name:"Review cached quotes",exact:true}).click();
 await expect(page.getByRole("cell",{name:"12.34",exact:true})).toBeVisible();
 await expect(page.getByRole("cell",{name:"20/11/2026",exact:true})).toBeVisible();
 await expect(page.getByRole("checkbox",{name:"Replace existing price"})).toBeDisabled();
 await expect(page.getByRole("button",{name:"Save selected prices"})).toBeDisabled();
 expect(fetches).toBe(0);expect(commits).toBe(0);
 await page.screenshot({path:test.info().outputPath("sync-cached-prices.png"),fullPage:true});
});
