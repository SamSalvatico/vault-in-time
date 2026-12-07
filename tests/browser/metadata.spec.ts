import { test, expect } from "./fixtures.ts";
import { openApp, reloadApp, seed, pick } from "./helpers.ts";

for (const width of [1440, 390]) {
  test(`Accounts and Instruments have separate keyboard workflows at ${width}px`, async ({ page, request }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(request, `management-${width}`);
    await openApp(page);
    const manage = page.getByRole("group", { name: "Manage", exact: true });
    for (const [destination, record, otherDestination, otherRecord] of [
      ["Accounts", "account", "Instruments", "instrument"],
      ["Instruments", "instrument", "Accounts", "account"],
    ]) {
      const menu = page.getByRole("button", { name: "Menu", exact: true });
      if (width === 390) await menu.press("Enter");
      const nav = manage.getByRole("button", { name: destination, exact: true });
      await nav.press("Enter");
      await expect(page.getByRole("heading", { name: destination, level: 1 })).toBeFocused();
      await expect(page.locator('#main-navigation button[aria-current="page"]')).toHaveText(destination);
      if (width === 390) await expect(menu).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("table", { name: destination, exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: otherDestination, exact: true })).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: `Add ${record}`, exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      const name = page.getByLabel(`${record === "account" ? "Account" : "Instrument"} name`, { exact: true });
      await expect(name).toBeFocused();
      await expect(page.getByRole("form", { name: new RegExp(`^${otherRecord} form$`, "i") })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await name.fill(`Keyboard ${record} ${width}`);
      if (record === "account") {
        await page.keyboard.press("Tab");
        const institution = page.getByRole("textbox", { name: "Institution", exact: true });
        await expect(institution).toBeFocused();
        await institution.fill("Keyboard bank");
      }
      await page.getByRole("button", { name: `Save ${record}`, exact: true }).press("Enter");
      await expect(page.getByRole("status")).toHaveText(`Saved ${record}`);
      await expect(page.getByRole("row").filter({ hasText: `Keyboard ${record} ${width}` })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`${record}-${width}.png`), fullPage: true });
    }
  });
}

test("ended accounts and fully sold instruments keep their observation dates without stale badges", async ({ page, request }) => {
  await page.clock.setFixedTime(new Date("2026-11-27T12:00:00Z"));
  const endedAccounts = [];
  for (const [label, trackingEnd, stale] of [["yesterday", "2026-11-26", false], ["today", "2026-11-27", false], ["tomorrow", "2026-11-28", true], ["open", null, true]] as const) {
    const { a } = await seed(request, "tracking-" + label);
    expect((await request.patch(`/api/accounts/${a.id}`, { data: { trackingEnd } })).ok()).toBeTruthy();
    expect((await request.post("/api/cash", { data: { accountId: a.id, date: "2026-10-01", balance: "0" } })).ok()).toBeTruthy();
    endedAccounts.push({ a, stale });
  }
  const closed = await seed(request, "sold-position");
  const elsewhere = await seed(request, "held-elsewhere");
  for (const { a, i } of [closed, elsewhere]) {
    for (const action of ["buy", "sell"]) {
      expect((await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2026-10-01", action, quantity: "1", quote: "10", fee: "0" } })).ok()).toBeTruthy();
    }
  }
  expect((await request.post("/api/transactions", { data: { accountId: closed.a.id, instrumentId: elsewhere.i.id, date: "2026-10-01", action: "buy", quantity: "0.25", quote: "10", fee: "0" } })).ok()).toBeTruthy();
  await openApp(page);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  for (const { a, stale } of endedAccounts) {
    const row = page.getByRole("row").filter({ hasText: a.name });
    await expect(row.locator("time")).toHaveAttribute("datetime", "2026-10-01");
    await expect(row.getByText("Stale", { exact: true })).toHaveCount(stale ? 1 : 0);
  }
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  const soldRow = page.getByRole("row").filter({ hasText: closed.i.name });
  await expect(soldRow.locator("time")).toHaveAttribute("datetime", "2026-10-01");
  await expect(soldRow.getByText("Stale", { exact: true })).toHaveCount(0);
  const heldRow = page.getByRole("row").filter({ hasText: elsewhere.i.name });
  await expect(heldRow.getByText("Stale", { exact: true })).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath("inactive-badges.png"), fullPage: true });
});

