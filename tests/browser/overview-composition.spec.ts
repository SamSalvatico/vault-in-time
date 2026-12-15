import { browserUiDirectory } from "./web-build.ts";
import { expect, test as base } from "@playwright/test";
import { openDatabase } from "@financial-life/data/node/db";
import { createMetadata, saveBatch } from "@financial-life/data/node/records";
import { listenerHosts } from "../../apps/api/src/access-http.ts";
import { createAuthenticatedApi } from "../helpers/authenticated-api.ts";
import { openApp, reloadApp } from "./helpers.ts";

const test = base.extend<{ vault: { db: ReturnType<typeof openDatabase>; origin: string } }>({
  vault: async ({}, use) => {
    const db = openDatabase(":memory:");
    const allowedHosts: string[] = [];
    const { app } = await createAuthenticatedApi({ db, allowedHosts, uiDirectory: browserUiDirectory() });
    try {
      const origin = await app.listen({ host: "127.0.0.1", port: 0 });
      allowedHosts.push(...listenerHosts(origin));
      await use({ db, origin });
    } finally {
      await app.close();
      db.close();
    }
  },
});

test("Overview puts valuation and allocation before the underlying records at every width", async ({ page, vault: { db, origin } }) => {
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

  const history = page.getByRole("region", { name: "Assets over time" });
  const allocation = page.getByRole("region", { name: "Allocation by exposure" });
  const cash = page.getByRole("region", { name: "Cash", exact: true });
  const investments = page.getByRole("region", { name: "Investments", exact: true });
  await expect(history).toBeVisible();
  await expect(allocation.getByRole("listitem").filter({ hasText: "Cash" })).toContainText("76.9%");
  await expect(allocation.locator(".overview-allocation-bar")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Tracked financial assets", "Assets over time", "Allocation by exposure", "Cash", "Investments",
  ]);
  const narrow = await Promise.all([history, allocation, cash, investments].map(region => region.boundingBox()));
  expect(narrow[0]!.y + narrow[0]!.height).toBeLessThan(narrow[1]!.y);
  expect(narrow[1]!.y + narrow[1]!.height).toBeLessThan(narrow[2]!.y);
  expect(narrow[2]!.y).toBeLessThan(narrow[3]!.y);
  expect(narrow[1]!.width).toBeGreaterThanOrEqual(narrow[0]!.width);
  expect(narrow[2]!.width).toBeCloseTo(narrow[3]!.width);

  const assets = page.getByRole("region", { name: "Tracked financial assets" });
  await expect(assets.locator("dd")).toHaveText("130.00 EUR");
  const bankRow = cash.getByRole("listitem").filter({ hasText: "Savings bank" });
  await expect(bankRow).toContainText("100.00 EUR");
  await expect(bankRow.locator("time")).toHaveAttribute("datetime", "2024-05-10");
  const holding = investments.getByRole("listitem").filter({ hasText: "Example ETF · Main broker" });
  await expect(holding).toContainText("30.00 EUR");
  await expect(holding.locator("time")).toHaveAttribute("datetime", "2024-05-11");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = await Promise.all([history, allocation, cash].map(region => region.boundingBox()));
  expect(wide[0]!.x + wide[0]!.width).toBeLessThan(wide[1]!.x);
  expect(wide[0]!.y).toBeLessThan(wide[1]!.y + wide[1]!.height);
  expect(wide[1]!.y + wide[1]!.height).toBeLessThan(wide[2]!.y);
});

test("Overview leaves room between expanding a list and opening its records", async ({ page, vault: { db, origin } }) => {
  const fund = createMetadata(db, "instruments", { name: "Example ETF", assetType: "etf", quotation: "per-unit" });
  for (let index = 1; index <= 6; index++) {
    const account = createMetadata(db, "accounts", { name: "Broker " + index, institution: "Broker", kind: "broker" });
    saveBatch(db, { kind: "transactions", rows: [
      { accountId: account.id, instrumentId: fund.id, date: "2024-05-10", action: "buy", quantity: "1", quote: "10", fee: "0" },
    ] });
    saveBatch(db, { kind: "cash", rows: [{ accountId: account.id, date: "2024-05-10", balance: "100" }] });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, origin);

  for (const [name, action] of [["Cash", "Open Cash snapshots"], ["Investments", "Open Transactions"]]) {
    const panel = page.getByRole("region", { name, exact: true });
    const expand = panel.getByRole("button", { name: "Show 1 more" });
    const open = panel.getByRole("button", { name: action, exact: true });
    await expect(expand).toBeVisible();
    const [above, below] = await Promise.all([expand.boundingBox(), open.boundingBox()]);
    expect.soft(below!.y - (above!.y + above!.height)).toBeGreaterThanOrEqual(8);
  }
});

