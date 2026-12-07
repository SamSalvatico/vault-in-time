import { test, expect } from "./fixtures.ts";
import { openApp, reloadApp, seed } from "./helpers.ts";

test("Reports opens a sold-out instrument in the applied account and period", async ({ page, request }) => {
  await page.clock.setFixedTime(new Date("2026-08-31T12:00:00Z"));
  const { a, i } = await seed(request, "instrument-details");
  const other = (await seed(request, "instrument-details-other")).a;
  expect((await request.put("/api/tax-residence", { data: { country: "IT" } })).ok()).toBeTruthy();
  expect((await request.patch(`/api/instruments/${i.id}`, { data: { taxSetting: {
    effectiveDate: "2025-01-01", mode: "manual", manualRate: "26", bondEligibility: null, qualifyingPublicDebtShare: null,
  } } })).ok()).toBeTruthy();
  for (const trade of [
    { accountId: a.id, date: "2025-01-10", action: "buy", quantity: "50", quote: "100" },
    { accountId: a.id, date: "2026-06-01", action: "sell", quantity: "50", quote: "110", actualTotal: "5420", grossDisposalProceeds: "5500" },
    { accountId: other.id, date: "2025-01-01", action: "buy", quantity: "5", quote: "100" },
  ]) expect((await request.post("/api/transactions", { data: { instrumentId: i.id, fee: "0", ...trade } })).ok()).toBeTruthy();

  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("Report asset type").selectOption("etf");
  await page.getByLabel("Include cash").uncheck();
  const shortcut = page.getByRole("button", { name: "Last 6 months", exact: true });
  await expect(shortcut).toBeVisible({ timeout: 2000 });
  await shortcut.click();
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("28/02/2026");

  const investmentReturn = page.locator('details[data-report="investment-return"]');
  await investmentReturn.locator(":scope > summary").click();
  await expect(investmentReturn.locator(".positive-proceeds")).toHaveText("5,420.00 EUR");
  await investmentReturn.getByRole("link", { name: i.name, exact: true }).click();
  await expect(page.getByRole("heading", { name: i.name, exact: true })).toBeVisible();
  const sale = page.getByRole("table", { name: "Instrument sales and redemptions" }).getByRole("row").filter({ hasText: a.name });
  await expect(sale).toContainText("500.00 EUR");
  await expect(sale).toContainText("10.00%");
  await expect(sale).toContainText("420.00 EUR");
  await expect(sale).toContainText("8.40%");
  await expect(sale.getByRole("cell").last()).toContainText("370.00 EUR");
  await expect(sale.getByRole("cell").last()).toContainText("7.40%");
  await expect(sale.getByRole("cell").last()).toContainText("130.00 EUR");
  const afterTax = page.getByRole("columnheader", { name: "Disposal tax estimate" });
  await expect(afterTax).toBeInViewport({ ratio: 1 });
  await sale.getByText("Trade details", { exact: true }).click();
  await expect(sale.getByText("Actual settlement", { exact: true })).toBeVisible();
  await expect(sale.getByText("5,500.00 EUR", { exact: true })).toBeVisible();
  await sale.getByText("Trade details", { exact: true }).click();
  await page.screenshot({ path: test.info().outputPath("instrument-wide.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await afterTax.scrollIntoViewIfNeeded();
  await expect(afterTax).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath("instrument-narrow.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.getByRole("button", { name: "All history", exact: true }).click();
  const purchases = page.getByRole("table", { name: "Instrument purchases" });
  await expect(purchases).toContainText("10/01/2025");
  await expect(purchases).not.toContainText(other.name);
  await page.getByRole("button", { name: "Last 6 months", exact: true }).click();
  await expect(purchases).toHaveCount(0);
  await reloadApp(page);
  await expect(page.getByRole("heading", { name: i.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to Reports", exact: true }).click();
  await expect(investmentReturn).toHaveAttribute("open", "");
  await expect(page.getByLabel("Report account")).toHaveValue(a.id);
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("28/02/2026");
  await expect(page.getByLabel("Report asset type")).toHaveValue("etf");
  await expect(page.getByLabel("Include cash")).not.toBeChecked();
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.goForward();
  await expect(page.getByRole("heading", { name: i.name, exact: true })).toBeVisible();
});

test("report sections share applied filters and retain disclosure state", async ({ page, request }) => {
  await page.clock.setFixedTime(new Date("2026-11-27T12:00:00Z"));
  const { a, i } = await seed(request, "report-sections");
  expect((await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2026-01-01", action: "buy", quantity: "2", quote: "10", fee: "0" } })).ok()).toBeTruthy();
  expect((await request.patch(`/api/prices/${i.id}/2026-01-01`, { data: { quote: "15" } })).ok()).toBeTruthy();
  expect((await request.post("/api/cash", { data: { accountId: a.id, date: "2026-01-01", balance: "-5" } })).ok()).toBeTruthy();
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("27/11/2025");
  await expect(page.getByLabel("To date", { exact: true })).toHaveValue("27/11/2026");
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByRole("button", { name: "Update reports" }).click();
  const history = page.locator('details[data-report="history"]');
  const allocation = page.locator('details[data-report="allocation"]');
  const pnl = page.locator('details[data-report="profit-loss"]');
  const holdings = page.locator('details[data-report="holdings"]');
  await expect(history).toHaveAttribute("open", "");
  for (const section of [allocation, pnl, holdings]) await expect(section).not.toHaveAttribute("open");
  await allocation.locator(":scope > summary").click();
  await pnl.locator(":scope > summary").focus();
  await page.keyboard.press("Enter");
  await expect(pnl).toHaveAttribute("open", "");
  await expect(allocation.getByLabel("Allocation grouping")).toHaveCount(0);
  await expect(allocation.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Allocation values" })).toContainText("-5.00 EUR");
  await expect(allocation).toContainText("Allocation percentages are unavailable");
  await expect(page.getByRole("table", { name: "Instrument unrealized profit/loss" })).toContainText("10.00 EUR");
  await page.getByRole("button", { name: "This year", exact: true }).click();
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("01/01/2026");
  await expect(allocation).toHaveAttribute("open", "");
  await expect(pnl).toHaveAttribute("open", "");
  await expect(holdings).not.toHaveAttribute("open");
  await history.locator(":scope > summary").click();
  await allocation.locator(":scope > summary").click();
  await pnl.locator(":scope > summary").click();
  await expect(page.getByTestId("report-ending-value")).toHaveText("25.00 EUR");
  await expect(page.getByTestId("valuation-status")).toHaveCount(0);
  await page.getByRole("button", { name: "This month", exact: true }).click();
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("01/11/2026");
  await expect(history).not.toHaveAttribute("open");
  await page.getByRole("button", { name: "Last 12 months", exact: true }).click();
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("27/11/2025");
  for (const section of [history, allocation, pnl, holdings]) await section.locator(":scope > summary").click();
  const recordedQuote = page.getByRole("table", { name: "Dated holdings" }).getByRole("row").filter({ hasText: i.name }).getByRole("cell").nth(6);
  await expect(recordedQuote).toContainText("15.00");
  await expect(recordedQuote).toContainText("EUR per unit");
  await page.getByRole("heading", { name: "Reports", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("reports-desktop.png"), fullPage: true });
  const chart = history.getByRole("img", { name: /^Financial assets over time/ });
  const finalDate = chart.locator(".recharts-xAxis-tick-labels text").last();
  for (const width of [851, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(finalDate).toHaveText("27/11/2026");
    await expect.poll(async () => {
      const bounds = (await chart.boundingBox())!;
      const label = (await finalDate.boundingBox())!;
      return bounds.x + bounds.width - label.x - label.width;
    }, { message: `Right gap after the final history date at ${width}px` }).toBeGreaterThanOrEqual(12);
  }
  await page.screenshot({ path: test.info().outputPath("reports-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("dragging Asset history applies the shared dates in either direction", async ({ page, request }) => {
  const { a, i } = await seed(request, "chart-period");
  expect((await request.post("/api/transactions", { data: {
    accountId: a.id, instrumentId: i.id, date: "2026-06-01", action: "buy", quantity: "2", quote: "10", fee: "0",
  } })).ok()).toBeTruthy();
  for (const [date, quote] of [["2026-06-02", "12"], ["2026-06-04", "14"], ["2026-06-05", "16"]]) {
    expect((await request.post("/api/prices", { data: { instrumentId: i.id, date, quote } })).ok()).toBeTruthy();
  }

  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  const from = page.getByLabel("From date", { exact: true });
  const to = page.getByLabel("To date", { exact: true });
  const fullPeriod = page.getByText(/^01\/06\/2026 – 05\/06\/2026 ·/);
  await from.fill("01/06/2026");
  await to.fill("05/06/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(fullPeriod).toBeVisible();
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("Report asset type").selectOption("etf");
  await page.getByLabel("Include cash").uncheck();

  const history = page.locator('details[data-report="history"]');
  const plot = history.locator(".recharts-cartesian-grid");
  const highlight = history.locator(".recharts-reference-area-rect");
  const endingValue = page.getByTestId("report-ending-value");
  const restore = history.getByRole("button", { name: "Restore previous period" });
  const wealthPath = "**/api/reports/wealth?*";
  let wealthRequests = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/reports/wealth") wealthRequests++;
  });

  for (const direction of [[0.25, 0.75], [0.75, 0.25]]) {
    const beforeDrag = wealthRequests;
    await plot.scrollIntoViewIfNeeded();
    const bounds = (await plot.boundingBox())!;
    const [start, end] = direction.map(fraction => bounds.x + fraction * bounds.width);
    const y = bounds.y + bounds.height / 2;
    await page.mouse.click(start, y);
    await expect(fullPeriod).toBeVisible();
    await expect(restore).toBeHidden();
    await page.mouse.move(start, y);
    await page.mouse.down();
    await page.mouse.move(end, y, { steps: 4 });
    await expect(highlight).toBeVisible();
    await expect(fullPeriod).toBeVisible();
    expect(wealthRequests).toBe(beforeDrag);
    await page.mouse.up();

    await expect(from).toHaveValue("02/06/2026");
    await expect(to).toHaveValue("04/06/2026");
    await expect(page.getByText(`02/06/2026 – 04/06/2026 · ${a.name} · ETF · Cash excluded`, { exact: true })).toBeVisible();
    await expect(endingValue).toHaveText("28.00 EUR");
    await expect(highlight).toBeHidden();
    expect(wealthRequests).toBe(beforeDrag + 1);

    if (start < end) {
      const refreshed = page.waitForResponse(wealthPath);
      await page.evaluate(() => window.dispatchEvent(new Event("app-access-resumed")));
      await refreshed;
      await expect(restore).toBeEnabled();

      await page.getByLabel("Report account").selectOption("");
      await page.route(wealthPath, route => route.fulfill({ status: 503 }), { times: 1 });
      await restore.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("alert")).toContainText("Showing the previous report");
      await expect(endingValue).toHaveText("28.00 EUR");
      await expect(history.locator(":scope > summary")).toBeFocused();
      await expect(restore).toBeEnabled();

      await restore.click();
      await expect(fullPeriod).toHaveText(`01/06/2026 – 05/06/2026 · ${a.name} · ETF · Cash excluded`);
      await expect(endingValue).toHaveText("32.00 EUR");
      await expect(from).toHaveValue("01/06/2026");
      await expect(to).toHaveValue("05/06/2026");
      await expect(restore).toBeHidden();
      await page.getByLabel("Report account").selectOption(a.id);
    }
  }

  await expect(restore).toBeVisible();
  await page.getByRole("button", { name: "Last 6 months", exact: true }).click();
  await expect(restore).toBeHidden();
});

test("missing cash leaves investment profit/loss available and warnings visible when closed", async ({ page, request }) => {
  const { a, i } = await seed(request, "report-partial");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "2", quote: "10", fee: "0" } });
  await request.patch(`/api/prices/${i.id}/2024-01-01`, { data: { quote: "12" } });
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("03/01/2024");
  await page.getByRole("button", { name: "Update reports" }).click();
  await page.locator('details[data-report="history"] > summary').click();
  await expect(page.getByText("Incomplete valuation.", { exact: false })).toBeVisible();
  await page.getByText("Missing observations", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Start date · 01/01/2024" })).toBeVisible();
  await page.locator('details[data-report="profit-loss"] > summary').click();
  await expect(page.getByRole("table", { name: "Instrument unrealized profit/loss" })).toContainText("4.00 EUR");
  await expect(page.getByTestId("valuation-status")).toContainText("Incomplete");
  await page.locator('details[data-report="allocation"] > summary').click();
  await expect(page.getByRole("table", { name: "Allocation values" }).getByRole("row").filter({ hasText: "Cash" })).toContainText("Unavailable");
  await expect(page.getByRole("table", { name: "Allocation values" }).getByRole("row").filter({ hasText: "Unspecified" })).toContainText("24.00 EUR");
});

test("period comparison identifies missing observations at each date until resolved", async ({ page, request }) => {
  const { a, i } = await seed(request, "comparison-missing");
  expect((await request.post("/api/transactions", {
    data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "2", quote: "10", fee: "0" },
  })).ok()).toBeTruthy();
  expect((await request.delete(`/api/prices/${i.id}/2024-01-01`)).ok()).toBeTruthy();

  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("03/01/2024");
  await page.getByRole("button", { name: "Update reports" }).click();

  await expect(page.getByText("Starting value", { exact: true }).locator("..").locator("dd")).toHaveText("Unavailable");
  await page.getByText("Missing observations", { exact: true }).click();
  const start = page.getByRole("region", { name: "Start date · 01/01/2024" });
  const end = page.getByRole("region", { name: "End date · 03/01/2024" });
  for (const endpoint of [start, end]) {
    await expect(endpoint).toContainText(`Missing price: ${i.name} in ${a.name}`);
    await expect(endpoint).toContainText(`Missing cash snapshot: ${a.name}`);
  }
  await start.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("comparison-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await start.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("comparison-mobile.png") });

  expect((await request.post("/api/prices", {
    data: { instrumentId: i.id, date: "2024-01-02", quote: "11" },
  })).ok()).toBeTruthy();
  expect((await request.post("/api/cash", {
    data: { accountId: a.id, date: "2024-01-02", balance: "100" },
  })).ok()).toBeTruthy();
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(end).toHaveCount(0);
  await expect(start).toContainText(`Missing price: ${i.name} in ${a.name}`);
  await expect(start).toContainText(`Missing cash snapshot: ${a.name}`);

  await page.getByLabel("From date", { exact: true }).fill("03/01/2024");
  await expect(start).toBeVisible();
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByText(/03\/01\/2024 – 03\/01\/2024 ·/)).toBeVisible();
  await expect(start).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^(Start|End) date ·/ })).toHaveCount(0);
  await expect(page.getByText(/Wealth change is unavailable/)).toHaveCount(0);
  await expect(page.getByTestId("report-wealth-change")).toContainText("0.00%");
});

test("period comparison distinguishes a missing end price from a zero starting value", async ({ page, request }) => {
  const { a, i } = await seed(request, "comparison-end-missing");
  expect((await request.post("/api/transactions", {
    data: { accountId: a.id, instrumentId: i.id, date: "2024-01-02", action: "buy", quantity: "2", quote: "10", fee: "0" },
  })).ok()).toBeTruthy();
  expect((await request.delete(`/api/prices/${i.id}/2024-01-02`)).ok()).toBeTruthy();
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("Include cash").uncheck();
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("03/01/2024");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByRole("region", { name: /Start date ·/ })).toHaveCount(0);
  await expect(page.getByText("Starting value", { exact: true }).locator("..").locator("dd")).toHaveText("0.00 EUR");
  await page.getByText("Missing observations", { exact: true }).click();
  const end = page.getByRole("region", { name: "End date · 03/01/2024" });
  await expect(end).toContainText(`Missing price: ${i.name} in ${a.name}`);
  await expect(end).not.toContainText("Missing cash snapshot");
  expect((await request.post("/api/prices", {
    data: { instrumentId: i.id, date: "2024-01-02", quote: "10" },
  })).ok()).toBeTruthy();
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(end).toHaveCount(0);
  await expect(page.getByText("Starting value is zero. Percentage change is unavailable.")).toBeVisible();
  await expect(page.getByText(/Wealth change is unavailable/)).toHaveCount(0);
});

test("transaction inputs retain exact precision while holdings displays round", async ({ page, request }) => {
  const { a, i } = await seed(request, "ui-rounding");
  const quote = "108.8315789473684210526315789473684210526", quantity = "3.12345";
  const saved = await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity, quote, fee: "0", transactionRef: "rounding-precision" } });
  expect(saved.ok()).toBeTruthy();
  const transaction = await saved.json();
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("button", { name: "More columns", exact: true }).click();
  const row = page.getByRole("table", { name: "Saved transactions" }).getByRole("row").filter({ hasText: "rounding-precision" });
  await expect(row.locator('[data-label="Quantity / nominal"]')).toHaveText(quantity);
  await expect(row.locator('[data-label="Quote"]').getByText(quote, { exact: true })).toBeVisible();
  await expect(row.locator('[data-label="Fee"]')).toHaveText("0.00");
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Quote", { exact: true })).toHaveValue(quote);
  await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue(quantity);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved transaction");
  const stored = await (await request.get("/api/transactions?accountId=" + a.id)).json();
  expect(stored.find((t: any) => t.id === transaction.id)).toMatchObject({ quote, quantity, fee: "0" });
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("Include cash").uncheck();
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("02/01/2024");
  await page.getByRole("button", { name: "Update reports" }).click();
  const holding = page.getByRole("table", { name: "Dated holdings" }).getByRole("row").filter({ hasText: i.name });
  await expect(holding.getByRole("cell").nth(1)).toHaveText("3.12");
  await expect(holding.getByRole("cell").nth(2)).toHaveText("108.83");
  const report = await (await request.get(`/api/reports/holdings?date=2024-01-02&includeCash=false&accountIds=${a.id}`)).json();
  expect(report.holdings[0].averageCost.length).toBeGreaterThan(10);
});
test("reports show exact P&L, missing observations, and updated historical values", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "reports");
  for (const data of [
    { date: "2024-01-01", action: "buy", quantity: "10", quote: "5", fee: "7" },
    { date: "2024-02-01", action: "buy", quantity: "10", quote: "7", fee: "3" },
    { date: "2024-03-01", action: "sell", quantity: "5", quote: "8", fee: "0" },
  ])
    await request.post("/api/transactions", {
      data: { ...data, accountId: a.id, instrumentId: i.id, actualTotal: null },
    });
  await request.post("/api/prices", {
    data: { instrumentId: i.id, date: "2024-03-01", quote: "8" },
  });
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await page.getByLabel("From date", { exact: true }).fill("01/03/2024");
  await page.getByLabel("To date", { exact: true }).fill("02/03/2024");
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(
    page.getByRole("table", { name: "Dated holdings" }),
  ).toContainText("22.50");
  await expect(
    page.getByRole("table", { name: "Dated holdings" }),
  ).toContainText("120.00");
  await expect(page.getByTestId("valuation-status")).toContainText(
    "Incomplete",
  );
  await expect(
    page.getByRole("table", { name: "Wealth observations" }),
  ).toContainText("Incomplete");
  await request.post("/api/cash", {
    data: { accountId: a.id, date: "2024-03-01", balance: "0" },
  });
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByTestId("valuation-status")).toHaveCount(0);
  await request.patch(`/api/prices/${i.id}/2024-03-01`, {
    data: { quote: "9" },
  });
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(
    page.getByRole("table", { name: "Dated holdings" }),
  ).toContainText("135.00");
  await page.getByText("How reports are calculated", { exact: true }).click();
  await expect(page.getByText(/Wealth change includes new savings/)).toBeVisible();
});

