import { test, expect } from "./fixtures.ts";
import { openApp, reloadApp, seed } from "./helpers.ts";

test("choice searches remain recoverable after report scope shrinks and reset clears them", async ({ page, request }) => {
  const first = await seed(request, "choice-search-first"), second = await seed(request, "choice-search-second");
  for (let index = 0; index < 9; index++) {
    const i = index === 0 ? first.i : await (await request.post("/api/instruments", { data: { name: "Choice scope instrument " + index, assetType: "etf", quotation: "per-unit" } })).json();
    await request.post("/api/transactions", { data: { accountId: index === 8 ? second.a.id : first.a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "10", fee: "0" } });
  }
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  const controls = page.getByRole("group", { name: "Dated holdings table controls", exact: true });
  await controls.getByRole("searchbox", { name: "Search dated holdings", exact: true }).fill("Choice");
  await controls.getByText("Filters", { exact: true }).click();
  const find = controls.getByRole("searchbox", { name: "Find Dated holdings Instrument choices", exact: true });
  await find.fill("instrument 8");
  await controls.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(find).toHaveValue("");
  await find.fill("instrument 8");
  await page.getByRole("combobox", { name: "Report account", exact: true }).selectOption(first.a.id);
  await page.getByRole("button", { name: "Update reports", exact: true }).click();
  await expect(find).toBeVisible();
  await find.fill("");
  await expect(controls.getByLabel("Dated holdings Instrument: " + first.i.name, { exact: true })).toBeVisible();
});

test("three thousand prices remain queryable with keyboard sorting and narrow controls", async ({ page, request }) => {
  test.setTimeout(60000);
  const { i } = await seed(request, "table-volume");
  for (let start = 0; start < 3000; start += 100) {
    const rows = Array.from({ length: 100 }, (_, offset) => {
      const index = start + offset;
      return { instrumentId: i.id, date: new Date(Date.UTC(2010, 0, index + 1)).toISOString().slice(0, 10), quote: String(index) };
    });
    const response = await request.post("/api/batches", { data: { kind: "prices", rows } });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  await openApp(page);
  await page.getByRole("button", { name: "Price history", exact: true }).click();
  const controls = page.getByRole("group", { name: "Saved prices table controls", exact: true });
  const table = page.getByRole("table", { name: "Saved prices", exact: true });
  const started = Date.now();
  await controls.getByRole("searchbox", { name: "Search saved prices", exact: true }).fill(i.name);
  await expect(table.locator("tbody tr")).toHaveCount(3000);
  expect(Date.now() - started).toBeLessThan(5000);
  await controls.getByText("Filters", { exact: true }).click();
  const min = controls.getByLabel("Saved prices Quote minimum", { exact: true });
  await min.fill("2998");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await table.getByRole("button", { name: "Quote", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(table.getByRole("columnheader", { name: "Quote", exact: true })).toHaveAttribute("aria-sort", "ascending");
  await page.keyboard.press("Enter");
  await expect(table.locator("tbody tr").first()).toContainText("2,999.00");
  await page.keyboard.press("Enter");
  await expect(table.getByRole("columnheader", { name: "Quote", exact: true })).not.toHaveAttribute("aria-sort");
  await min.fill("invalid");
  await expect(min).toHaveAttribute("aria-invalid", "true");
  const description = await min.getAttribute("aria-describedby");
  await expect(page.locator('[id="' + description + '"]')).toContainText("previous valid criterion");
  await page.setViewportSize({ width: 390, height: 844 });
  await controls.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await expect(controls.getByRole("button", { name: "Reset filters", exact: true })).toBeInViewport();
});

test("allocation is fixed to exposure and profit/loss row queries preserve chart bars", async ({ page, request }) => {
  const { a, i } = await seed(request, "allocation-filters");
  const other = await (await request.post("/api/instruments", { data: { name: "Other allocation instrument", assetType: "bond", quotation: "per-unit" } })).json();
  for (const instrument of [i, other]) {
    await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: instrument.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "10", fee: "0" } });
    await request.patch(`/api/prices/${instrument.id}/2024-01-01`, { data: { quote: "12" } });
  }
  await request.post("/api/cash", { data: { accountId: a.id, date: "2024-01-01", balance: "6" } });
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByRole("combobox", { name: "Report account", exact: true }).selectOption(a.id);
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("03/01/2024");
  await page.getByRole("button", { name: "Update reports", exact: true }).click();
  await expect(page.getByTestId("report-ending-value")).toHaveText("30.00 EUR");
  const allocationSection = page.locator('details[data-report="allocation"]');
  const pnlSection = page.locator('details[data-report="profit-loss"]');
  await allocationSection.locator(":scope > summary").click();
  await pnlSection.locator(":scope > summary").click();
  const allocation = page.getByRole("table", { name: "Allocation values", exact: true });
  const pnl = page.getByRole("group", { name: "Instrument unrealized profit/loss table controls", exact: true });
  await expect(allocationSection.getByRole("searchbox")).toHaveCount(0);
  await expect(allocationSection.getByRole("combobox")).toHaveCount(0);
  await expect(allocation).toContainText("Unspecified");
  await expect(allocation).toContainText("80.00%");
  await pnl.getByRole("searchbox", { name: "Search instrument unrealized profit/loss", exact: true }).fill(i.name);
  await expect(page.getByRole("table", { name: "Instrument unrealized profit/loss", exact: true }).locator("tbody tr")).toHaveCount(1);
  await expect(pnlSection.locator(".recharts-bar-rectangle")).toHaveCount(2);
  await expect(page.getByTestId("report-ending-value")).toHaveText("30.00 EUR");
});

