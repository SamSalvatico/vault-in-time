import { openApp, seed } from "./helpers.ts";
import { test, expect } from "./fixtures.ts";

test("a failed saved-price load stays visible when the editor closes", async ({ page }) => {
  await page.route("**/api/prices", route => route.fulfill({
    status: 500,
    json: { errors: [{ message: "Saved prices could not be loaded." }] },
  }));
  await openApp(page);
  await page.getByRole("navigation").getByRole("button", { name: "Price history", exact: true }).click();
  const error = page.getByRole("alert").filter({ hasText: "Saved prices could not be loaded." });
  await expect(error).toBeVisible();
  await page.getByRole("button", { name: "Add price", exact: true }).click();
  await page.locator("#prices-editor").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(error).toBeVisible();
  await expect(page.getByText("Loading saved data…", { exact: true })).toBeHidden();
});

test("Accounts and Price history share the saved-record design and edit beside the table", async ({ page, request }) => {
  const { a, i } = await seed(request, "shared-layout-" + "LongRecordName".repeat(4));
  const price = await request.post("/api/batches", { data: { kind: "prices", rows: [{ instrumentId: i.id, date: "2025-01-03", quote: "25" }] } });
  expect(price.ok()).toBe(true);
  await openApp(page);

  for (const screen of [
    { destination: "Accounts", title: "Saved accounts", add: "Add account", table: "Accounts", record: a.name, edit: "Edit account", input: "Account name", cancel: "Cancel account edit" },
    { destination: "Price history", title: "Saved prices", add: "Add price", table: "Saved prices", record: i.name, edit: "Edit", input: "Quote", cancel: "Cancel edit · Esc" },
  ]) {
    await page.getByRole("navigation").getByRole("button", { name: screen.destination, exact: true }).click();
    const heading = page.getByRole("heading", { name: screen.title, exact: true });
    const add = page.getByRole("button", { name: screen.add, exact: true });
    await expect(heading.locator("..")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(add).toHaveCSS("background-color", "rgb(244, 213, 63)");

    const table = page.getByRole("table", { name: screen.table, exact: true });
    await expect(page.getByRole("region", { name: screen.table, exact: true }).getByRole("table")).toBeVisible();
    await expect(table.getByRole("columnheader").first()).toHaveCSS("background-color", "rgb(241, 242, 244)");
    const edit = table.getByRole("row").filter({ hasText: screen.record }).getByRole("button", { name: screen.edit, exact: true });
    await edit.click();
    const input = page.getByRole("textbox", { name: screen.input, exact: true });
    await expect(input).toBeVisible();
    const region = page.getByRole("region", { name: screen.table, exact: true });
    expect((await input.boundingBox())!.x).toBeGreaterThan((await region.boundingBox())!.x + (await region.boundingBox())!.width);
    if (screen.destination === "Accounts") {
      const institution = table.getByRole("columnheader", { name: "Institution", exact: true });
      expect((await institution.boundingBox())!.width).toBeGreaterThanOrEqual(112);
    }
    await page.getByRole("button", { name: screen.cancel, exact: true }).click();
    await expect(edit).toBeFocused();
  }
});

test("narrow saved records keep labelled cards, sorting, and actions", async ({ page, request }) => {
  const { a } = await seed(request, "narrow-record-" + "LongAccountName".repeat(4));
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: "Accounts", exact: true }).click();

  const region = page.getByRole("region", { name: "Accounts", exact: true });
  const row = region.getByRole("row").filter({ hasText: a.name });
  await expect(row.getByRole("cell").filter({ hasText: a.name })).toHaveAttribute("data-label", "Name");
  await expect(page.getByRole("combobox", { name: "Sort records", exact: true })).toBeVisible();
  const edit = row.getByRole("button", { name: "Edit account", exact: true });
  await expect(edit).toBeVisible();
  expect(await region.evaluate(element => element.scrollWidth)).toBe(await region.evaluate(element => element.clientWidth));
  await edit.click();
  const input = page.getByRole("textbox", { name: "Account name", exact: true });
  await expect(input).toHaveValue(a.name);
  expect((await input.boundingBox())!.y).toBeLessThan((await region.boundingBox())!.y);
});

