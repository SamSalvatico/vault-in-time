import { test, expect } from "./fixtures.ts";
import { openApp, seed, pick } from "./helpers.ts";

// These tests use Playwright's temporary SQLite database, never the user's ledger.
test("calendar selection preserves typed dates, validation, and optional empty dates", async ({ page, request }) => {
  const { a, i } = await seed(request, "calendar-entry");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2023-01-01", action: "buy", quantity: "1", quote: "10", fee: "0" } });
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await expect(page.getByRole("button", { name: "Transactions", exact: true })).toBeVisible();
  const add = page.getByRole("button", { name: "Add transaction", exact: true });
  if (await add.isVisible()) await add.click();
  const date = page.getByLabel("Date", { exact: true });
  await date.fill("31/02/2024");
  await pick(page, "Account", a.name);
  await pick(page, "Instrument", i.name);
  await page.getByLabel("Quantity or nominal amount").fill("2");
  await page.getByLabel("Quote", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Save transaction", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Enter a real calendar date");
  await expect(date).toHaveValue("31/02/2024");
  await date.fill("28/02/2024");
  await page.getByRole("button", { name: "Open calendar for Date", exact: true }).focus();
  await page.keyboard.press("Enter");
  // Native picker keyboard selection must update the text field and saved date.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(date).toHaveValue("29/02/2024");
  await page.getByRole("button", { name: "Save and add another", exact: true }).click();
  await expect(date).toBeFocused();
  await expect(date).toHaveValue("29/02/2024");
  const saved = (await (await request.get("/api/transactions")).json()).find((row: any) => row.accountId === a.id && row.date === "2024-02-29");
  expect(saved.date).toBe("2024-02-29");
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await page.getByLabel("Account name").fill("Open dates calendar");
  await page.getByLabel("Institution", { exact: true }).fill("Test bank");
  await page.getByLabel("Tracking start", { exact: true }).fill("");
  await page.getByLabel("Tracking end", { exact: true }).fill("");
  await expect(page.getByRole("button", { name: "Open calendar for Tracking start", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved account");
  const account = (await (await request.get("/api/accounts")).json()).find((row: any) => row.name === "Open dates calendar");
  expect(account.trackingStart).toBeNull();
  expect(account.trackingEnd).toBeNull();
});

for (const width of [1280, 1440]) {
  test(`desktop record workflows remain usable at ${width}px`, async ({ page, request }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const { a, i } = await seed(request, "desktop-" + width);
    const longName = "Global developed markets sustainable equity UCITS investment fund accumulating EUR " + width;
    const configured = await request.patch("/api/instruments/" + i.id, { data: { name: longName, defaultBrokerId: a.id, eodhdTicker: "TEST", eodhdExchange: "MI", eodhdQuotationConfirmed: true } });
    expect(configured.ok(), await configured.text()).toBeTruthy();
    await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2026-01-01", action: "buy", quantity: "10", quote: "25", fee: "1", transactionRef: "desktop-reference-" + width } });
    await request.post("/api/cash", { data: { accountId: a.id, date: "2026-01-01", balance: "12345.67" } });
    await page.route("**/api/eodhd/status", route => route.fulfill({ json: { configured: true } }));
    const shot = async (name: string) => {
      await page.screenshot({ path: test.info().outputPath(`${width}-${name}.png`), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    };
    await openApp(page);
    await page.getByRole("button", { name: "Transactions", exact: true }).click();
    await page.getByRole("button", { name: "Add transaction", exact: true }).click();
    for (const label of ["Date", "Account", "Instrument", "Action", "Quantity or nominal amount", "Quote", "Fee", "Total paid"]) {
      const box = (await page.getByLabel(label, { exact: true }).boundingBox())!;
      expect(box.x).toBeGreaterThan(210);
      expect(box.x + box.width).toBeLessThan(width - 25);
    }
    // Keep the original Date → Account tab order, with Alt+Down for the calendar.
    const date = page.getByLabel("Date", { exact: true });
    await date.focus();
    await date.press("Tab");
    await expect(page.getByLabel("Account", { exact: true })).toBeFocused();
    await pick(page, "Instrument", i.isin);
    await expect(page.getByLabel("Account", { exact: true })).toHaveValue(a.name);
    await page.getByLabel("Quantity or nominal amount").fill("3");
    await page.getByText("Reference and note (optional)", { exact: true }).click();
    await page.getByLabel("Note", { exact: true }).fill("Preserved desktop draft");
    await shot("transaction-editor");
    await date.press("Alt+ArrowDown");
    await shot("transaction-calendar");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Hide transaction form", exact: true }).click();
    const table = page.getByRole("table", { name: "Saved transactions", exact: true });
    await page.getByRole("searchbox", { name: "Search saved transactions", exact: true }).fill("desktop-reference-" + width);
    const edit = table.getByRole("button", { name: "Edit", exact: true }).first();
    for (const position of [0, 9999]) {
      await table.locator("..").evaluate((element, left) => { element.scrollLeft = left; }, position);
      const box = (await edit.boundingBox())!;
      expect(box.x).toBeGreaterThan(210);
      expect(box.x + box.width).toBeLessThan(width - 25);
    }
    await shot("transactions-scrolled");
    await table.getByRole("button", { name: "Quantity / nominal", exact: true }).click();
    await expect(table.getByRole("columnheader", { name: /Quantity/ })).toHaveAttribute("aria-sort", "ascending");
    await page.getByRole("button", { name: "Price history", exact: true }).click();
    await page.getByRole("button", { name: "Add price", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open calendar for Date", exact: true })).toBeVisible();
    await shot("price-editor");
    await page.getByRole("button", { name: "Hide price form", exact: true }).click();
    for (const [screen, tableName, heading] of [["Price history", "Saved prices", "Quote"], ["Cash snapshots", "Saved cash", "Balance"]]) {
      await page.getByRole("button", { name: screen, exact: true }).click();
      const saved = page.getByRole("table", { name: tableName, exact: true });
      const header = saved.getByRole("columnheader", { name: heading, exact: true });
      expect(await header.evaluate(element => getComputedStyle(element).textAlign)).toBe("right");
      await header.getByRole("button").click();
      await expect(header).toHaveAttribute("aria-sort", "ascending");
      await page.locator(".table-filter-disclosure:visible > summary").click();
      const dateFilter = page.getByLabel("Saved " + (screen === "Price history" ? "prices" : "cash snapshots") + " Date minimum", { exact: true });
      await dateFilter.fill("01/01/2026");
      await expect(dateFilter).toHaveValue("01/01/2026");
      await shot(screen.toLowerCase().replaceAll(" ", "-") + "-filters");
    }
    await page.getByRole("button", { name: "Add cash snapshot", exact: true }).click();
    await shot("cash-editor");
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await expect(page.getByText("Ending value", { exact: false })).toBeVisible();
    await page.getByLabel("From date", { exact: true }).fill("01/01/2026");
    await page.getByLabel("To date", { exact: true }).fill("29/11/2026");
    await page.getByLabel("Report account").selectOption(a.id);
    await page.getByRole("button", { name: "Update reports", exact: true }).click();
    await expect(page.getByText(/01\/01\/2026 – 29\/11\/2026 ·/)).toContainText(a.name);
    const chart = page.getByRole("img", { name: /^Financial assets over time/ });
    expect((await chart.boundingBox())!.y).toBeLessThan(850);
    await shot("reports");
    await page.locator('[data-report="allocation"] > summary').click();
    await page.locator('[data-report="profit-loss"] > summary').click();
    await page.locator('[data-report="holdings"] > summary').click();
    await shot("reports-expanded");
    await page.getByRole("button", { name: "Instruments", exact: true }).click();
    const instrumentTable = page.getByRole("table", { name: "Instruments", exact: true });
    const name = instrumentTable.getByRole("row").filter({ hasText: longName });
    await expect(name).toContainText("EUR per unit");
    await expect(name.getByRole("button", { name: "Edit instrument", exact: true })).toHaveText("Edit");
    await shot("instruments");
    await name.getByRole("button", { name: "Edit instrument", exact: true }).click();
    await shot("instrument-editor");
    await page.getByRole("button", { name: "Hide instrument form", exact: true }).click();
    await page.getByRole("button", { name: "Accounts", exact: true }).click();
    await shot("accounts");
    await page.getByRole("button", { name: "Add account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open calendar for Tracking end", exact: true })).toBeVisible();
    await shot("account-editor");
    await page.getByRole("button", { name: "Automatic pricing", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Automatic pricing", exact: true })).toBeVisible();
    await shot("automatic-pricing");
    await page.getByRole("button", { name: "Import", exact: true }).click();
    const file = page.getByLabel("CSV file", { exact: true });
    expect((await file.boundingBox())!.y).toBeLessThan(400);
    await expect(page.getByRole("table", { name: "CSV column guide", exact: true })).toBeHidden();
    await shot("import");
    await page.getByText("Accounts CSV column guide and formats", { exact: true }).click();
    await shot("import-guide");
    await page.getByRole("button", { name: "Transactions", exact: true }).click();
    await page.getByRole("button", { name: "Add transaction", exact: true }).click();
    await expect(page.getByLabel("Note", { exact: true })).toHaveValue("Preserved desktop draft");
    await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue("3");
    await page.getByRole("button", { name: "Paste rows", exact: true }).click();
    await page.getByLabel("Spreadsheet rows").fill(`2026-01-02\t${a.name}\t${i.isin}\tbuy\t1\t25\t0`);
    await page.getByRole("button", { name: "Preview rows", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open calendar for Row 1 Date", exact: true })).toBeVisible();
    await expect(page.getByLabel("Row 1 Date", { exact: true })).toHaveValue("2026-01-02");
    await shot("paste-review");
    expect(errors).toEqual([]);
  });
}

test("optional transaction details expand with Enter without submitting", async ({ page, request }) => {
  const { a, i } = await seed(request, "optional-keyboard");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "10", fee: "0" } });
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  const summary = page.getByText("Reference and note (optional)", { exact: true });
  await summary.focus();
  await summary.press("Enter");
  await expect(page.getByLabel("Note", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
});
