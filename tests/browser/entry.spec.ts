import { test, expect } from "./fixtures.ts";
import { openDestination, openApp, seed, pick, fillTransaction } from "./helpers.ts";

test("the transaction ledger shows exact inputs and identifies where the amount came from", async ({ page, request }) => {
  const { a, i } = await seed(request, "settlement-display");
  const bondResponse = await request.post("/api/instruments", { data: { name: "Settlement bond", assetType: "bond", quotation: "percentage" } });
  expect(bondResponse.ok()).toBeTruthy();
  const bond = await bondResponse.json();
  const cases = [
    { ref: "fractional-value", instrumentId: i.id, quantity: "0.1", quote: "0.2", actualTotal: null, expected: "0.02" },
    { ref: "percentage-value", instrumentId: bond.id, quantity: "10000", quote: "98.5", actualTotal: null, expected: "9,850.00" },
    { ref: "explicit-value", instrumentId: i.id, quantity: "10", quote: "5", actualTotal: "123.4500", expected: "123.45" },
    { ref: "explicit-zero", instrumentId: i.id, quantity: "10", quote: "5", actualTotal: "0", expected: "0.00" },
    { ref: "precise-value", instrumentId: i.id, quantity: "100000000000000000000.01", quote: "1", actualTotal: null, expected: "100,000,000,000,000,000,000.01" },
    { ref: "fractional-inputs", instrumentId: i.id, quantity: "12.125", quote: "10.1234", actualTotal: null, expected: "122.75" },
  ];
  for (const sample of cases) {
    const response = await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: sample.instrumentId, date: "2024-01-01", action: "buy", quantity: sample.quantity, quote: sample.quote, fee: "7", actualTotal: sample.actualTotal, transactionRef: sample.ref } });
    expect(response.ok()).toBeTruthy();
  }
  await openApp(page);
  await openDestination(page, "Transactions");
  await page.getByRole("button", { name: "More columns", exact: true }).click();
  const table = page.getByRole("table", { name: "Saved transactions" });
  for (const sample of cases) {
    const row = table.getByRole("row").filter({ hasText: sample.ref });
    const amount = row.getByRole("cell").nth(8);
    await expect(amount.getByText(sample.expected, { exact: true })).toBeVisible();
    await expect(amount.getByText(sample.actualTotal === null ? "Trade value before fees" : "Actual settlement total")).toBeVisible();
  }
  const fractional = table.getByRole("row").filter({ hasText: "fractional-inputs" });
  await expect(fractional.getByText("12.125", { exact: true })).toBeVisible();
  await expect(fractional.getByText("10.1234", { exact: true })).toBeVisible();
});
test("Transactions puts its actions in the ledger header and keeps the main columns together", async ({ page, request }) => {
  const { a, i } = await seed(request, "transactions-layout");
  const saved = await request.post("/api/transactions", { data: {
    accountId: a.id, instrumentId: i.id, date: "2024-01-03", action: "buy",
    quantity: "1.125", quote: "5", fee: "0",
  } });
  expect(saved.ok()).toBeTruthy();
  await openApp(page);
  await openDestination(page, "Transactions", "keyboard");

  const title = page.getByRole("heading", { name: "Saved transactions", exact: true });
  const add = page.getByRole("button", { name: "Add transaction", exact: true });
  const paste = page.getByRole("button", { name: "Paste rows", exact: true });
  const tabs = page.getByRole("navigation", { name: "Record sections" });
  const controls = page.getByRole("group", { name: "Saved transactions table controls" });
  const search = controls.getByRole("searchbox");
  const filters = controls.getByText("Filters", { exact: true });
  const columns = controls.getByRole("button", { name: "More columns", exact: true });
  const table = page.getByRole("table", { name: "Saved transactions" });
  await expect(table.getByRole("columnheader")).toHaveText([
    /^Date/, "Instrument", "Action", "Quantity / nominal", "Quote", "Amount", "Actions",
  ]);
  const row = table.getByRole("row").filter({ hasText: i.name });
  await expect(row.getByRole("cell").nth(1)).toContainText(a.name);
  const [titleBox, addBox, pasteBox, tabsBox, searchBox, filtersBox, columnsBox] = await Promise.all(
    [title, add, paste, tabs, search, filters, columns].map(locator => locator.boundingBox()),
  );
  expect(addBox!.x).toBeGreaterThan(titleBox!.x);
  expect(pasteBox!.y).toBe(addBox!.y);
  expect(addBox!.y).toBeGreaterThan(tabsBox!.y + tabsBox!.height);
  expect(filtersBox!.y).toBeGreaterThan(searchBox!.y + searchBox!.height);

  await search.focus();
  await page.keyboard.press("Tab");
  await expect(controls.getByRole("button", { name: "Reset filters" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(columns).toBeFocused();
  expect(columnsBox!.y + columnsBox!.height).toBeCloseTo(searchBox!.y + searchBox!.height, 0);
  await page.keyboard.press("Tab");
  await expect(filters).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(controls.getByLabel("Saved transactions Date minimum", { exact: true })).toBeVisible();
  await filters.press("Enter");
  await columns.press("Enter");
  await expect(table.getByRole("columnheader", { name: "Order", exact: true })).toBeVisible();
  await controls.getByRole("button", { name: "Fewer columns", exact: true }).press("Enter");

  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(table.getByRole("button", { name: "Action", exact: true })).toHaveCSS("overflow-wrap", "normal");
  expect(await table.evaluate(element => element.parentElement!.scrollWidth - element.parentElement!.clientWidth)).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByText("03/01/2024", { exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: new RegExp(i.name) }).getByText(a.name, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const edit = row.getByRole("button", { name: "Edit", exact: true });
  await edit.press("Enter");
  await expect(page.getByLabel("Date", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
});

test("keyboard entry retains IDs and date, searches instruments, and guards picker Enter", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "keyboard");
  await openApp(page);
  await openDestination(page, "Transactions");
  await fillTransaction(page, a.name, i.name);
  await page.getByRole("button", { name: "Save and add another", exact: true }).press("Enter");
  await expect(page.getByRole("status")).toContainText("Saved");
  await expect(page.getByLabel("Date", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Account", { exact: true })).toHaveValue(a.name);
  await expect(page.getByLabel("Instrument", { exact: true })).toHaveValue(
    new RegExp(i.name),
  );
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Account", { exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByLabel("Date", { exact: true })).toBeFocused();
  await page.getByLabel("Quantity or nominal amount").fill("2");
  await page.getByLabel("Quote", { exact: true }).fill("7");
  await page.getByLabel("Fee", { exact: true }).fill("0");
  await pick(page, "Instrument", i.isin);
  await expect(
    page.getByRole("table", { name: "Saved transactions" }).getByRole("row").filter({ hasText: i.name }),
  ).toHaveCount(1);
  await page.getByLabel("Note", { exact: true }).press("Enter");
  await expect(
    page.getByRole("table", { name: "Saved transactions" }).getByRole("row").filter({ hasText: i.name }),
  ).toHaveCount(2);
  const records = await (
    await request.get("/api/transactions?accountId=" + a.id)
  ).json();
  expect(records.map((r: any) => r.instrumentId)).toEqual([i.id, i.id]);
  const prices = await (await request.get("/api/prices?instrumentId=" + i.id)).json();
  expect(prices).toEqual([{ instrumentId: i.id, date: "2024-01-01", quote: "5" }]);
});
test("validation and server errors preserve draft; repeated Enter saves only once", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "errors");
  await openApp(page);
  await openDestination(page, "Transactions");
  await fillTransaction(page, a.name, i.name);
  await page.getByLabel("Date", { exact: true }).fill("31/02/2024");
  await page.getByLabel("Note", { exact: true }).fill("keep this");
  await page.getByLabel("Note", { exact: true }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("calendar");
  await expect(page.getByLabel("Date", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue(
    "keep this",
  );
  await page.getByLabel("Date", { exact: true }).fill("01/01/2024");
  await page.route("**/api/transactions", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "server_error",
            errors: [{ message: "Temporary failure" }],
          }),
        })
      : route.continue(),
  );
  await page.getByLabel("Note", { exact: true }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Temporary failure");
  await page.getByRole("button", { name: "Hide transaction form", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Temporary failure");
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue("10");
  await page.unroute("**/api/transactions");
  await page.route("**/api/transactions", async (route) => {
    if (route.request().method() === "POST")
      await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await page.getByLabel("Note", { exact: true }).press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Saved");
  expect(
    (await (await request.get("/api/transactions?accountId=" + a.id)).json())
      .length,
  ).toBe(1);
});
test("transaction setup opens the page for each missing record", async ({ page }) => {
  await page.route("**/api/accounts", route => route.fulfill({ json: [] }));
  await page.route("**/api/instruments", route => route.fulfill({ json: [] }));
  await openApp(page);
  await openDestination(page, "Transactions");
  for (const destination of ["Accounts", "Instruments"]) {
    await page.getByRole("button", { name: `Open ${destination}`, exact: true }).press("Enter");
    await expect(page.getByRole("heading", { name: destination, level: 1 })).toBeFocused();
    const form = page.getByRole("form", { name: destination === "Accounts" ? "Account form" : "Instrument form" });
    await expect(form).toBeHidden();
    await page.getByRole("button", { name: destination === "Accounts" ? "Add account" : "Add instrument", exact: true }).press("Enter");
    await expect(form).toBeVisible();
    await openDestination(page, "Transactions");
  }
  await openDestination(page, "Cash snapshots");
  await expect(page.getByRole("button", { name: "Open Accounts", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Instruments", exact: true })).toHaveCount(0);
  await openDestination(page, "Prices");
  await expect(page.getByRole("button", { name: "Open Instruments", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Accounts", exact: true })).toHaveCount(0);
});

test("metadata and corrections work with keyboard, Escape, reorder and delete confirmation", async ({
  page,
  request,
}) => {
  await seed(request, "keyboard-metadata-existing");
  await openApp(page);
  await openDestination(page, "Accounts", "keyboard");
  await page.getByRole("button", { name: "Add account", exact: true }).press("Enter");
  await page.getByLabel("Account name").fill("Keyboard metadata");
  await page.getByLabel("Institution").fill("Bank");
  await page
    .getByRole("button", { name: "Save account", exact: true })
    .press("Enter");
  await expect(page.getByRole("status")).toContainText("Saved account");
  await openDestination(page, "Instruments", "keyboard");
  await page.getByRole("button", { name: "Add instrument", exact: true }).press("Enter");
  await page.getByLabel("Instrument name").fill("Keyboard fund");
  await page
    .getByRole("button", { name: "Save instrument", exact: true })
    .press("Enter");
  await expect(page.getByRole("status")).toContainText("Saved instrument");
  await openDestination(page, "Transactions", "keyboard");
  await fillTransaction(page, "Keyboard metadata", "Keyboard fund");
  await page.getByLabel("Note", { exact: true }).press("Enter");
  const table = page.getByRole("table", { name: "Saved transactions" });
  const row = table.getByRole("row").filter({ hasText: "Keyboard fund" });
  await row.getByRole("button", { name: "Edit", exact: true }).press("Enter");
  await page.getByLabel("Quote", { exact: true }).fill("9");
  await page.keyboard.press("Escape");
  await expect(
    row.getByRole("button", { name: "Edit", exact: true }),
  ).toBeFocused();
  await row.getByRole("button", { name: "Edit", exact: true }).press("Enter");
  await page.getByLabel("Quote", { exact: true }).fill("6");
  await page.getByLabel("Quote", { exact: true }).press("Enter");
  await expect(row).toContainText("6");
  await row.locator(".row-more > summary").click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await row.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(row).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(row).toHaveCount(0);
});
test("entry drafts survive navigation and instrument search can replace a retained ID", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "navigation");
  const other = await (
    await request.post("/api/instruments", {
      data: {
        name: i.name,
        isin: "TWIN-NAV",
        assetType: "fund",
        quotation: "per-unit",
      },
    })
  ).json();
  await openApp(page);
  await openDestination(page, "Transactions");
  await fillTransaction(page, a.name, i.isin);
  await page.getByLabel("Note", { exact: true }).fill("unsaved history");
  await openDestination(page, "Prices");
  await openDestination(page, "Transactions");
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue(
    "unsaved history",
  );
  await pick(page, "Instrument", other.isin);
  await page.getByLabel("Note", { exact: true }).press("Enter");
  await expect(page.getByRole("status")).toContainText("Saved");
  const records = await (
    await request.get("/api/transactions?accountId=" + a.id)
  ).json();
  expect(records[0].instrumentId).toBe(other.id);
});
test("keyboard same-day reordering refreshes cost and rejects an overselling order", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "ordering");
  const ids = [];
  for (const patch of [
    { action: "buy", quantity: "10", quote: "5" },
    { action: "sell", quantity: "5", quote: "5" },
    { action: "buy", quantity: "10", quote: "7" },
  ])
    ids.push(
      (
        await (
          await request.post("/api/transactions", {
            data: {
              date: "2024-01-01",
              accountId: a.id,
              instrumentId: i.id,
              fee: "0",
              actualTotal: null,
              ...patch,
            },
          })
        ).json()
      ).id,
    );
  await openApp(page);
  await openDestination(page, "Transactions");
  const rows = page
    .getByRole("table", { name: "Saved transactions" })
    .getByRole("row")
    .filter({ hasText: i.name });
  await expect(rows).toHaveCount(3);
  let saved = page.waitForResponse((r) =>
    r.url().endsWith("/api/transactions/order"),
  );
  await rows.nth(2).locator(".row-more > summary").click();
  if (!(await rows.nth(2).getByRole("button", { name: "Move earlier" }).isVisible())) await rows.nth(2).locator(".row-more > summary").click();
  await rows
    .nth(2)
    .getByRole("button", { name: "Move earlier" })
    .press("Enter");
  await saved;
  let report = await (
    await request.get(
      "/api/reports/holdings?date=2024-01-01&includeCash=false&accountIds=" +
        a.id,
    )
  ).json();
  expect(report.holdings[0].remainingCost).toBe("90");
  await expect(rows.nth(2)).toContainText("sell");
  saved = page.waitForResponse((r) =>
    r.url().endsWith("/api/transactions/order"),
  );
  if (!(await rows.nth(2).getByRole("button", { name: "Move earlier" }).isVisible())) await rows.nth(2).locator(".row-more > summary").click();
  await rows
    .nth(2)
    .getByRole("button", { name: "Move earlier" })
    .press("Enter");
  await saved;
  await expect(rows.nth(1)).toContainText("sell");
  saved = page.waitForResponse((r) =>
    r.url().endsWith("/api/transactions/order"),
  );
  if (!(await rows.nth(1).getByRole("button", { name: "Move earlier" }).isVisible())) await rows.nth(1).locator(".row-more > summary").click();
  await rows
    .nth(1)
    .getByRole("button", { name: "Move earlier" })
    .press("Enter");
  await saved;
  await expect(page.getByRole("alert")).toContainText("exceeds");
  expect(
    (
      await (await request.get("/api/transactions?accountId=" + a.id)).json()
    ).map((r: any) => r.id),
  ).toEqual(ids);
});


test("transaction reference is editable and clears after saving", async ({ page, request }) => {
  const { a, i } = await seed(request, "reference");
  await openApp(page);
  await openDestination(page, "Transactions");
  await fillTransaction(page, a.name, i.name);
  await page.getByLabel("Transaction reference", { exact: true }).fill("000123");
  await page.getByRole("button", { name: "Save and add another", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved");
  await expect(page.getByLabel("Transaction reference", { exact: true })).toHaveValue("");
  const row = page.getByRole("table", { name: "Saved transactions" }).getByRole("row").filter({ hasText: "000123" });
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Transaction reference", { exact: true })).toHaveValue("000123");
});
