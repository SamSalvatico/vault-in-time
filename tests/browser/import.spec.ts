import { test, expect } from "./fixtures.ts";
import { openDestination, openApp, seed } from "./helpers.ts";

test("instrument CSV previews and saves a default broker and a blank manual tax rate", async ({ page, request }) => {
 const { a } = await seed(request, "csv-default-broker");
 await openApp(page); await openDestination(page, "CSV import");
 await expect(page.getByRole("heading", { name: "Import", exact: true })).toBeVisible();
 await page.getByLabel("CSV type").selectOption("instruments");
 await page.locator(".column-guide > summary").click();
 const guide = page.getByRole("table", { name: "CSV column guide" }).getByRole("row").filter({ hasText: "default_broker" });
 await expect(guide).toContainText("Optional"); await expect(guide).toContainText("broker account name or ID");
 await page.getByLabel("CSV file").setInputFiles({ name: "instruments.csv", mimeType: "text/csv", buffer: Buffer.from(`name,asset_type,quotation,default_broker\nCSV assigned ETF,etf,per-unit,${a.id}`) });
 await page.getByLabel("Tax treatment for new instruments").selectOption("manual");
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await expect(page.getByRole("table", { name: "Import preview" })).toContainText(`Default broker: ${a.name}`);
 await expect(page.getByText(/New instruments use manual tax with a blank rate from/)).toBeVisible();
 await page.getByLabel("Tax treatment for new instruments").selectOption("default");
 await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled();
 await page.getByLabel("Tax treatment for new instruments").selectOption("manual");
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await page.getByRole("button", { name: "Save import" }).click();
 await expect(page.getByRole("status")).toContainText("Created 1");
 const instruments = await (await request.get("/api/instruments")).json();
 expect(instruments.find((i: any) => i.name === "CSV assigned ETF")).toMatchObject({
  defaultBrokerId: a.id,
  taxHistory: [{ mode: "manual", manualRate: null }],
 });
 await openDestination(page, "Instruments");
 await expect(page.getByRole("row").filter({ hasText: "CSV assigned ETF" })).toContainText(a.name);
});

test("column guide describes each import and supplies a template", async ({ page }) => {
 await openApp(page); await openDestination(page, "CSV import");
 await page.getByLabel("CSV type", { exact: true }).selectOption("instruments");
 await page.locator(".column-guide > summary").click();
 const guide = page.getByRole("table", { name: "CSV column guide" });
 await expect(guide.getByRole("row").filter({ hasText: "quotation" })).toContainText("per-unit");
 await expect(guide.getByRole("row").filter({ hasText: "quotation" })).toContainText("percentage");
 await expect(guide.getByRole("cell", { name: "date", exact: true })).toHaveCount(0);
 const downloadPromise = page.waitForEvent("download"); await page.getByRole("button", { name: "Download template" }).click();
 const download = await downloadPromise; expect(download.suggestedFilename()).toContain("instruments");
});

test("instrument import separates fields and aligns file controls across viewport sizes", async ({ page }, testInfo) => {
 await openApp(page);
 await openDestination(page, "CSV import");
 const csvType = page.getByLabel("CSV type", { exact: true });
 const tax = page.getByLabel("Tax treatment for new instruments");
 const file = page.getByLabel("CSV file");
 const download = page.getByRole("button", { name: "Download template" });
 const preview = page.getByRole("button", { name: "Preview", exact: true });
 const save = page.getByRole("button", { name: "Save import" });
 await csvType.selectOption("instruments");

 for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  await page.setViewportSize(viewport);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath(`import-layout-${viewport.width}.png`) });
  const typeBox = (await csvType.boundingBox())!;
  const taxLabel = (await page.locator("label").filter({ has: tax }).boundingBox())!;
  const fileBox = (await file.boundingBox())!;
  const downloadBox = (await download.boundingBox())!;
  const previewBox = (await preview.boundingBox())!;
  const saveBox = (await save.boundingBox())!;

  expect(taxLabel.y - (typeBox.y + typeBox.height)).toBeGreaterThanOrEqual(12);
  expect(taxLabel.x).toBeCloseTo(typeBox.x);
  expect(fileBox.x).toBeCloseTo(typeBox.x);
  expect(fileBox.width).toBeCloseTo(typeBox.width);
  expect(saveBox.x).toBeCloseTo(typeBox.x);
  expect(downloadBox.y + downloadBox.height).toBeCloseTo(previewBox.y + previewBox.height);
  await expect(file).toBeInViewport({ ratio: 1 });
  await expect(preview).toBeInViewport({ ratio: 1 });
 }
});

