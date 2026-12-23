import { expect, test } from "./fixtures.ts";
import { openApp, seed, unlockApp } from "./helpers.ts";

const destinations = ["Overview", "Reports", "Records", "Settings"];
const recordSections = ["Transactions", "Cash snapshots", "Prices", "Opening positions", "Investment income", "Accounts", "Instruments", "Pension funds"];

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`navigation and the icon-only lock work by keyboard at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openApp(page);
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const lock = page.getByRole("button", { name: "Lock vault", exact: true });
    const settings = navigation.getByRole("button", { name: "Settings", exact: true });
    const narrow = viewport.width === 390;

    await expect(lock).toBeVisible();
    await expect(lock).toHaveText("");
    await expect(lock.locator('svg[aria-hidden="true"]')).toBeVisible();
    await page.getByRole("link", { name: "Skip to content" }).focus();
    if (narrow) {
      await page.keyboard.press("Tab");
      await expect(lock).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(menu).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(navigation.getByRole("button")).toHaveText(destinations);
    for (const name of destinations) {
      const destination = navigation.getByRole("button", { name, exact: true });
      await expect(destination.locator('svg[aria-hidden="true"]')).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(destination).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeFocused();

    await (narrow ? menu : settings).focus();
    await page.keyboard.press(narrow ? "Shift+Tab" : "Tab");
    await expect(lock).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(lock).toBeHidden();
    await unlockApp(page);
    if (narrow) await menu.press("Enter");
    await expect(settings).toHaveAttribute("aria-current", "page");
    await page.getByRole("combobox", { name: "App language" }).selectOption("it");
    await expect(page.getByRole("button", { name: "Blocca Vault", exact: true })).toBeVisible();
  });
}

test("Records opens the transactions ledger and keeps record types separate", async ({ page }) => {
  await openApp(page);
  const mainNavigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(mainNavigation.getByRole("button")).toHaveText(destinations);
  await mainNavigation.getByRole("button", { name: "Records" }).click();
  const sections = page.getByRole("navigation", { name: "Record sections" });
  await expect(sections.getByRole("button")).toHaveText(recordSections);
  await expect(sections.getByRole("button", { name: "Transactions" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(/^No saved transactions/)).toBeVisible();
  await sections.getByRole("button", { name: "Cash snapshots" }).click();
  await expect(page.getByRole("heading", { name: "Cash snapshots", exact: true })).toBeVisible();
  await sections.getByRole("button", { name: "Prices", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Price history", exact: true })).toBeVisible();
  await expect(mainNavigation.getByRole("button", { name: "Records" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Add price", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review cached quotes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review cached quotes", exact: true })).toBeVisible();
  await expect(sections.getByRole("button", { name: "Prices", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Back to Prices", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Price history", exact: true })).toBeFocused();
  await mainNavigation.getByRole("button", { name: "Overview" }).click();
  await mainNavigation.getByRole("button", { name: "Records" }).click();
  await expect(sections.getByRole("button", { name: "Transactions" })).toHaveAttribute("aria-current", "page");
});

test("reports and settings link to their tools from the narrow browser menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const mainNavigation = page.getByRole("navigation", { name: "Main navigation" });
  await menu.click();
  await expect(mainNavigation.getByRole("button")).toHaveText(destinations);
  await mainNavigation.getByRole("button", { name: "Reports" }).click();
  const tools = page.getByRole("navigation", { name: "Report sections" });
  await expect(tools.getByRole("button")).toHaveText(["Analysis", "Bond calendar", "Planning", "Monthly review"]);
  await tools.getByRole("button", { name: "Bond calendar" }).click();
  await expect(page.getByRole("heading", { name: "Bond calendar", exact: true })).toBeVisible();
  await menu.click();
  await mainNavigation.getByRole("button", { name: "Settings" }).click();
  const data = page.getByRole("region", { name: "Backup and restore" });
  await data.getByRole("button", { name: "CSV import" }).click();
  await expect(page.getByRole("heading", { name: "Import", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Sync" }).click();
  await expect(page.getByRole("heading", { name: /sync/i }).first()).toBeVisible();
});

test("Reports shows the cash and investment values on both comparison dates", async ({ page, request }) => {
  const { a, i } = await seed(request, "component-comparison");
  const batches = [
    { kind: "cash", rows: [{ accountId: a.id, date: "2024-01-03", balance: "100" }, { accountId: a.id, date: "2024-01-04", balance: "120" }] },
    { kind: "transactions", rows: [{ accountId: a.id, instrumentId: i.id, date: "2024-01-03", action: "buy", quantity: "5", quote: "10", fee: "0" }] },
    { kind: "prices", rows: [{ instrumentId: i.id, date: "2024-01-04", quote: "12" }] },
  ];
  for (const data of batches) expect((await request.post("/api/batches", { data })).ok()).toBe(true);
  await openApp(page, "/?view=reports");
  await page.getByLabel("From date", { exact: true }).fill("03/01/2024");
  await page.getByLabel("To date", { exact: true }).fill("04/01/2024");
  await page.getByRole("combobox", { name: "Report account", exact: true }).selectOption({ label: a.name });
  await page.getByRole("button", { name: "Update reports" }).click();
  const values = page.getByRole("table", { name: "Cash and investment values" });
  await expect(values.getByRole("row", { name: /Cash/ }).getByRole("cell")).toHaveText(["100.00 EUR", "120.00 EUR"]);
  await expect(values.getByRole("row", { name: /Investments/ }).getByRole("cell")).toHaveText(["50.00 EUR", "60.00 EUR"]);
  await expect(page.getByTestId("report-ending-value")).toHaveText("180.00 EUR");
});

test("quote review shows the unit for a percentage-of-nominal price", async ({ page, request }) => {
  const instrumentResponse = await request.post("/api/instruments", { data: {
    name: "Quoted bond", assetType: "bond", quotation: "percentage", eodhdTicker: "QB", eodhdExchange: "MI", eodhdQuotationConfirmed: true,
  } });
  expect(instrumentResponse.ok()).toBe(true);
  const instrument = await instrumentResponse.json();
  await page.route("**/api/eodhd/review", route => route.fulfill({ json: { token: "cached-bond", rows: [{
    instrumentId: instrument.id, name: instrument.name, ticker: "QB", exchange: "MI", date: "2024-01-03", quote: "97.5", existing: null,
    action: "create", quotation: "percentage",
  }] } }));
  await openApp(page);
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Records" }).click();
  await page.getByRole("navigation", { name: "Record sections" }).getByRole("button", { name: "Prices", exact: true }).click();
  await page.getByRole("button", { name: "Review cached quotes", exact: true }).click();
  await page.getByRole("textbox", { name: "Price date", exact: true }).fill("2024-01-03");
  await page.getByRole("checkbox", { name: /Quoted bond/ }).check();
  await page.getByRole("button", { name: "Review cached quotes", exact: true }).click();
  await expect(page.getByRole("row", { name: /Quoted bond/ })).toContainText("Percentage of nominal");
});

test("returning from a cash correction keeps the expanded valuation context", async ({ page, request }) => {
  const accountIds: string[] = [];
  for (let index = 1; index <= 6; index++) {
    const response = await request.post("/api/accounts", { data: { name: `Z Overview Bank ${index}`, institution: "Bank", kind: "bank" } });
    expect(response.ok()).toBe(true);
    accountIds.push((await response.json()).id);
  }
  const seeded = await request.post("/api/batches", { data: { kind: "cash", rows: [{ accountId: accountIds[0], date: "2024-01-03", balance: "100" }] } });
  expect(seeded.ok()).toBe(true);
  await openApp(page);
  await page.getByRole("textbox", { name: "Valuation date", exact: true }).fill("03/01/2024");
  await page.getByRole("button", { name: "Update valuation", exact: true }).click();
  const cash = page.getByRole("region", { name: "Cash", exact: true });
  await cash.getByRole("button", { name: /^Show \d+ more$/ }).click();
  await page.getByRole("button", { name: "Update values", exact: true }).click();
  await page.getByRole("button", { name: "Add balance · Z Overview Bank 6", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Observation date · Z Overview Bank 6", exact: true })).toHaveValue("2024-01-03");
  await page.getByLabel("Balance (EUR) · Z Overview Bank 6", { exact: true }).fill("250");
  await page.getByRole("button", { name: "Save balances", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Saved this visit" })).toBeVisible();
  await page.getByRole("button", { name: "Back to Overview", exact: true }).click();
  await expect(cash.getByRole("listitem").filter({ hasText: "Z Overview Bank 6" })).toContainText("250.00 EUR");
  await expect(page.getByRole("textbox", { name: "Valuation date", exact: true })).toHaveValue("03/01/2024");
});

test("shell Lock and browser history respect a pending record deletion", async ({ page, request }) => {
  const { a, i } = await seed(request, "guarded-delete");
  const created = await request.post("/api/batches", { data: { kind: "transactions", rows: [{
    accountId: a.id, instrumentId: i.id, date: "2024-01-03", action: "buy", quantity: "1", quote: "10", fee: "0",
  }] } });
  expect(created.ok()).toBe(true);
  await openApp(page, "/?view=reports");
  await page.evaluate(() => history.pushState(null, "", "?view=reports&instrument=history-fixture"));
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("button", { name: "Records" }).click();
  const row = page.getByRole("table", { name: "Saved transactions" }).getByRole("row", { name: /ETF guarded-delete/ });
  await row.locator("summary").click();

  let releaseResponse!: () => void;
  let markDeletionStarted!: () => void;
  const responseGate = new Promise<void>(resolve => { releaseResponse = resolve; });
  const deletionStarted = new Promise<void>(resolve => { markDeletionStarted = resolve; });
  await page.route("**/api/transactions/*", async route => {
    if (route.request().method() === "DELETE") {
      markDeletionStarted();
      await responseGate;
    }
    await route.continue();
  });
  page.once("dialog", dialog => dialog.accept());
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  try {
    await deletionStarted;
    const lock = page.getByRole("button", { name: "Lock vault", exact: true });
    await expect(lock).toBeDisabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(lock).toBeDisabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goBack();
    await expect(page).toHaveURL(/\?view=reports$/);
    await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  } finally {
    releaseResponse();
  }
  await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
  await navigation.getByRole("button", { name: "Records" }).click();
  await expect(row).toHaveCount(0);
});
