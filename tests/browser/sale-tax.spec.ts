import { expect, test } from "./fixtures.ts";
import { fillTransaction, openApp, seed } from "./helpers.ts";

test("a saved redemption uses dated fund inputs and proceeds before withholding", async ({ page, request }, info) => {
  const { a, i } = await seed(request, "disposal-tax");
  expect((await request.put("/api/tax-residence", { data: { country: null } })).ok()).toBeTruthy();
  expect((await request.patch(`/api/instruments/${i.id}`, { data: { taxSetting: {
    effectiveDate: "2024-01-01", mode: "default", manualRate: null, bondEligibility: null, qualifyingPublicDebtShare: "0",
  } } })).ok()).toBeTruthy();
  expect((await request.post("/api/transactions", { data: {
    accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "10", fee: "1",
  } })).status()).toBe(201);
  await openApp(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("region", { name: "Tax residence", exact: true });
  await settings.getByLabel("Country of tax residence").selectOption("IT");
  await settings.getByRole("button", { name: "Save tax residence" }).click();
  await expect(settings.getByText("Tax residence saved.")).toBeVisible();
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search saved transactions" }).fill("no matching redemption");
  await fillTransaction(page, a.name, i.isin);
  await page.getByLabel("Action", { exact: true }).selectOption("redemption");
  await page.getByLabel("Date", { exact: true }).fill("02/01/2024");
  await page.getByLabel("Quantity or nominal amount").fill("1");
  await page.getByLabel("Quote", { exact: true }).fill("15");
  await page.getByLabel("Fee", { exact: true }).fill("1");
  await page.getByLabel("Total received", { exact: true }).fill("12");
  await page.getByLabel("Proceeds before withholding", { exact: true }).fill("15");
  const path = "**/api/transactions/*/sale-tax-estimate";
  await page.route(path, route => route.fulfill({ status: 503, json: { code: "server", errors: [{ message: "Estimate read unavailable" }] } }));
  await page.getByRole("button", { name: "Save and add another", exact: true }).click();
  const estimate = page.getByRole("region", { name: "Estimated disposal tax", exact: true });
  await expect(page.getByText("Saved. This record is hidden by the table filters.")).toBeVisible();
  await expect(estimate.getByText("Could not load estimated disposal tax.")).toBeVisible();
  await page.unroute(path);
  await estimate.getByRole("button", { name: "Retry estimate" }).click();
  await expect(estimate).toContainText("1.30 EUR");
  await expect(estimate).toContainText("Actual settlement");
  await expect(estimate).toContainText("12.00 EUR");
  await expect(estimate).toContainText("15.00 EUR");
  await estimate.screenshot({ path: info.outputPath("saved-disposal-tax-estimate.png") });
  const records = (await (await request.get(`/api/transactions?instrumentId=${i.id}`)).json()) as { action: string }[];
  expect(records.filter(row => row.action === "redemption")).toHaveLength(1);
});

test("the guide keeps the instrument draft and a dated manual rate can be corrected", async ({ page, request }, info) => {
  await openApp(page);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  const create = page.getByRole("button", { name: "Add instrument", exact: true });
  if (await create.isVisible()) await create.click();
  await page.getByLabel("Instrument name", { exact: true }).fill("Guide example note");
  await page.getByRole("combobox", { name: "Asset type", exact: true }).selectOption("etn");
  await page.getByRole("combobox", { name: "Exposure", exact: true }).selectOption("commodities");
  await page.getByRole("combobox", { name: "Disposal tax treatment", exact: true }).selectOption("manual");
  await page.getByLabel("Effective date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("Manual tax rate (%)", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Instrument guide", exact: true }).click();
  const guide = page.getByRole("article", { name: "Instrument guide", exact: true });
  await expect(guide.getByRole("heading", { level: 2 })).toHaveCount(8);
  await expect(guide.getByRole("link", { name: "VanEck product page" })).toBeVisible();
  await guide.screenshot({ path: info.outputPath("instrument-guide.png") });
  await page.getByRole("button", { name: "Back to instrument form" }).click();
  await expect(page.getByRole("heading", { name: "Instruments", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Instrument guide", exact: true })).toBeFocused();
  await expect(page.getByLabel("Instrument name", { exact: true })).toHaveValue("Guide example note");
  await expect(page.getByRole("combobox", { name: "Asset type", exact: true })).toHaveValue("etn");
  await expect(page.getByRole("combobox", { name: "Exposure", exact: true })).toHaveValue("commodities");
  await expect(page.getByLabel("Manual tax rate (%)", { exact: true })).toHaveValue("0");
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(page.getByText("Saved instrument", { exact: true })).toBeVisible();
  await page.getByRole("row").filter({ hasText: "Guide example note" }).getByRole("button", { name: "Edit instrument", exact: true }).click();
  await page.getByRole("combobox", { name: "Disposal tax treatment", exact: true }).selectOption("default");
  await page.getByLabel("Effective date", { exact: true }).fill("01/01/2025");
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(page.getByText("Saved instrument", { exact: true })).toBeVisible();
  const rows = await (await request.get("/api/instruments")).json();
  expect(rows.find((row: { name: string }) => row.name === "Guide example note").taxHistory).toMatchObject([
    { mode: "manual", effectiveDate: "2024-01-01", manualRate: "0" },
    { mode: "default", effectiveDate: "2025-01-01", manualRate: null },
  ]);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Instrument guide", exact: true }).click();
  await expect(guide).toBeVisible();
});

test("shared tax rules are accessible from Settings and the instrument draft", async ({ page }, info) => {
  await openApp(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const rulesLink = page.getByRole("button", { name: "Shared tax rules", exact: true });
  await expect(rulesLink).toBeVisible();
  await rulesLink.click();
  const rules = page.getByRole("article", { name: "Shared tax rules" });
  await expect(rules.getByRole("heading", { name: "Shared tax rules" })).toBeFocused();
  await expect(rules).toContainText("01/07/2014");
  await expect(rules).toContainText("12.5%");
  await expect(rules).toContainText("48.08%");
  await expect(rules).toContainText("Certificates, ETCs, and ETNs");
  await page.screenshot({ path: info.outputPath("shared-tax-rules.png") });
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rules).toBeVisible();
  await page.screenshot({ path: info.outputPath("shared-tax-rules-narrow.png"), fullPage: true });
  await page.setViewportSize(desktopViewport);
  await rules.getByRole("button", { name: "Back to Settings" }).click();
  await expect(rulesLink).toBeFocused();

  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  const create = page.getByRole("button", { name: "Add instrument", exact: true });
  if (await create.isVisible()) await create.click();
  const name = page.getByLabel("Instrument name", { exact: true });
  await name.fill("Unfinished tax rules instrument");
  await rulesLink.click();
  await rules.getByRole("button", { name: "Back to instrument form" }).click();
  await expect(page.getByRole("heading", { name: "Instruments", exact: true, level: 1 })).toBeVisible();
  await expect(rulesLink).toBeFocused();
  await expect(name).toHaveValue("Unfinished tax rules instrument");
});

test("a saved disposal shows the missing input when sync prevents editing", async ({ page, request }) => {
  const { a, i } = await seed(request, "unavailable-disposal-tax");
  expect((await request.put("/api/tax-residence", { data: { country: null } })).ok()).toBeTruthy();
  const trade = { accountId: a.id, instrumentId: i.id, date: "2024-01-01", quantity: "1", quote: "10", fee: "0" };
  for (const action of ["buy", "sell"]) expect((await request.post("/api/transactions", { data: { ...trade, action } })).status()).toBe(201);
  await page.route("**/api/sync/status", async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), blocked: true } });
  });
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await expect(page.getByText(/Sync needs a decision/)).toBeVisible();
  const sale = page.getByRole("row").filter({ hasText: i.name }).filter({ hasText: "Sell" });
  await expect(sale.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  await sale.getByRole("button", { name: "View estimate", exact: true }).click();
  await expect(page.getByText("Declare the dataset tax residence in Settings.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Open tax residence" }).click();
  await expect(page.getByRole("heading", { name: "Tax residence" })).toBeFocused();
});