test("mobile import keeps file controls in view and starts with the column guide closed", async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 844 });
 await openApp(page);
 await page.getByRole("button", { name: "Menu", exact: true }).click();
 await openDestination(page, "CSV import");

 await expect(page.getByRole("button", { name: "Download template" })).toBeInViewport({ ratio: 1 });
 await expect(page.getByLabel("CSV file")).toBeInViewport({ ratio: 1 });
 await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeInViewport({ ratio: 1 });
 const guide = page.getByRole("table", { name: "CSV column guide" });
 await expect(guide).toBeHidden();
 await page.getByText("Accounts CSV column guide and formats", { exact: true }).click();
 await expect(guide).toBeVisible();
});

test("preview and save a cash snapshot", async ({ page, request }) => {
 const { a } = await seed(request, "csv-cash"); await openApp(page);
 await openDestination(page, "CSV import");
 await page.getByLabel("CSV type").selectOption("cash");
 await page.getByLabel("CSV file").setInputFiles({ name: "cash.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,balance\n2024-01-01,${a.id},22`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await expect(page.getByText("1 to create, 0 to skip")).toBeVisible();
 await page.getByRole("button", { name: "Save import" }).click();
 await expect(page.getByRole("status")).toContainText("Created 1");
 expect((await (await request.get(`/api/cash?accountId=${a.id}`)).json()).length).toBe(1);
});

test("a delayed preview cannot replace a newly selected file", async ({ page, request }) => {
 const { a } = await seed(request, "csv-race"); await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("cash");
 const input = page.getByLabel("CSV file");
 await input.setInputFiles({ name: "old.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,balance\n2024-01-01,${a.id},1`) });
 await page.route("**/api/imports/preview", async route => { await new Promise(r => setTimeout(r, 800)); await route.continue(); });
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await input.setInputFiles({ name: "new.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,balance\n2024-01-02,${a.id},2`) });
 await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeEnabled();
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await expect(page.getByRole("table", { name: "Import preview" })).toContainText("2024-01-02");
 await expect(page.getByRole("table", { name: "Import preview" })).not.toContainText("2024-01-01");
});

test("lost response retry sends the same request and creates one transaction", async ({ page, request }) => {
 const { a, i } = await seed(request, "csv-retry"); await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("transactions");
 await page.getByLabel("CSV file").setInputFiles({ name: "trades.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,instrument,action,quantity,quote\n2024-01-01,${a.id},${i.id},buy,1,2`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("button", { name: "Save import" })).toBeEnabled();
 let first: string | null = null;
 await page.route("**/api/imports", async route => { first = route.request().postData(); await route.fetch(); await route.abort(); }, { times: 1 });
 await page.getByRole("button", { name: "Save import" }).click(); await expect(page.getByRole("button", { name: "Retry save" })).toBeEnabled();
 const retry = page.waitForRequest(r => r.url().endsWith("/api/imports") && r.method() === "POST");
 await page.getByRole("button", { name: "Retry save" }).click(); expect((await retry).postData()).toBe(first);
 await expect(page.getByRole("status")).toContainText("Created 1");
 expect((await (await request.get(`/api/transactions?accountId=${a.id}`)).json()).length).toBe(1);
});

test("duplicate decisions are reviewed again and can skip all rows", async ({ page, request }) => {
 const { a, i } = await seed(request, "csv-dupe");
 await request.post("/api/transactions", { data: { date: "2024-01-01", accountId: a.id, instrumentId: i.id, action: "buy", quantity: "1", quote: "2", fee: "0", actualTotal: null } });
 await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("transactions");
 await page.getByLabel("CSV file").setInputFiles({ name: "dup.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,instrument,action,quantity,quote\n2024-01-01,${a.id},${i.id},buy,1,2`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled();
 await page.getByLabel("Row 1 decision").selectOption("skip"); await expect(page.getByText("0 to create, 1 to skip")).toBeVisible();
 await page.getByRole("button", { name: "Save import" }).click(); await expect(page.getByRole("status")).toContainText("skipped 1");
});

test("stale save requires a fresh preview and keeps the source", async ({ page, request }) => {
 const { a } = await seed(request, "csv-stale"); await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("cash");
 await page.getByLabel("CSV file").setInputFiles({ name: "cash.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,balance\n2024-01-01,${a.id},1`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("button", { name: "Save import" })).toBeEnabled();
 await request.post("/api/cash", { data: { accountId: a.id, date: "2024-01-01", balance: "1" } });
 await page.getByRole("button", { name: "Save import" }).click(); await expect(page.getByRole("alert")).toContainText("Preview again");
 await expect(page.getByText("Selected: cash.csv")).toBeVisible(); await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled();
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByText("0 to create, 1 to skip")).toBeVisible();
});

test("saving disables navigation and repeated submissions", async ({ page, request }) => {
 const { a } = await seed(request, "csv-pending"); await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("cash");
 await page.getByLabel("CSV file").setInputFiles({ name: "cash.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,balance\n2024-01-01,${a.id},1`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("button", { name: "Save import" })).toBeEnabled();
 let count = 0; await page.route("**/api/imports", async route => { count++; await new Promise(r => setTimeout(r, 600)); await route.continue(); });
 await page.getByRole("button", { name: "Save import" }).click(); await expect(page.getByRole("button", { name: "Records", exact: true })).toBeDisabled();
 await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled(); await expect(page.getByRole("status")).toContainText("Created 1"); expect(count).toBe(1);
});

test("an empty CSV can be previewed to explain the error", async ({ page }) => {
 await openApp(page); await openDestination(page, "CSV import");
 await page.getByLabel("CSV file").setInputFiles({ name: "empty.csv", mimeType: "text/csv", buffer: Buffer.from("") });
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await expect(page.getByRole("alert")).toContainText("data rows");
});

test("invalid file errors receive focus and allow a corrected upload", async ({ page, request }) => {
 const { a } = await seed(request, "csv-invalid"); await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("cash");
 const input = page.getByLabel("CSV file"); await input.setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("date,account,balance\nwrong,Broker,1") });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("alert")).toBeFocused();
 await input.setInputFiles({ name: "fixed.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,balance\n2024-01-01,${a.id},1`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("button", { name: "Save import" })).toBeEnabled();
});

test("each CSV type shows its complete column guide and correct template", async ({ page }) => {
 await openApp(page); await openDestination(page, "CSV import");
 const expected: Record<string, string[]> = { accounts: ["name","institution","kind","id","tracking_start","tracking_end"], instruments: ["name","asset_type","quotation","id","isin","exposure","default_broker","market","eodhd_ticker","eodhd_exchange"], cash: ["date","account","balance","currency"], transactions: ["date","account","instrument","action","quantity","quote","fee","actual_total","note","transaction_ref","currency"], prices: ["date","instrument","quote","currency"] };
 for (const [kind, headers] of Object.entries(expected)) {
  await page.getByLabel("CSV type").selectOption(kind);
  if (!(await page.getByRole("table", { name: "CSV column guide" }).isVisible())) await page.locator(".column-guide > summary").click();
  const rows = page.getByRole("table", { name: "CSV column guide" }).locator("tbody tr"); await expect(rows).toHaveCount(headers.length);
  for (let index = 0; index < headers.length; index++) { await expect(rows.nth(index).locator("td").first()).toHaveText(headers[index]); await expect(rows.nth(index).locator("td")).toHaveCount(6); }
  const pending = page.waitForEvent("download"); await page.getByRole("button", { name: "Download template" }).click(); const download = await pending;
  const stream = await download.createReadStream(); let body = ""; for await (const chunk of stream!) body += chunk.toString(); expect(body).toBe(headers.join(",") + "\r\n");
 }
});

test("the 300 row limit is enforced before import", async ({ page }) => {
 await openApp(page); await openDestination(page, "CSV import");
 const input = page.getByLabel("CSV file");
 const make = (n: number) => "name,institution,kind\n" + Array.from({ length: n }, (_, i) => `Account ${i},Bank,broker`).join("\n");
 await input.setInputFiles({ name: "300.csv", mimeType: "text/csv", buffer: Buffer.from(make(300)) }); await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByText("300 to create, 0 to skip")).toBeVisible();
 await input.setInputFiles({ name: "301.csv", mimeType: "text/csv", buffer: Buffer.from(make(301)) }); await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("alert")).toContainText("300"); await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled();
});

test("transaction imports supply prices while reports remain incomplete until cash is recorded", async ({ page, request }) => {
 const suffix = Date.now().toString(); const account = `Import broker ${suffix}`, instrument = `Import fund ${suffix}`;
 await openApp(page); await openDestination(page, "CSV import");
 async function run(kind: string, csv: string) {
  await page.getByLabel("CSV type").selectOption(kind);
  await page.getByLabel("CSV file").setInputFiles({ name: `${kind}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview", exact: true }).click(); await expect(page.getByRole("button", { name: "Save import" })).toBeEnabled();
  await page.getByRole("button", { name: "Save import" }).click(); await expect(page.getByRole("status")).toContainText("Created 1");
 }
 await run("accounts", `name,institution,kind\n${account},Bank,broker`);
 await run("instruments", `name,asset_type,quotation\n${instrument},fund,per-unit`);
 await run("transactions", `date,account,instrument,action,quantity,quote\n2024-01-01,${account},${instrument},buy,1,2`);
 const instruments = await (await request.get("/api/instruments")).json();
 const imported = instruments.find((i: any) => i.name === instrument);
 expect(imported.taxHistory).toMatchObject([{ mode: "default", manualRate: null }]);
 const instrumentId = imported.id;
 expect(await (await request.get("/api/prices?instrumentId=" + instrumentId)).json()).toEqual([{ instrumentId, date: "2024-01-01", quote: "2" }]);
 await openDestination(page, "Reports"); await expect(page.getByText(/incomplete/i).first()).toBeVisible();
 await openDestination(page, "CSV import");
 await run("cash", `date,account,balance\n2024-01-01,${account},5`);
 await run("prices", `date,instrument,quote\n2024-01-02,${instrument},3`);
});

test("clearing a duplicate decision keeps the draft reviewable", async ({ page, request }) => {
 const { a, i } = await seed(request, "csv-clear-choice");
 await request.post("/api/transactions", { data: { date: "2024-01-01", accountId: a.id, instrumentId: i.id, action: "buy", quantity: "1", quote: "2", fee: "0", actualTotal: null } });
 await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("transactions");
 await page.getByLabel("CSV file").setInputFiles({ name: "dup.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,instrument,action,quantity,quote\n2024-01-01,${a.id},${i.id},buy,1,2`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click(); await page.getByLabel("Row 1 decision").selectOption("skip");
 await expect(page.getByText("0 to create, 1 to skip")).toBeVisible(); await page.getByLabel("Row 1 decision").selectOption("");
 await expect(page.getByLabel("Row 1 decision")).toHaveValue(""); await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled();
 await page.getByLabel("Row 1 decision").selectOption("keep"); await expect(page.getByRole("button", { name: "Save import" })).toBeEnabled();
});

test("malformed records and reference errors are visible during review", async ({ page, request }) => {
 const { a } = await seed(request, "csv-review-errors");
 await openApp(page); await openDestination(page, "CSV import"); await page.getByLabel("CSV type").selectOption("transactions");
 await page.getByLabel("CSV file").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from(`date,account,instrument,action,quantity,quote\n2024-01-01,${a.id},missing,buy,1,2\n2024-01-02,${a.id},short\n2024-01-03,${a.id},extra,buy,1,2,unexpected`) });
 await page.getByRole("button", { name: "Preview", exact: true }).click();
 await expect(page.getByRole("alert")).toContainText("Row 1: instrument: Unknown reference");
 const rows = page.getByRole("table", { name: "Import preview" }).locator("tbody tr");
 await expect(rows).toHaveCount(3); await expect(rows.nth(1)).toContainText("short"); await expect(rows.nth(2)).toContainText("unexpected");
 await expect(page.getByRole("button", { name: "Save import" })).toBeDisabled();
});
