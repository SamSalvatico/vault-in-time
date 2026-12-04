import { resolve } from "node:path";
import { test, expect } from "@playwright/test";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata, saveBatch } from "@financial-life/data/node/records";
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
