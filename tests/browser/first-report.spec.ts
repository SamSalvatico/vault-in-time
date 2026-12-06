import { resolve } from "node:path";
import { test, expect } from "@playwright/test";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata, listRecords, saveBatch } from "@financial-life/data/node/records";
import { setSamplePortfolioEnabled } from "@financial-life/data/portable/sample-portfolio-preference";
import { listenerHosts } from "../../apps/api/src/access-http.ts";
import { createAuthenticatedApi } from "../helpers/authenticated-api.ts";
import { openApp, reloadApp } from "./helpers.ts";

test("the default Overview distinguishes setup, before history, zero, and missing cash", async ({ page }, testInfo) => {
  const db = openDatabase(":memory:");
  const allowedHosts: string[] = [];
  const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: resolve("dist/client") });
  try {
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    allowedHosts.push(...listenerHosts(origin));
    createMetadata(db, "accounts", { name: "Broker without cash", institution: "Broker", kind: "broker", holdsCash: false });
    const instrument = createMetadata(db, "instruments", { name: "First ETF", assetType: "etf", quotation: "per-unit" });

    await openApp(page, origin);
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "No portfolio records yet" })).toBeVisible();
    await expect(main.getByRole("button", { name: "Try sample portfolio" })).toBeVisible();
    await expect(main.getByText("0.00 EUR", { exact: true })).toHaveCount(0);
    await expect(main.getByRole("heading", { name: "Assets over time" })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Open Transactions" })).toBeVisible();
    await expect(main.getByRole("button", { name: "Open Cash snapshots" })).toHaveCount(0);

    const account = createMetadata(db, "accounts", { name: "First bank", institution: "Bank", kind: "bank" });
    await reloadApp(page);
    await expect(main.getByRole("button", { name: "Open Cash snapshots" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("overview-empty-desktop.png") });
    await main.getByRole("button", { name: "Open Cash snapshots" }).click();
    await expect(main.getByRole("heading", { name: "Cash snapshots", exact: true })).toBeVisible();

    saveBatch(db, { kind: "cash", rows: [{ accountId: account.id, date: "2024-05-10", balance: "0" }] });
    await reloadApp(page);
    const summary = main.getByRole("region", { name: "Tracked financial assets" });
    await expect(summary.locator("dd")).toHaveText("0.00 EUR");
    await expect(main.getByText("Snapshot 10/05/2024", { exact: true })).toBeVisible();
    await main.getByRole("textbox", { name: "Valuation date", exact: true }).fill("09/05/2024");
    await main.getByRole("button", { name: "Update valuation" }).click();
    await expect(main.getByRole("heading", { name: "No records for this date" })).toBeVisible();
    await expect(main.getByText("0.00 EUR", { exact: true })).toHaveCount(0);
    await main.getByRole("button", { name: "Return to latest valuation" }).click();
    await expect(summary.locator("dd")).toHaveText("0.00 EUR");

    const broker = createMetadata(db, "accounts", { name: "First broker", institution: "Broker", kind: "broker" });
    saveBatch(db, { kind: "transactions", rows: [
      { accountId: broker.id, instrumentId: instrument.id, date: "2024-05-11", action: "buy", quantity: "5", quote: "10", fee: "0" },
    ] });
    await reloadApp(page);
    await expect(main.getByText("Valuation incomplete", { exact: true })).toBeVisible();
    await expect(main.getByText("Known subtotal", { exact: true })).toBeVisible();
    await expect(summary.locator("dd")).toHaveText("50.00 EUR");
    await expect(main.getByText("Missing cash snapshot", { exact: true })).toBeVisible();
    await expect(main.getByText("Price 11/05/2024", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: testInfo.outputPath("overview-incomplete-narrow.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await main.getByRole("button", { name: "Open detailed reports" }).click();
    await expect(main.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
    await openApp(page, new URL("/?view=reports", origin).href);
    await expect(main.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
  } finally {
    await app.close();
    db.close();
  }
});

test("the read-only sample shows its values and leaves a real portfolio intact", async ({ page }, testInfo) => {
  const db = openDatabase(":memory:");
  const allowedHosts: string[] = [];
  const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: resolve("dist/client") });
  try {
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    allowedHosts.push(...listenerHosts(origin));
    const account = createMetadata(db, "accounts", { name: "Fictional personal bank", institution: "Bank", kind: "bank" });
    saveBatch(db, { kind: "cash", rows: [{ accountId: account.id, date: "2024-05-10", balance: "42" }] });
    const records = () => (["accounts", "instruments", "transactions", "prices", "cash"] as const)
      .map(kind => listRecords(db, kind));
    const before = records();

    await openApp(page, origin);
    const main = page.getByRole("main");
    const realPortfolio = main.getByRole("region", { name: "Tracked financial assets" });
    const realTotal = realPortfolio.locator("dd");
    await expect(realTotal).toHaveText("42.00 EUR");
    const openSample = main.getByRole("button", { name: "Try sample portfolio", exact: true });
    await openSample.click();

    await expect(main.getByRole("heading", { name: "Sample portfolio", exact: true })).toBeFocused();
    await expect(main.getByText("Fictional personal bank").filter({ visible: true })).toHaveCount(0);
    await expect(main.getByText("Demo broker", { exact: true })).toBeVisible();
    await expect(main.getByText("Valuation date 02/11/2026", { exact: true })).toBeVisible();
    await expect(main.getByText("780.00 EUR", { exact: true })).toBeVisible();
    await expect(main.getByText("550.00 EUR", { exact: true })).toBeVisible();
    await expect(main.getByText("230.00 EUR", { exact: true })).toBeVisible();
    await expect(main.getByText("Price 02/11/2026", { exact: true })).toBeVisible();
    await expect(main.getByText("Snapshot 01/11/2026", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("sample-desktop.png") });
    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.screenshot({ path: testInfo.outputPath("sample-narrow.png") });

    await main.getByRole("button", { name: "Exit sample", exact: true }).click();
    await expect(openSample).toBeFocused();
    await expect(realTotal).toHaveText("42.00 EUR");
    await expect(realPortfolio.getByText("Fictional personal bank", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await main.getByRole("button", { name: "Disable sample portfolio" }).click();
    await expect(main.getByRole("button", { name: "Enable sample portfolio" })).toBeVisible();
    await reloadApp(page);
    await expect(realTotal).toHaveText("42.00 EUR");
    await expect(openSample).toHaveCount(0);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await main.getByRole("button", { name: "Enable sample portfolio" }).click();
    await expect(main.getByRole("button", { name: "Disable sample portfolio" })).toBeVisible();
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await expect(openSample).toBeVisible();
    setSamplePortfolioEnabled(db, false);
    await page.evaluate(() => window.dispatchEvent(new Event("app-access-resumed")));
    await expect(openSample).toHaveCount(0);
    expect(records()).toEqual(before);
  } finally {
    await app.close();
    db.close();
  }
});

test("Overview previews each asset group and reveals missing values on demand", async ({ page }) => {
  const db = openDatabase(":memory:");
  const allowedHosts: string[] = [];
  const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: resolve("dist/client") });
  try {
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    allowedHosts.push(...listenerHosts(origin));
    const broker = createMetadata(db, "accounts", { name: "Broker", institution: "Broker", kind: "broker", holdsCash: false });
    for (let n = 1; n <= 6; n++) {
      const bank = createMetadata(db, "accounts", { name: `Bank ${n}`, institution: "Bank", kind: "bank" });
      const instrument = createMetadata(db, "instruments", { name: `ETF ${n}`, assetType: "etf", quotation: "per-unit" });
      if (n <= 5) saveBatch(db, { kind: "cash", rows: [{ accountId: bank.id, date: "2024-05-10", balance: "100" }] });
      saveBatch(db, { kind: "transactions", rows: [{ accountId: broker.id, instrumentId: instrument.id, date: "2024-05-11", action: "buy", quantity: "1", quote: "10", fee: "0" }] });
    }
    await openApp(page, origin);
    const assets = page.getByRole("region", { name: "Tracked financial assets" });
    const cash = assets.getByRole("region", { name: "Cash", exact: true });
    const investments = assets.getByRole("region", { name: "Investments", exact: true });
    await expect(assets.locator("dd")).toHaveText("560.00 EUR");
    await expect(cash.getByRole("listitem")).toHaveCount(5);
    await expect(investments.getByRole("listitem")).toHaveCount(5);
    await cash.getByRole("button", { name: "Show 1 more" }).click();
    await expect(cash.getByRole("button", { name: "Add cash snapshot for Bank 6" })).toBeVisible();
    await expect(investments.getByRole("listitem")).toHaveCount(5);
    await investments.getByRole("button", { name: "Show 1 more" }).click();
    await expect(investments.getByText("ETF 6 · Broker")).toBeVisible();
    await cash.getByRole("button", { name: "Show fewer" }).click();
    await expect(cash.getByRole("listitem")).toHaveCount(5);
  } finally {
    await app.close();
    db.close();
  }
});