test("cash details and totals change together only when report filters are applied", async ({
  page,
  request,
}) => {
  const { a } = await seed(request, "applied-cash-filter");
  await request.post("/api/cash", {
    data: { accountId: a.id, date: "2024-01-01", balance: "100" },
  });
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("02/01/2024");
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByTestId("report-ending-value")).toHaveText("100.00 EUR");
  await expect(
    page.getByRole("table", { name: "Cash valuations" }),
  ).toContainText("100.00 EUR");
  await page.getByLabel("Include cash").uncheck();
  await expect(
    page.getByRole("table", { name: "Cash valuations" }),
  ).toContainText("100.00 EUR");
  await expect(page.getByTestId("report-ending-value")).toHaveText("100.00 EUR");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByTestId("report-ending-value")).toHaveText("0.00 EUR");
  await expect(
    page.getByRole("table", { name: "Cash valuations" }),
  ).toHaveCount(0);
  await page.getByLabel("Include cash").check();
  await expect(
    page.getByRole("table", { name: "Cash valuations" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("report-ending-value")).toHaveText("0.00 EUR");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(
    page.getByRole("table", { name: "Cash valuations" }),
  ).toContainText("100.00 EUR");
  await expect(page.getByTestId("report-ending-value")).toHaveText("100.00 EUR");
});


