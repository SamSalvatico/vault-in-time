import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata, listRecords, saveBatch } from "@financial-life/data/node/records";
import { listenerHosts } from "../../apps/api/src/access-http.ts";
import { createAuthenticatedApi } from "../helpers/authenticated-api.ts";
import { openDestination, openApp, reloadApp } from "./helpers.ts";

const workspace = test.extend<{ workspace: { origin: string; db: ReturnType<typeof openDatabase> } }>({
  workspace: async ({}, use) => {
    const db = openDatabase(":memory:");
    const allowedHosts: string[] = [];
    const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: resolve("dist/client") });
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
      await expect(button(page, "Add cash snapshot for First broker")).toHaveCount(0);
      return;
    }
    await expect(page.getByText("Known subtotal", { exact: true })).toBeVisible();
    await button(page, "Add cash snapshot for First broker").click();
    await expect(page.getByRole("combobox", { name: "Account", exact: true })).toHaveValue(broker.name);
    await expect(page.getByLabel("Date", { exact: true })).toHaveValue("12/05/2024");
    await page.getByLabel("Balance", { exact: true }).fill("20");
    await button(page, "Save cash snapshot").click();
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
  await button(page, "Add price for Unpriced ETF in Price broker").click();
  await expect(page.getByRole("combobox", { name: "Instrument", exact: true })).toHaveValue(instrument.name);
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("12/05/2024");
  await page.getByLabel("Quote", { exact: true }).fill("12");
  await button(page, "Save price").click();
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
