import { browserUiDirectory } from "./web-build.ts";
import { expect, test, type Page } from "@playwright/test";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata, listRecords, mutateRecord, saveBatch } from "@financial-life/data/node/records";
import { listenerHosts } from "../../apps/api/src/access-http.ts";
import { createAuthenticatedApi } from "../helpers/authenticated-api.ts";
import { openDestination, openApp, reloadApp } from "./helpers.ts";

const workspace = test.extend<{ workspace: { origin: string; db: ReturnType<typeof openDatabase> } }>({
  workspace: async ({}, use) => {
    const db = openDatabase(":memory:");
    const allowedHosts: string[] = [];
    const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: browserUiDirectory() });
    try {
      const origin = await app.listen({ host: "127.0.0.1", port: 0 });
      allowedHosts.push(...listenerHosts(origin));
      await use({ origin, db });
    } finally {
      await app.close();
      db.close();
    }
  },
});

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function total(page: Page) {
  return page.getByRole("region", { name: "Tracked financial assets" }).locator("dd");
}

async function selectDate(page: Page, date: string) {
  await page.getByRole("textbox", { name: "Valuation date", exact: true }).fill(date);
  await button(page, "Update valuation").click();
}

workspace("a saved bank account resumes setup and a dated zero balance produces a complete valuation", async ({ page, workspace: { origin } }, testInfo) => {
  await openApp(page, origin);
  await button(page, "Start with my data").click();
  await button(page, "Create account").click();
  const account = page.getByRole("form", { name: "Account form" });
  await account.getByLabel("Account name").fill("First bank");
  await account.getByLabel("Institution").fill("Example bank");
  await account.getByLabel("Account kind").selectOption("bank");
  await button(page, "Save account").click();
  await expect(page.getByLabel("Setup account")).toBeVisible();

  await openDestination(page, "Settings");
  await openDestination(page, "Overview");
  await expect(page.getByLabel("Setup account").locator("option:checked")).toHaveText("First bank");
  await reloadApp(page);
  await button(page, "Start with my data").click();
  await expect(page.getByLabel("Setup account").locator("option:checked")).toHaveText("First bank");
  await page.screenshot({ path: testInfo.outputPath("guided-setup-desktop.png") });
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const accountSelect = await page.getByLabel("Setup account").boundingBox();
  const cashButton = await button(page, "Record cash balance").boundingBox();
  expect(cashButton!.y).toBeGreaterThanOrEqual(accountSelect!.y + accountSelect!.height);
  await page.screenshot({ path: testInfo.outputPath("guided-setup-narrow.png") });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await selectDate(page, "12/05/2024");
  await button(page, "Record cash balance").click();
  await expect(page.getByRole("combobox", { name: "Account", exact: true })).toHaveValue("First bank");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("12/05/2024");
  await button(page, "Save cash snapshot").click();
  await expect(page.getByLabel("Balance", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Balance", { exact: true }).fill("0");
  await button(page, "Save cash snapshot").click();
  await expect(total(page)).toHaveText("0.00 EUR");
  await expect(page.getByText("Snapshot 12/05/2024", { exact: true })).toBeVisible();
  await expect(page.getByText("Valuation incomplete", { exact: true })).toHaveCount(0);
});

for (const holdsCash of [false, true]) {
  workspace(holdsCash ? "a broker cash repair returns to the selected valuation date" : "a priced purchase completes setup when broker cash tracking is off", async ({ page, workspace: { origin, db } }) => {
    const broker = createMetadata(db, "accounts", { name: "First broker", institution: "Example broker", kind: "broker", holdsCash });
    await openApp(page, origin);
    await selectDate(page, "12/05/2024");
    await button(page, "Start with my data").click();
    await expect(button(page, "Record cash balance")).toHaveCount(holdsCash ? 1 : 0);
    await button(page, "Record investment purchase").click();
    await page.getByLabel("Date", { exact: true }).fill("11/05/2024");
    await page.getByLabel("Quantity or nominal amount").fill("5");
    await page.getByLabel("Quote", { exact: true }).fill("10");
    await button(page, "Create instrument").click();
    await page.getByLabel("Instrument name").fill("First ETF");
    await button(page, "Save instrument").click();

    await expect(page.getByLabel("Date", { exact: true })).toHaveValue("11/05/2024");
    await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue("5");
    await expect(page.getByLabel("Quote", { exact: true })).toHaveValue("10");
    await expect(page.getByRole("combobox", { name: "Account", exact: true })).toHaveValue(broker.name);
    await expect(page.getByRole("combobox", { name: "Instrument", exact: true })).toHaveValue("First ETF");
    await button(page, "Save transaction").click();
    await expect(total(page)).toHaveText("50.00 EUR");
    await expect(page.getByText("As of 12/05/2024", { exact: true })).toBeVisible();
    await expect(page.getByText("Price 11/05/2024", { exact: true })).toBeVisible();
    expect(listRecords(db, "prices")).toMatchObject([{ date: "2024-05-11", quote: "10" }]);

    if (!holdsCash) {
      await expect(page.getByText("Valuation incomplete", { exact: true })).toHaveCount(0);
      await expect(page.getByText("0 missing values", { exact: true })).toBeVisible();
      return;
    }
    await expect(page.getByText("Known subtotal", { exact: true })).toBeVisible();
    await button(page, "Update values").click();
    await button(page, "Add balance · First broker").click();
    await expect(page.getByRole("textbox", { name: "Observation date · First broker", exact: true })).toHaveValue("2024-05-12");
    await page.getByLabel("Balance (EUR) · First broker", { exact: true }).fill("20");
    await button(page, "Save balances").click();
    await expect(page.getByRole("heading", { name: "Saved this visit" })).toBeVisible();
    await button(page, "Back to Overview").click();
    await expect(total(page)).toHaveText("70.00 EUR");
    await expect(page.getByText("As of 12/05/2024", { exact: true })).toBeVisible();
    await expect(page.getByText("Snapshot 12/05/2024", { exact: true })).toBeVisible();
    await expect(page.getByText("Price 11/05/2024", { exact: true })).toBeVisible();
  });
}

workspace("first-run backup and device actions open the existing controls", async ({ page, workspace: { origin } }) => {
  await openApp(page, origin);
  await button(page, "Restore a backup").click();
  await expect(page.getByRole("heading", { name: "Backup and restore" })).toBeFocused();
  await expect(page.getByLabel("Select backup")).toBeVisible();
  await openDestination(page, "Overview");
  await button(page, "Connect another device").click();
  await expect(page.getByRole("heading", { name: "Sync", exact: true })).toBeVisible();
  await expect(button(page, "Sync now")).toBeVisible();
});

workspace("a missing price repair preserves both the valuation date and the ordinary price draft", async ({ page, workspace: { origin, db } }) => {
  const broker = createMetadata(db, "accounts", { name: "Price broker", institution: "Example broker", kind: "broker", holdsCash: false });
  const instrument = createMetadata(db, "instruments", { name: "Unpriced ETF", assetType: "etf", quotation: "per-unit" });
  saveBatch(db, { kind: "transactions", rows: [
    { accountId: broker.id, instrumentId: instrument.id, date: "2024-05-10", action: "buy", quantity: "5", quote: "10", fee: "0" },
  ] });
  db.prepare("DELETE FROM prices").run();
  await openApp(page, origin);
  await openDestination(page, "Prices");
  await button(page, "Add price").click();
  await page.getByLabel("Quote", { exact: true }).fill("99");
  await openDestination(page, "Overview");
  await selectDate(page, "12/05/2024");
  await button(page, "Update values").click();
  await button(page, "Add price · Unpriced ETF").click();
  await expect(page.getByRole("textbox", { name: "Observation date · Unpriced ETF", exact: true })).toHaveValue("2024-05-12");
  await page.getByLabel("Price (EUR per unit) · Unpriced ETF", { exact: true }).fill("12");
  await button(page, "Save prices").click();
  await expect(page.getByRole("heading", { name: "Saved this visit" })).toBeVisible();
  await button(page, "Back to Overview").click();
  await expect(total(page)).toHaveText("60.00 EUR");
  await expect(page.getByText("As of 12/05/2024", { exact: true })).toBeVisible();
  await expect(page.getByText("Price 12/05/2024", { exact: true })).toBeVisible();
  await openDestination(page, "Prices");
  await expect(page.getByLabel("Quote", { exact: true })).toHaveValue("99");
});

workspace("guided account creation keeps an ordinary account edit available", async ({ page, workspace: { origin, db } }) => {
  const account = createMetadata(db, "accounts", { name: "Saved bank", institution: "Example bank", kind: "bank" });
  await openApp(page, origin);
  await openDestination(page, "Accounts");
  await button(page, "Edit account").click();
  await page.getByLabel("Account name").fill("Unsaved bank edit");

  await openDestination(page, "Overview");
  await button(page, "Start with my data").click();
  await button(page, "Create account").click();
  await expect(page.getByLabel("Account name")).toHaveValue("");
  await page.getByLabel("Account name").fill("New bank");
  await page.getByLabel("Institution").fill("Example bank");
  await button(page, "Save account").click();
  await expect(page.getByLabel("Setup account").locator("option:checked")).toHaveText("New bank");
  expect(listRecords(db, "accounts")).toContainEqual(account);

  await openDestination(page, "Accounts");
  await expect(page.getByLabel("Account name")).toHaveValue("Unsaved bank edit");
});

workspace("guided instrument creation keeps an ordinary instrument edit available", async ({ page, workspace: { origin, db } }) => {
  createMetadata(db, "accounts", { name: "Broker", institution: "Example broker", kind: "broker", holdsCash: false });
  const instrument = createMetadata(db, "instruments", { name: "Saved ETF", assetType: "etf", quotation: "per-unit" });
  await openApp(page, origin);
  await openDestination(page, "Instruments");
  await button(page, "Edit instrument").click();
  await page.getByLabel("Instrument name").fill("Unsaved ETF edit");

  await openDestination(page, "Overview");
  await button(page, "Start with my data").click();
  await button(page, "Record investment purchase").click();
  await button(page, "Create instrument").click();
  await expect(page.getByLabel("Instrument name")).toHaveValue("");
  await page.getByLabel("Instrument name").fill("New ETF");
  await button(page, "Save instrument").click();
  await expect(page.getByRole("combobox", { name: "Instrument", exact: true })).toHaveValue("New ETF");
  expect(listRecords(db, "instruments")).toContainEqual(instrument);

  await openDestination(page, "Instruments");
  await expect(page.getByLabel("Instrument name")).toHaveValue("Unsaved ETF edit");
});

workspace("a purchase draft can resume after another record completes setup", async ({ page, workspace: { origin, db } }) => {
  const account = createMetadata(db, "accounts", { name: "Broker", institution: "Example broker", kind: "broker" });
  await openApp(page, origin);
  await selectDate(page, "12/05/2024");
  await button(page, "Start with my data").click();
  await button(page, "Record investment purchase").click();
  await page.getByLabel("Quantity or nominal amount").fill("5");
  await button(page, "Back to Overview").click();
  saveBatch(db, { kind: "cash", rows: [{ accountId: account.id, date: "2024-05-12", balance: "20" }] });
  await openDestination(page, "Reports");
  await openDestination(page, "Overview");
  await expect(total(page)).toHaveText("20.00 EUR");

  await page.getByRole("button", { name: /Resume transaction draft/ }).click();
  await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue("5");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("12/05/2024");
});

workspace("setup explains when the selected date falls outside account tracking", async ({ page, workspace: { origin, db } }) => {
  createMetadata(db, "accounts", { name: "Closed bank", institution: "Example bank", kind: "bank", trackingEnd: "2024-05-10" });
  await openApp(page, origin);
  await selectDate(page, "12/05/2024");
  await button(page, "Start with my data").click();
  await expect(page.getByText("Choose a valuation date within this account’s tracking period.")).toBeVisible();
  await expect(button(page, "Record cash balance")).toHaveCount(0);
  await selectDate(page, "10/05/2024");
  await expect(button(page, "Record cash balance")).toBeVisible();
});

workspace("Update values saves a dated balance and one shared price while retaining a skipped gap", async ({ page, workspace: { origin, db } }) => {
  const account = (name: string, holdsCash = true) => createMetadata(db, "accounts", { name, institution: name, kind: "broker", holdsCash });
  const a = account("North Broker"), b = account("South Broker", false);
  const skipped = account("Unavailable Bank"), older = account("Statement Bank"), other = account("Other Bank");
  const etf = createMetadata(db, "instruments", { name: "Shared ETF", assetType: "etf", quotation: "per-unit" });
  saveBatch(db, { kind: "transactions", rows: [a, b].map(({ id: accountId }) => ({
    accountId, instrumentId: etf.id, date: "2026-11-02", action: "buy", quantity: "1", quote: "10", fee: "0",
  })) });
  db.exec("DELETE FROM prices");
  saveBatch(db, { kind: "cash", rows: [
    { accountId: older.id, date: "2026-11-20", balance: "8" },
    { accountId: other.id, date: "2026-11-20", balance: "3" },
  ] });
  await openApp(page, origin);
  await selectDate(page, "30/11/2026");
  await expect(page.getByText("3 missing values", { exact: true })).toBeVisible();
  await button(page, "Update values").click();
  await expect(page.getByRole("heading", { name: "Update values for 30/11/2026" })).toBeFocused();
  await expect(button(page, "Add price · Shared ETF")).toHaveCount(1);
  await expect(page.getByText("Held at North Broker, South Broker")).toBeVisible();
  await button(page, "Skip · Unavailable Bank").click();
  await expect(page.getByRole("heading", { name: "Skipped this visit" })).toBeVisible();
  await expect(page.getByText("3 missing values", { exact: true })).toBeVisible();
  await button(page, "Add transaction").click();
  await expect(page.getByRole("textbox", { name: "Date", exact: true })).toHaveValue("30/11/2026");
  await button(page, "Back to Update values").click();
  await expect(page.getByRole("heading", { name: "Skipped this visit" })).toBeVisible();

  await button(page, "Add balance · North Broker").press("Enter");
  const balance = (name: string) => page.getByLabel(`Balance (EUR) · ${name}`, { exact: true });
  const date = (name: string) => page.getByRole("textbox", { name: `Observation date · ${name}`, exact: true });
  await expect(balance("North Broker")).toBeFocused();
  await expect(balance("North Broker")).toHaveValue("");
  await page.keyboard.press("Shift+Tab");
  await expect(date("North Broker")).toBeFocused();
  await expect(date("North Broker")).toHaveValue("2026-11-30");
  await date("North Broker").fill("2026-11-28");
  await page.keyboard.press("Tab");
  await expect(balance("North Broker")).toBeFocused();
  await balance("North Broker").fill("0.00");
  await balance("Other Bank").fill("5");
  await date("Statement Bank").fill("2026-11-20");
  await balance("Statement Bank").fill("15");
  await button(page, "Save balances").click();
  await expect(page.getByRole("row", { name: /Statement Bank/ }).getByRole("alert")).toContainText("already exists");
  expect(listRecords(db, "cash")).toHaveLength(2);
  await button(page, "Edit existing record").click();
  const correction = page.locator(".update-value-correction");
  await expect(correction.getByLabel("Balance (EUR)")).toHaveValue("8");
  await correction.getByLabel("Balance (EUR)").fill("12");
  mutateRecord(db, "cash", [older.id, "2026-11-20"], { balance: "9" });
  await correction.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The observation changed" })).toBeVisible();
  await expect(correction.getByLabel("Balance (EUR)")).toHaveValue("12");
  await expect(correction.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await button(page, "Review current record").click();
  await expect(correction.getByText("Previous value: 9.00 EUR on 20/11/2026")).toBeVisible();
  await correction.getByRole("button", { name: "Save changes" }).click();
  await expect(correction).toBeHidden();
  await expect(balance("North Broker")).toHaveValue("0.00");
  await expect(balance("Other Bank")).toHaveValue("5");
  await button(page, "Save balances").click();
  await expect(page.getByText("0.00 EUR on 28/11/2026")).toBeVisible();

  await button(page, "Add price · Shared ETF").click();
  await expect(page.getByLabel("Price (EUR per unit) · Shared ETF")).toHaveValue("");
  await page.getByLabel("Price (EUR per unit) · Shared ETF").fill("14");
  await button(page, "Save prices").click();
  await expect(page.getByText("14.00 EUR per unit on 30/11/2026")).toBeVisible();
  await button(page, "Back to Overview").click();
  await expect(total(page)).toHaveText("45.00 EUR");
  await expect(page.getByText("1 missing value", { exact: true })).toBeVisible();
  expect(listRecords(db, "prices")).toMatchObject([{ instrumentId: etf.id, date: "2026-11-30", quote: "14" }]);
  expect(listRecords(db, "cash").some(row => row.accountId === skipped.id)).toBe(false);
  await expect(page.getByRole("textbox", { name: "Valuation date", exact: true })).toHaveValue("30/11/2026");
  await button(page, "Update values").click();
  await expect(button(page, "Add balance · Unavailable Bank")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Skipped this visit" })).toHaveCount(0);
});

workspace("Update values reuses quote review and retains an unavailable quote for manual entry", async ({ page, workspace: { origin, db } }) => {
  const broker = createMetadata(db, "accounts", { name: "Quotes Broker", institution: "Broker", kind: "broker", holdsCash: false });
  const instruments = ["Available ETF", "Unavailable ETF"].map((name, index) => createMetadata(db, "instruments", {
    name, assetType: "etf", quotation: "per-unit", eodhdTicker: `ETF${index}`, eodhdExchange: "MI", eodhdQuotationConfirmed: true,
  }));
  saveBatch(db, { kind: "transactions", rows: instruments.map(({ id: instrumentId }) => ({
    accountId: broker.id, instrumentId, date: "2026-11-02", action: "buy", quantity: "1", quote: "10", fee: "0",
  })) });
  db.exec("DELETE FROM prices");
  db.prepare("INSERT INTO eodhd_results VALUES(?,?,?,?,?)").run(instruments[0].id, "ETF0", "MI", "2026-11-30", "15");
  await page.route("**/api/eodhd/status", route => route.fulfill({ json: { configured: true } }));
  await page.route("**/api/eodhd/fetch", route => {
    expect(route.request().postDataJSON()).toEqual({ date: "2026-11-30", ids: instruments.map(item => item.id) });
    return route.fulfill({ json: [
      { instrumentId: instruments[0].id, status: "reused", quote: "15" },
      { instrumentId: instruments[1].id, status: "failed", message: "No quote available" },
    ] });
  });
  await openApp(page, origin);
  await selectDate(page, "30/11/2026");
  await button(page, "Update values").click();
  await button(page, "Fetch quotes").click();
  await expect(page.getByRole("textbox", { name: "Price date" })).toHaveValue("2026-11-30");
  await button(page, "Select all").click();
  await button(page, "Fetch prices").click();
  await expect(page.getByRole("row", { name: /Unavailable ETF/ })).toContainText("No quote available");
  await expect(page.getByRole("row", { name: /^Available ETF/ })).toContainText("EUR per unit");
  await expect(button(page, "Save selected prices")).toBeDisabled();
  await page.getByRole("checkbox", { name: "Save price", exact: true }).check();
  await button(page, "Save selected prices").click();
  await expect(page.getByRole("heading", { name: "Saved this visit" })).toBeVisible();
  await expect(button(page, "Add price · Unavailable ETF")).toBeVisible();
  expect(listRecords(db, "prices")).toHaveLength(1);
});