test("report table queries preserve calculations and selected choices across scope changes", async ({ page, request }) => {
  const first = await seed(request, "report-table-one"), second = await seed(request, "report-table-two");
  for (const { a, i } of [first, second]) {
    await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "10", fee: "0" } });
    await request.post("/api/cash", { data: { accountId: a.id, date: "2024-01-01", balance: "5" } });
  }
  await openApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByLabel("From date", { exact: true }).fill("01/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("03/01/2024");
  await page.getByRole("combobox", { name: "Report account", exact: true }).selectOption(first.a.id);
  await page.getByRole("button", { name: "Update reports", exact: true }).click();
  await expect(page.getByTestId("report-ending-value")).toHaveText("15.00 EUR");
  await page.locator('details[data-report="holdings"] > summary').click();
  const holdings = page.getByRole("group", { name: "Dated holdings table controls", exact: true });
  const cash = page.getByRole("group", { name: "Cash valuations table controls", exact: true });
  const wealth = page.getByRole("group", { name: "Wealth observations table controls", exact: true });
  const chartBefore = await page.locator(".recharts-line-curve").evaluateAll(paths => paths.map(path => path.getAttribute("d")));
  await holdings.getByRole("searchbox", { name: "Search dated holdings", exact: true }).fill("hidden-holding");
  await expect(holdings.getByText("No matching records", { exact: true })).toBeVisible();
  await expect(page.getByTestId("report-ending-value")).toHaveText("15.00 EUR");
  expect(await page.locator(".recharts-line-curve").evaluateAll(paths => paths.map(path => path.getAttribute("d")))).toEqual(chartBefore);
  await cash.getByRole("searchbox", { name: "Search cash valuations", exact: true }).fill("hidden-cash");
  await wealth.getByText("Filters", { exact: true }).click();
  await wealth.getByLabel("Wealth observations Date maximum", { exact: true }).fill("02/01/2024");
  await expect(page.getByRole("table", { name: "Wealth observations", exact: true }).locator("tbody tr")).toHaveCount(2);
  await holdings.getByRole("button", { name: "Reset filters", exact: true }).click();
  await holdings.getByText("Filters", { exact: true }).click();
  await holdings.getByLabel("Dated holdings Instrument: " + first.i.name, { exact: true }).check();
  await page.getByRole("combobox", { name: "Report account", exact: true }).selectOption(second.a.id);
  await page.getByRole("button", { name: "Update reports", exact: true }).click();
  await expect(holdings.getByText("No matching records", { exact: true })).toBeVisible();
  await expect(holdings.getByRole("list")).toContainText(first.i.name);
  await holdings.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(page.getByRole("table", { name: "Dated holdings", exact: true }).locator("tbody tr")).toHaveCount(1);
  await expect(cash.getByRole("searchbox", { name: "Search cash valuations", exact: true })).toHaveValue("hidden-cash");
  await page.getByRole("checkbox", { name: "Include cash", exact: true }).uncheck();
  await page.getByRole("button", { name: "Update reports", exact: true }).click();
  await expect(cash).toBeVisible();
  await expect(cash).toContainText("0 of 0 cash valuations");
  await expect(cash.getByRole("list")).toContainText("hidden-cash");
  await cash.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(cash.getByRole("searchbox", { name: "Search cash valuations", exact: true })).toHaveValue("");
});

