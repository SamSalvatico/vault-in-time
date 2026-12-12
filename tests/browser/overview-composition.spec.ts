import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata, saveBatch } from "@financial-life/data/node/records";
import { listenerHosts } from "../../apps/api/src/access-http.ts";
import { createAuthenticatedApi } from "../helpers/authenticated-api.ts";
import { openApp, reloadApp } from "./helpers.ts";

test("Overview leads with setup choices before showing the values behind a valuation", async ({ page }) => {
  const db = openDatabase(":memory:");
  const allowedHosts: string[] = [];
  const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: resolve("dist/client") });
  try {
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    allowedHosts.push(...listenerHosts(origin));
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, origin);

    await expect(page.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();
    const start = page.getByRole("button", { name: "Start with my data", exact: true });
    const date = page.getByRole("textbox", { name: "Valuation date", exact: true });
    expect((await start.boundingBox())!.y).toBeLessThan((await date.boundingBox())!.y);

    const bank = createMetadata(db, "accounts", { name: "Savings bank", institution: "Bank", kind: "bank" });
    const broker = createMetadata(db, "accounts", { name: "Main broker", institution: "Broker", kind: "broker", holdsCash: false });
    const fund = createMetadata(db, "instruments", { name: "Example ETF", assetType: "etf", quotation: "per-unit" });
    saveBatch(db, { kind: "cash", rows: [{ accountId: bank.id, date: "2024-05-10", balance: "100" }] });
    saveBatch(db, { kind: "transactions", rows: [
      { accountId: broker.id, instrumentId: fund.id, date: "2024-05-11", action: "buy", quantity: "3", quote: "10", fee: "0" },
    ] });
    await reloadApp(page);

    const assets = page.getByRole("region", { name: "Tracked financial assets" });
    await expect(assets.locator("dd")).toHaveText("130.00 EUR");
    const bankRow = assets.getByRole("listitem").filter({ hasText: "Savings bank" });
    await expect(bankRow).toContainText("100.00 EUR");
    await expect(bankRow.locator("time")).toHaveAttribute("datetime", "2024-05-10");
    const holding = assets.getByRole("listitem").filter({ hasText: "Example ETF · Main broker" });
    await expect(holding).toContainText("30.00 EUR");
    await expect(holding.locator("time")).toHaveAttribute("datetime", "2024-05-11");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    await app.close();
    db.close();
  }
});