test("instrument provider disclosure works with the keyboard and preserves configuration and CSV IDs", async ({ page, request }) => {
  const instrument = await (await request.post("/api/instruments", { data: {
    name: "Disclosure ETF", assetType: "etf", quotation: "per-unit",
    eodhdTicker: "DISC", eodhdExchange: "MI", eodhdQuotationConfirmed: true,
  } })).json();
  await openApp(page);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: "Disclosure ETF" });
  await expect(row.getByText(instrument.id, { exact: true })).toBeHidden();
  await row.getByText("CSV ID", { exact: true }).click();
  await expect(row.getByText(instrument.id, { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Edit instrument", exact: true }).click();
  const disclosure = page.locator("summary").filter({ hasText: "EODHD provider" });
  await expect(disclosure).toContainText("DISC.MI");
  await expect(page.getByLabel("EODHD ticker", { exact: true })).toBeHidden();
  await disclosure.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("EODHD ticker", { exact: true })).toHaveValue("DISC");
  await expect(page.getByRole("checkbox", { name: /I confirm the EODHD/ })).toBeChecked();
  await page.getByLabel("Instrument name").fill("Disclosure ETF updated");
  await disclosure.press("Enter");
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved instrument");
  const saved = (await (await request.get("/api/instruments")).json()).find((i: any) => i.id === instrument.id);
  expect(saved.eodhdTicker).toBe("DISC");
  expect(saved.eodhdQuotationConfirmed).toBe(true);
});

test("empty automatic pricing leads to instrument configuration without irrelevant selection controls", async ({ page, request }) => {
  const instrument = await request.post("/api/instruments", {
    data: { name: "Unconfigured ETF", assetType: "etf", quotation: "per-unit" },
  });
  expect(instrument.status()).toBe(201);
  const record = await instrument.json();
  await page.route("**/api/instruments", route => route.fulfill({ json: [record] }));
  await page.route("**/api/eodhd/status", route => route.fulfill({ json: { configured: true } }));
  await openApp(page);
  await page.getByRole("button", { name: "Automatic pricing", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select all", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Configure instruments", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Instruments", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Saved instruments", exact: true })).toBeFocused();
  await expect(page.locator("summary").filter({ hasText: "EODHD provider" })).toBeVisible();
});

test("pricing distinguishes status loading, unavailable configuration, and recoverable errors", async ({ page }) => {
  let statusCalls = 0;
  let completeCheck!: () => void;
  const connectionCheck = new Promise<void>(resolve => { completeCheck = resolve; });
  await page.route("**/api/eodhd/status", async route => {
    statusCalls++;
    if (statusCalls === 1) {
      await route.fulfill({ status: 500, json: { errors: [{ message: "Temporary provider status failure" }] } });
    } else {
      await connectionCheck;
      await route.fulfill({ json: { configured: false } });
    }
  });
  await openApp(page);
  await page.getByRole("button", { name: "Automatic pricing", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Temporary provider status failure");
  await page.getByRole("button", { name: "Retry connection check", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Checking the pricing connection…");
  await expect(page.getByText("EODHD API key is not configured.", { exact: true })).toBeHidden();
  completeCheck();
  await expect(page.getByText("EODHD API key is not configured.", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
});

test("pricing fetch errors retain selection and allow a retry with dated source values", async ({ page, request }) => {
  const instrument = await (await request.post("/api/instruments", { data: {
    name: "Retry pricing ETF", assetType: "etf", quotation: "per-unit",
    eodhdTicker: "RETRY", eodhdExchange: "MI", eodhdQuotationConfirmed: true,
  } })).json();
  await page.route("**/api/eodhd/status", route => route.fulfill({ json: { configured: true } }));
  let fetches = 0;
  await page.route("**/api/eodhd/fetch", route => {
    fetches++;
    return fetches === 1
      ? route.fulfill({ status: 503, json: { errors: [{ message: "Provider is unavailable" }] } })
      : route.fulfill({ json: [{ instrumentId: instrument.id, status: "success", quote: "12.5" }] });
  });
  await page.route("**/api/eodhd/review", route => route.fulfill({ json: { token: "review", rows: [{
    instrumentId: instrument.id, name: instrument.name, ticker: "RETRY", exchange: "MI",
    date: "2026-11-20", quote: "12.5", existing: null, action: "create", quotation: "per-unit",
  }] } }));
  await openApp(page);
  await page.getByRole("button", { name: "Automatic pricing", exact: true }).click();
  const picker = page.getByRole("checkbox", { name: /Retry pricing ETF/ });
  await picker.check();
  await page.getByLabel("Price date", { exact: true }).fill("2026-11-20");
  await page.getByRole("button", { name: "Fetch prices", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Provider is unavailable");
  await expect(picker).toBeChecked();
  await page.getByRole("button", { name: "Fetch prices", exact: true }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(page.getByRole("cell", { name: "20/11/2026", exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Save price", exact: true })).toBeChecked();
});