test("metadata table filters reset independently and support assigned or unassigned brokers", async ({ page, request }) => {
  const { a, i } = await seed(request, "metadata-filters");
  await request.post("/api/instruments", { data: { name: "Assigned metadata-filters", assetType: "etf", quotation: "per-unit", defaultBrokerId: a.id } });
  await openApp(page);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  const accounts = page.getByRole("group", { name: "Accounts table controls", exact: true });
  const instruments = page.getByRole("group", { name: "Instruments table controls", exact: true });
  await accounts.getByRole("searchbox", { name: "Search accounts", exact: true }).fill(a.name);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await instruments.getByRole("searchbox", { name: "Search instruments", exact: true }).fill("metadata-filters");
  await instruments.getByText("Filters", { exact: true }).click();
  await instruments.getByLabel("Instruments Default broker: " + a.name, { exact: true }).check();
  await expect(page.getByRole("table", { name: "Instruments", exact: true }).locator("tbody tr")).toHaveCount(1);
  await instruments.getByLabel("Instruments Default broker: Unassigned", { exact: true }).check();
  await expect(page.getByRole("table", { name: "Instruments", exact: true }).locator("tbody tr")).toHaveCount(2);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await accounts.getByRole("button", { name: "Reset filters", exact: true }).click();
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await expect(instruments.getByRole("searchbox", { name: "Search instruments", exact: true })).toHaveValue("metadata-filters");
  const row = page.getByRole("table", { name: "Instruments", exact: true }).getByRole("row").filter({ hasText: i.name });
  await row.getByText("CSV ID", { exact: true }).click();
  await expect(row.locator("code")).toHaveText(i.id);
  await expect(row.getByRole("button", { name: "Edit instrument", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  const accountRow = page.getByRole("table", { name: "Accounts", exact: true }).getByRole("row").filter({ hasText: a.name });
  await accountRow.getByRole("button", { name: "Edit account", exact: true }).click();
  await page.getByLabel("Account name", { exact: true }).fill("Renamed metadata-filters broker");
  await page.getByRole("button", { name: "Save account", exact: true }).click();
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await expect(instruments.getByRole("list")).toContainText("Renamed metadata-filters broker");
});

test("saved table controls retain invalid criteria and reset filters independently of sort", async ({ page, request }) => {
  const { a, i } = await seed(request, "table-controls");
  for (const [quote, ref] of [["10", "large"], ["2", "small"]]) {
    expect((await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote, fee: "0", transactionRef: ref } })).ok()).toBeTruthy();
  }
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  const controls = page.getByRole("group", { name: "Saved transactions table controls", exact: true });
  const table = page.getByRole("table", { name: "Saved transactions" });
  await controls.getByRole("searchbox").fill(i.name);
  await table.getByRole("button", { name: "Quote", exact: true }).click();
  await expect(table.locator("tbody tr").first()).toContainText("small");
  await controls.getByText("Filters", { exact: true }).click();
  await controls.getByLabel("Saved transactions Quote minimum", { exact: true }).fill("5");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await controls.getByLabel("Saved transactions Quote minimum", { exact: true }).fill("bad");
  await expect(controls).toContainText("previous valid criterion");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await table.locator(".row-more > summary").click();
  await expect(table.getByRole("button", { name: "Move earlier" })).toBeDisabled();
  await controls.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(controls.getByRole("searchbox", { name: "Search saved transactions", exact: true })).toHaveValue("");
  await expect(table.getByRole("columnheader", { name: "Quote", exact: true })).toHaveAttribute("aria-sort", "ascending");
  const firstActions = table.locator("tbody tr").first().locator(".row-more");
  if (!(await firstActions.getAttribute("open"))) await firstActions.locator("summary").click();
  await expect(table.getByRole("button", { name: "Move earlier" }).first()).toBeDisabled();
  await controls.getByRole("button", { name: "Restore default order" }).click();
  await expect(table.getByRole("button", { name: "Move earlier" }).first()).toBeEnabled();
});

test("each entry view retains its own query during navigation and resets on reload", async ({ page, request }) => {
  const { a, i } = await seed(request, "table-navigation");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "3", fee: "0" } });
  await request.post("/api/cash", { data: { accountId: a.id, date: "2024-01-01", balance: "9" } });
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search saved transactions", exact: true }).fill("no-transactions-match");
  await expect(page.getByText("No matching records", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Price history", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search saved prices", exact: true }).fill(i.name);
  await page.getByRole("button", { name: "Cash snapshots", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search saved cash snapshots", exact: true }).fill(a.name);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search saved transactions", exact: true })).toHaveValue("no-transactions-match");
  await page.getByRole("button", { name: "Price history", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search saved prices", exact: true })).toHaveValue(i.name);
  await reloadApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search saved transactions", exact: true })).toHaveValue("");
});

test("an edited transaction that leaves the result set explains its disappearance", async ({ page, request }) => {
  const { a, i } = await seed(request, "table-hidden-edit");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "3", fee: "0", transactionRef: "visible-filter-ref" } });
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search saved transactions", exact: true });
  await search.fill("visible-filter-ref");
  await page.getByRole("table", { name: "Saved transactions" }).getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Transaction reference", { exact: true }).fill("changed-ref");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("hidden by the table filters");
  await expect(page.getByText("No matching records", { exact: true })).toBeVisible();
  await expect(search).toHaveValue("visible-filter-ref");
  await expect(page.getByRole("button", { name: "Add transaction", exact: true })).toBeFocused();
});