test("report dates use the range end and all history reveals cash changes", async ({ page, request }) => {
  await page.clock.setFixedTime(new Date("2026-11-27T12:00:00Z"));
  const { a } = await seed(request, "cash-history-range");
  for (const [date, balance] of [["2026-05-28", "10"], ["2026-08-04", "20"], ["2026-10-22", "15"]]) {
    expect((await request.post("/api/cash", { data: { accountId: a.id, date, balance } })).ok()).toBeTruthy();
  }
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await expect(page.getByLabel("Holdings date")).toHaveCount(0);
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByLabel("From date", { exact: true }).fill("01/11/2026");
  await page.getByLabel("To date", { exact: true }).fill("27/11/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByText(/01\/11\/2026 – 27\/11\/2026 ·/)).toBeVisible();
  await expect(page.getByTestId("report-ending-value")).toHaveText("15.00 EUR");
  await page.getByRole("button", { name: "All recorded history", exact: true }).click();
  await expect(page.getByLabel("From date", { exact: true })).toHaveValue("28/05/2026");
  await expect(page.getByLabel("To date", { exact: true })).toHaveValue("27/11/2026");
  await expect(page.getByText("Starting value", { exact: true }).locator("..").locator("dd")).toHaveText("10.00 EUR");
  await page.getByRole("heading", { name: "Reports", exact: true }).scrollIntoViewIfNeeded();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("heading", { name: "Reports", exact: true }).scrollIntoViewIfNeeded();
  await page.setViewportSize({ width: 1440, height: 1000 });
  const observations = page.getByRole("table", { name: "Wealth observations" });
  for (const [date, amount] of [["28/05/2026", "10.00 EUR"], ["04/08/2026", "20.00 EUR"], ["22/10/2026", "15.00 EUR"]]) {
    await expect(observations.getByRole("row").filter({ has: page.getByRole("cell", { name: date, exact: true }) })).toContainText(amount);
  }
  await page.getByText("How reports are calculated", { exact: true }).click();
  await expect(page.getByText(/cash snapshots, with selected later cash adjustments/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("To date", { exact: true }).fill("04/08/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByText(/28\/05\/2026 – 04\/08\/2026 ·/)).toBeVisible();
  await expect(page.getByTestId("report-ending-value")).toHaveText("20.00 EUR");
  await page.getByLabel("Include cash").uncheck();
  await page.getByRole("button", { name: "All recorded history", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("No recorded history matches these filters");
});

test("a broker can opt out of cash while remaining in all-account reports", async ({ page, request }) => {
  const { a, i } = await seed(request, "no-cash-broker");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2026-01-01", action: "buy", quantity: "2", quote: "3", fee: "0" } });
  expect((await request.patch(`/api/prices/${i.id}/2026-01-01`, { data: { quote: "4" } })).ok()).toBeTruthy();
  await openApp(page);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await page.getByRole("row").filter({ has: page.getByRole("cell").filter({ hasText: a.id }) }).getByRole("button", { name: "Edit account", exact: true }).click();
  await expect(page.getByLabel("This account holds cash")).toBeChecked();
  await page.getByLabel("This account holds cash").uncheck();
  await page.getByRole("button", { name: "Save account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved account");
  await reloadApp(page);
  // Give other seeded accounts explicit zero cash; the broker under test has no snapshot.
  const accounts = await (await request.get("/api/accounts")).json();
  for (const other of accounts.filter((other: any) => other.id !== a.id)) {
    await request.post("/api/cash", { data: { accountId: other.id, date: "2026-11-01", balance: "0" } });
  }
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await page.getByLabel("From date", { exact: true }).fill("01/11/2026");
  await page.getByLabel("To date", { exact: true }).fill("27/11/2026");
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByText("Missing cash snapshot: " + a.name, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Dated holdings" })).toContainText(i.name);
  await expect(page.getByRole("table", { name: "Cash valuations" })).not.toContainText(a.name);
  await page.getByLabel("Report account").selectOption(a.id);
  await page.getByRole("button", { name: "Update reports" }).click();
  await expect(page.getByTestId("valuation-status")).toHaveCount(0);
  await expect(page.getByTestId("report-ending-value")).toHaveText("8.00 EUR");
});