test("Overview shows the first recorded day when it is also the valuation date", async ({ page, vault: { db, origin } }) => {
  const bank = createMetadata(db, "accounts", { name: "Savings bank", institution: "Bank", kind: "bank" });
  saveBatch(db, { kind: "cash", rows: [{ accountId: bank.id, date: "2024-05-10", balance: "100" }] });
  await openApp(page, origin);
  await page.getByRole("textbox", { name: "Valuation date", exact: true }).fill("10/05/2024");
  await page.getByRole("button", { name: "Update valuation", exact: true }).click();

  const history = page.getByRole("region", { name: "Assets over time" });
  await expect(history.locator("time")).toHaveCount(1);
  await expect(history.locator("time")).toHaveAttribute("datetime", "2024-05-10");
  await expect(history.getByRole("group", { name: /^Financial assets over time/ }).locator("circle")).toBeVisible();
});

test("Overview keeps a long history source and its date inside the compact tooltip", async ({ page, vault: { db, origin } }) => {
  const name = "Fictional Cooperative Savings " + "LongAccountReference".repeat(7);
  const bank = createMetadata(db, "accounts", { name, institution: "Example Bank", kind: "bank" });
  saveBatch(db, { kind: "cash", rows: [{ accountId: bank.id, date: "2024-05-10", balance: "100" }] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page, origin);
  await page.getByRole("textbox", { name: "Valuation date", exact: true }).fill("11/05/2024");
  await page.getByRole("button", { name: "Update valuation", exact: true }).click();

  const chart = page.getByRole("group", { name: /^Financial assets over time/ });
  const plot = chart.locator(".recharts-surface");
  await plot.focus();
  await plot.press("ArrowRight");
  const tooltip = chart.getByRole("status");
  const source = tooltip.getByText(`${name} · Cash:`, { exact: false });
  await expect(source).toBeVisible();
  await expect(tooltip.locator("strong time")).toHaveText("11/05/2024");
  await expect(source.locator("time")).toHaveText("10/05/2024");

  const chartBox = (await chart.boundingBox())!;
  await expect.poll(async () => {
    const box = (await tooltip.boundingBox())!;
    return box.x >= chartBox.x - 1 && box.x + box.width <= chartBox.x + chartBox.width + 1 && box.width < chartBox.width;
  }).toBe(true);
  const { scrollWidth, clientWidth } = await source.evaluate(element => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  expect(await source.locator("time").evaluate(element => element.getClientRects().length)).toBe(1);
});

for (const state of [
  { name: "incomplete", balance: "100", missing: true },
  { name: "negative", balance: "-25", missing: false },
  { name: "zero", balance: "0", missing: false },
]) {
  test(`Overview keeps exact amounts when ${state.name} allocation has no percentages`, async ({ page, vault: { db, origin } }) => {
    const bank = createMetadata(db, "accounts", { name: "Savings bank", institution: "Bank", kind: "bank" });
    saveBatch(db, { kind: "cash", rows: [{ accountId: bank.id, date: "2024-05-10", balance: state.balance }] });
    if (state.missing) createMetadata(db, "accounts", { name: "No snapshot", institution: "Bank", kind: "bank" });
    await openApp(page, origin);

    const assets = page.getByRole("region", { name: "Tracked financial assets" });
    await expect(assets.getByText(state.missing ? "Known subtotal" : "Total value", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Update values", exact: true })).toBeVisible();
    const allocation = page.getByRole("region", { name: "Allocation by exposure" });
    await expect(allocation.getByText("Allocation percentages are unavailable.")).toBeVisible();
    await expect(allocation).toContainText(`${state.balance}.00 EUR`);
    await expect(allocation.locator(".overview-allocation-bar")).toHaveCount(0);
    await expect(allocation.getByRole("listitem")).not.toContainText("%");
  });
}
