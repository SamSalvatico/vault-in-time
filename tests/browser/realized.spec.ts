import { test, expect } from "./fixtures.ts";
import { openApp, seed } from "./helpers.ts";

async function scope(page: import("@playwright/test").Page, accountId: string) {
  await page.getByLabel("Report account").selectOption(accountId);
  await page.getByLabel("From date", { exact: true }).fill("01/01/2026");
  await page.getByLabel("To date", { exact: true }).fill("31/01/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByRole("button", { name: "Update reports" })).toBeEnabled();
}

test("realized report shows verified settlements, fixed totals and responsive states", async ({ page, request }) => {
  const { a, i } = await seed(request, "realized-acceptance");
  for (const data of [
    { date: "2024-01-01", action: "buy", quantity: "100", quote: "10", fee: "10" },
    { date: "2026-01-01", action: "sell", quantity: "40", quote: "12", fee: "5" },
    { date: "2026-01-31", action: "redemption", quantity: "60", quote: "11", fee: "6" },
  ]) expect((await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, ...data } })).ok()).toBeTruthy();
  await request.patch(`/api/accounts/${a.id}`, { data: { trackingEnd: "2026-01-31" } });
  await request.delete(`/api/prices/${i.id}/2024-01-01`);
  await request.delete(`/api/prices/${i.id}/2026-01-01`);
  await request.delete(`/api/prices/${i.id}/2026-01-31`);
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await scope(page, a.id);
  const section = page.locator('details[data-report="realized-profit-loss"]');
  await expect(section.locator(":scope > summary")).toBeVisible();
  await section.locator(":scope > summary").focus();
  await page.keyboard.press("Enter");
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("119.00 EUR");
  await expect(section.getByTestId("realized-profit-loss-percentage")).toHaveText("11.78%");
  await expect(section.getByRole("table", { name: "Realized disposal details" })).toContainText("475.00 EUR");
  await expect(section.getByRole("table", { name: "Realized disposal details" })).toContainText("17.57%");
  await expect(section.getByRole("table")).toHaveCount(1);
  await page.getByText("How reports are calculated", { exact: true }).click();
  await expect(page.getByText(/subtracts weighted-average purchase cost/)).toBeVisible();
  await page.locator('details[data-report="history"] > summary').click();
  await section.scrollIntoViewIfNeeded();
  await section.screenshot({ path: test.info().outputPath("f01-desktop.png") });
  await section.getByRole("searchbox", { name: "Search realized disposal details" }).fill("no match");
  await expect(section).toContainText("No matching records");
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("119.00 EUR");
  await section.screenshot({ path: test.info().outputPath("f01-filtered-empty.png") });
  await section.getByRole("searchbox", { name: "Search realized disposal details" }).fill("");
  await page.getByLabel("Include cash", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByRole("button", { name: "Update reports" })).toBeEnabled();
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("119.00 EUR");
  const controls = section.getByRole("group", { name: "Realized disposal details table controls" });
  await controls.locator("summary").click();
  await controls.getByRole("textbox", { name: "Realized disposal details Realized profit/loss minimum", exact: true }).fill("60");
  await expect(section.getByRole("table", { name: "Realized disposal details" }).getByRole("row")).toHaveCount(2);
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("119.00 EUR");
  await controls.getByRole("button", { name: "Reset filters", exact: true }).click();
  await controls.locator("summary").click();
  const detailsTable = section.getByRole("table", { name: "Realized disposal details" });
  await expect(detailsTable.getByRole("columnheader", { name: "Date", exact: true })).toHaveAttribute("aria-sort", "descending");
  await expect(detailsTable.getByRole("row").nth(1)).toContainText("31/01/2026");
  await detailsTable.getByRole("button", { name: "Realized profit/loss", exact: true }).click();
  await expect(detailsTable.getByRole("row").nth(1)).toContainText("48.00 EUR");
  await detailsTable.getByRole("button", { name: "Realized profit/loss", exact: true }).click();
  await expect(detailsTable.getByRole("row").nth(1)).toContainText("71.00 EUR");
  await controls.getByRole("button", { name: "Restore default order" }).click();
  await expect(detailsTable.getByRole("row").nth(1)).toContainText("31/01/2026");
  await page.getByRole("heading", { name: "Reports", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await section.scrollIntoViewIfNeeded();
  await page.getByRole("heading", { name: "Reports", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("f01-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/reports/realized?*", async route => {
    await new Promise(resolve => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByRole("status", { name: "", exact: true }).filter({ hasText: "Loading recorded history" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("f01-loading.png"), fullPage: true });
  await expect(page.getByRole("button", { name: "Update reports" })).toBeEnabled();
  await page.getByLabel("From date", { exact: true }).fill("31/02/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByRole("alert")).toContainText("previous report");
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("119.00 EUR");
  await page.screenshot({ path: test.info().outputPath("f01-error.png"), fullPage: true });
  await page.getByLabel("From date", { exact: true }).fill("01/02/2026");
  await page.getByLabel("To date", { exact: true }).fill("28/02/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(section).toContainText("No sales or redemptions");
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("0.00 EUR");
  await expect(section.getByTestId("realized-profit-loss-percentage")).toHaveText("Not available");
  await section.screenshot({ path: test.info().outputPath("f01-empty.png") });
});

test("realized report displays zero settlements and negative calculated proceeds", async ({ page, request }) => {
  const { a, i } = await seed(request, "realized-negative");
  for (const data of [
    { date: "2024-01-01", action: "buy", quantity: "2", quote: "100", fee: "0" },
    { date: "2026-01-01", action: "sell", quantity: "1", quote: "120", fee: "5", actualTotal: "0" },
    { date: "2026-01-02", action: "sell", quantity: "1", quote: "0", fee: "5" },
  ]) expect((await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, ...data } })).ok()).toBeTruthy();
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await scope(page, a.id);
  const section = page.locator('details[data-report="realized-profit-loss"]');
  await section.locator(":scope > summary").click();
  await expect(section.getByTestId("realized-profit-loss-total")).toHaveText("-205.00 EUR");
  const rows = section.getByRole("table", { name: "Realized disposal details" }).getByRole("row");
  await expect(rows.filter({ hasText: "01/01/2026" })).toContainText("-100.00%");
  const negativeProceeds = rows.filter({ hasText: "02/01/2026" });
  await expect(negativeProceeds).toContainText("-105.00%");
  await expect(negativeProceeds).toContainText("-5.00 EUR");
  await expect(section).toContainText("Actual settlement");
  await section.screenshot({ path: test.info().outputPath("f01-negative-proceeds.png") });
});