test("both management pages show stale observations using the configured cutoff", async ({ page, request }) => {
  await page.clock.setFixedTime(new Date("2026-11-27T12:00:00Z"));
  const records = [];
  for (const [label, date] of [["old", "2026-11-23"], ["cutoff", "2026-11-24"], ["recent", "2026-11-25"], ["future", "2026-11-28"], ["missing", null]] as const) {
    const { a, i } = await seed(request, "freshness-" + label);
    if (date) {
      for (const day of [date, "2026-01-01"]) {
        expect((await request.post("/api/cash", { data: { accountId: a.id, date: day, balance: "0" } })).ok()).toBeTruthy();
        expect((await request.post("/api/prices", { data: { instrumentId: i.id, date: day, quote: "10" } })).ok()).toBeTruthy();
      }
    }
    records.push({ a, i, label, date });
  }
  const cashFree = await seed(request, "freshness-cash-free");
  expect((await request.patch(`/api/accounts/${cashFree.a.id}`, { data: { holdsCash: false } })).ok()).toBeTruthy();
  expect((await request.post("/api/cash", { data: { accountId: cashFree.a.id, date: "2026-01-01", balance: "0" } })).ok()).toBeTruthy();
  await openApp(page);
  for (const [destination, key, missing] of [["Instruments", "i", "No price"], ["Accounts", "a", "No snapshot"]] as const) {
    await page.getByRole("button", { name: destination, exact: true }).click();
    await expect(page.getByText("Observations are stale when older than 3 calendar days.", { exact: true }).filter({ visible: true })).toBeVisible();
    for (const record of records) {
      const { label, date } = record;
      const row = page.getByRole("row").filter({ hasText: record[key].name });
      if (date) await expect(row.locator("time")).toHaveAttribute("datetime", date);
      if (label === "missing") await expect(row).toContainText(missing);
      await expect(row.getByText("Stale", { exact: true })).toHaveCount(label === "old" ? 1 : 0);
      if (label === "cutoff") await expect(row).toContainText("24/11/2026");
    }
  }
  const cashFreeRow = page.getByRole("row").filter({ hasText: cashFree.a.name });
  await expect(cashFreeRow).toContainText("Not applicable");
  await expect(cashFreeRow.getByText("Stale", { exact: true })).toHaveCount(0);

  const old = records[0];
  await page.getByRole("button", { name: "Cash snapshots", exact: true }).click();
  await page.getByRole("button", { name: "Add cash snapshot", exact: true }).click();
  await page.getByLabel("Date", { exact: true }).fill("27/11/2026");
  await pick(page, "Account", old.a.name);
  await page.getByLabel("Balance", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Save cash snapshot", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved cash snapshot");
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  const refreshed = page.getByRole("row").filter({ hasText: old.a.name });
  await expect(refreshed).toContainText("27/11/2026");
  await expect(refreshed.getByText("Stale", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("freshness-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const snapshot = refreshed.locator('[data-label="Latest snapshot"]');
  await expect(snapshot).toContainText("27/11/2026");
  await snapshot.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("freshness-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("instrument default brokers are editable and preselect new transactions while allowing overrides", async ({ page, request }) => {
  const { a, i } = await seed(request, "default-broker");
  const other = (await request.post("/api/accounts", { data: { name: "Alternative broker", institution: "Other", kind: "broker" } }));
  const alternative = await other.json();
  const bank = await (await request.post("/api/accounts", { data: { name: "Default test bank", institution: "Bank", kind: "bank" } })).json();
  await openApp(page);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await page.getByRole("button", { name: "Add instrument", exact: true }).click();
  const broker = page.getByRole("combobox", { name: "Default broker", exact: true });
  await expect(broker.locator(`option[value="${bank.id}"]`)).toHaveCount(0);
  await page.getByLabel("Instrument name").fill("Broker assigned fund");
  await broker.selectOption(a.id);
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: "Broker assigned fund" });
  await expect(row).toContainText(a.name);
  await reloadApp(page);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await row.getByRole("button", { name: "Edit instrument", exact: true }).click();
  await expect(broker).toHaveValue(a.id);
  await broker.selectOption(alternative.id);
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(row).toContainText(alternative.name);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  await page.getByLabel("Account", { exact: true }).fill(bank.name);
  await pick(page, "Instrument", "Broker assigned fund");
  await expect(page.getByLabel("Account", { exact: true })).toHaveValue(alternative.name);
  await expect(page.getByLabel("Instrument", { exact: true })).toBeFocused();
  await pick(page, "Account", a.name);
  await page.getByLabel("Quantity or nominal amount").fill("2");
  await page.getByLabel("Quote", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Save transaction", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved transaction");
  const transaction = page.getByRole("table", { name: "Saved transactions" }).getByRole("row").filter({ hasText: "Broker assigned fund" });
  await transaction.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Account", { exact: true })).toHaveValue(a.name);
  await pick(page, "Instrument", i.isin);
  await pick(page, "Instrument", "Broker assigned fund");
  await expect(page.getByLabel("Account", { exact: true })).toHaveValue(a.name);
  const records = await (await request.get("/api/transactions?accountId=" + a.id)).json();
  expect(records).toHaveLength(1);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await row.getByRole("button", { name: "Edit instrument", exact: true }).click();
  await broker.selectOption("");
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(row).toContainText("Not assigned");
});

test("unsaved account and instrument forms survive navigation", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await page.getByLabel("Account name").fill("Draft bank");
  await page.getByRole("textbox", { name: "Institution", exact: true }).fill("Draft institution");
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await page.getByRole("button", { name: "Add instrument", exact: true }).click();
  await page.getByLabel("Instrument name").fill("Draft bond");
  await page.getByLabel("ISIN", { exact: true }).fill("ie00Draft123");
  await page.getByRole("button", { name: "Price history", exact: true }).click();
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(page.getByLabel("Account name")).toHaveValue("Draft bank");
  await expect(page.getByRole("textbox", { name: "Institution", exact: true })).toHaveValue("Draft institution");
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await expect(page.getByLabel("Instrument name")).toHaveValue("Draft bond");
  await expect(page.getByLabel("ISIN", { exact: true })).toHaveValue(
    "ie00Draft123",
  );
});

test("metadata edits retain their record IDs across navigation", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "metadata-edits");
  await openApp(page);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await page
    .getByRole("row")
    .filter({ hasText: a.name })
    .getByRole("button", { name: "Edit account", exact: true })
    .click();
  await page.getByRole("textbox", { name: "Institution", exact: true }).fill("Corrected institution");
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await page
    .getByRole("row")
    .filter({ hasText: i.name })
    .getByRole("button", { name: "Edit instrument", exact: true })
    .click();
  await page.getByLabel("Instrument name").fill("Corrected metadata fund");
  await page
    .getByRole("button", { name: "Cash snapshots", exact: true })
    .click();
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Institution", exact: true })).toHaveValue(
    "Corrected institution",
  );
  await expect(
    page.getByRole("button", { name: "Cancel account edit" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved account");
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await expect(page.getByLabel("Instrument name")).toHaveValue(
    "Corrected metadata fund",
  );
  await expect(
    page.getByRole("button", { name: "Cancel instrument edit" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save instrument", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Saved instrument");
  const accounts = await (await request.get("/api/accounts")).json();
  const instruments = await (await request.get("/api/instruments")).json();
  expect(accounts.find((row: any) => row.id === a.id).institution).toBe(
    "Corrected institution",
  );
  expect(instruments.find((row: any) => row.id === i.id).name).toBe(
    "Corrected metadata fund",
  );
  expect(accounts.filter((row: any) => row.name === a.name)).toHaveLength(1);
  expect(
    instruments.filter((row: any) => row.name === "Corrected metadata fund"),
  ).toHaveLength(1);
});

test("instrument exposure options follow asset type and survive saving and editing", async ({ page, request }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await page.getByRole("button", { name: "Add instrument", exact: true }).click();
  const type = page.getByRole("combobox", { name: "Asset type", exact: true }), exposure = page.getByRole("combobox", { name: "Exposure", exact: true });
  await exposure.selectOption("money-market");
  await type.selectOption("stock");
  await expect(exposure).toHaveValue("equity");
  await expect(exposure.locator("option")).toHaveText(["Equity"]);
  await type.selectOption("bond");
  await expect(exposure).toHaveValue("unspecified");
  await expect(exposure.locator("option")).toHaveText(["Unspecified", "Government bonds", "Corporate bonds", "Diversified bonds", "Mixed", "Other"]);
  await type.selectOption("etf");
  await exposure.selectOption("corporate-bonds");
  await page.getByLabel("Instrument name").fill("Classified ETF");
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved instrument");
  const row = page.getByRole("row").filter({ hasText: "Classified ETF" });
  await expect(row).toContainText("Corporate bonds");
  await row.getByRole("button", { name: "Edit instrument", exact: true }).click();
  await expect(exposure).toHaveValue("corporate-bonds");
  await type.selectOption("stock");
  await page.getByLabel("Instrument name").fill("Classified stock");
  await page.getByRole("button", { name: "Save instrument", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "Classified stock" })).toContainText("Equity");
  await reloadApp(page);
  await page.getByRole("button", { name: "Instruments", exact: true }).click();
  await page.getByRole("row").filter({ hasText: "Classified stock" }).getByRole("button", { name: "Edit instrument", exact: true }).click();
  await expect(type).toHaveValue("stock"); await expect(exposure).toHaveValue("equity");
  const instruments = await (await request.get("/api/instruments")).json();
  const stock = instruments.find((i: any) => i.name === "Classified stock");
  const account = await (await request.post("/api/accounts", { data: { name: "Stock broker", institution: "Bank", kind: "broker", holdsCash: false } })).json();
  await request.post("/api/transactions", { data: { accountId: account.id, instrumentId: stock.id, date: "2026-01-01", action: "buy", quantity: "2", quote: "3", fee: "0" } });
  expect((await request.patch(`/api/prices/${stock.id}/2026-01-01`, { data: { quote: "4" } })).ok()).toBeTruthy();
  await reloadApp(page);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByLabel("Report account").selectOption(account.id);
  await page.getByLabel("Report asset type").selectOption("stock");
  await page.getByLabel("From date", { exact: true }).fill("01/01/2026");
  await page.getByLabel("To date", { exact: true }).fill("02/01/2026");
  await page.getByRole("button", { name: "Update reports", exact: true }).click();
  await page.locator('details[data-report="holdings"] > summary').click();
  await expect(page.getByRole("table", { name: "Dated holdings" })).toContainText("Classified stock");
  await expect(page.getByTestId("report-ending-value")).toHaveText("8.00 EUR");
});
