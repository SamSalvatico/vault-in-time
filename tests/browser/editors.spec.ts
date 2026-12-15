import { test, expect } from "./fixtures.ts";
import { openDestination, openApp, seed, pick } from "./helpers.ts";

test("adding a transaction keeps a hidden edit available to resume", async ({ page, request }) => {
  const { a, i } = await seed(request, "resume-edit");
  const created = await request.post("/api/transactions", { data: {
    accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "5", fee: "0",
  } });
  expect(created.ok()).toBeTruthy();
  await openApp(page);
  await openDestination(page, "Transactions");
  const list = page.getByRole("table", { name: "Saved transactions" });
  const quantity = page.getByLabel("Quantity or nominal amount", { exact: true });
  await list.getByRole("row").filter({ hasText: i.name }).getByRole("button", { name: "Edit", exact: true }).click();
  await quantity.fill("99");
  await page.getByRole("button", { name: "Hide transaction form", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resume edit", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New transaction", exact: true })).toBeVisible();
  await expect(quantity).toHaveValue("");
  await quantity.fill("3.125");
  await openDestination(page, "Prices");
  await openDestination(page, "Transactions");
  await expect(quantity).toHaveValue("3.125");
  await page.getByRole("button", { name: "Resume edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit transaction", exact: true })).toBeVisible();
  await expect(page.locator("#transactions-editor").getByText(i.name, { exact: false }).first()).toBeVisible();
  await expect(quantity).toHaveValue("99");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(list.getByRole("row").filter({ hasText: i.name })).toContainText("99.00");
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(quantity).toHaveValue("3.125");
});

test("record editors keep drafts on collapse and return to the table after saving", async ({ page, request }) => {
  const { a, i } = await seed(request, "editor-flow");
  await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "5", fee: "0" } });
  await request.post("/api/cash", { data: { accountId: a.id, date: "2024-01-01", balance: "10" } });
  await openApp(page);
  for (const [view, singular, field] of [
    ["Transactions", "transaction", "Quantity or nominal amount"],
    ["Prices", "price", "Quote"],
    ["Cash snapshots", "cash snapshot", "Balance"],
  ] as const) {
    await openDestination(page, view);
    const add = page.getByRole("button", { name: "Add " + singular, exact: true });
    const date = page.getByLabel("Date", { exact: true });
    await expect(date).toBeHidden();
    await page.screenshot({ path: test.info().outputPath(view + "-desktop.png"), fullPage: true });
    await add.click();
    await expect(date).toBeFocused();
    await date.fill(view === "Prices" ? "04/01/2024" : "02/01/2024");
    if (view !== "Prices") await pick(page, "Account", a.name);
    if (view !== "Cash snapshots") await pick(page, "Instrument", i.name);
    await page.getByLabel(field, { exact: true }).fill("2");
    if (view === "Transactions") await page.getByLabel("Quote", { exact: true }).fill("5");
    await page.getByRole("button", { name: "Hide " + singular + " form", exact: true }).click();
    await expect(date).toBeHidden();
    await add.click();
    await expect(page.getByLabel(field, { exact: true })).toHaveValue("2");
    await page.getByRole("button", { name: "Save and add another", exact: true }).click();
    await expect(date).toBeFocused();
    await expect(page.getByLabel(field, { exact: true })).toHaveValue("");
    await date.fill(view === "Prices" ? "05/01/2024" : "03/01/2024");
    await page.getByLabel(field, { exact: true }).fill("3");
    if (view === "Transactions") await page.getByLabel("Quote", { exact: true }).fill("5");
    await page.getByRole("button", { name: "Save " + singular, exact: true }).click();
    await expect(date).toBeHidden();
    await expect(add).toBeFocused();
    await expect(page.getByRole("status")).toContainText("Saved " + singular);
  }
});

test("metadata editors open on demand and restore row focus after cancel or save", async ({ page, request }) => {
  const { a, i } = await seed(request, "metadata-editor-flow");
  await openApp(page);
  for (const [destination, singular, name, field] of [["Accounts", "account", a.name, "Account name"], ["Instruments", "instrument", i.name, "Instrument name"]] as const) {
    await openDestination(page, destination);
    await expect(page.getByLabel(field)).toBeHidden();
    await page.screenshot({ path: test.info().outputPath(singular + "-table-desktop.png"), fullPage: true });
    const add = page.getByRole("button", { name: "Add " + singular, exact: true });
    await add.click();
    await expect(page.getByLabel(field)).toBeFocused();
    await page.getByLabel(field).fill("Unsaved " + singular);
    await page.getByRole("button", { name: "Hide " + singular + " form", exact: true }).click();
    await add.click();
    await expect(page.getByLabel(field)).toHaveValue("Unsaved " + singular);
    await page.getByRole("button", { name: "Cancel " + singular, exact: true }).click();
    const edit = page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Edit " + singular, exact: true });
    await edit.click();
    await expect(page.getByLabel(field)).toHaveValue(name);
    await expect(page.getByLabel(field)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel(field)).toBeHidden();
    await expect(edit).toBeFocused();
    await edit.click();
    await page.getByRole("button", { name: "Save " + singular, exact: true }).click();
    await expect(page.getByLabel(field)).toBeHidden();
    await expect(edit).toBeFocused();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("instruments-table-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.getByRole("button", { name: "Add instrument", exact: true }).click();
  await page.screenshot({ path: test.info().outputPath("instrument-editor-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("closing an edit returns a deep table row to its previous viewport position", async ({ page, request }) => {
  const { a, i } = await seed(request, "editor-scroll");
  for (let n = 0; n < 25; n++) {
    await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2024-01-01", action: "buy", quantity: "1", quote: "5", fee: "0", transactionRef: "editor-scroll-" + n } });
  }
  await openApp(page);
  await openDestination(page, "Transactions");
  const edit = page.getByRole("row").filter({ hasText: "editor-scroll-24" }).getByRole("button", { name: "Edit", exact: true });
  await edit.scrollIntoViewIfNeeded();
  const before = (await edit.boundingBox())!.y;
  await edit.click();
  await expect(page.getByLabel("Date", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  expect(Math.abs((await edit.boundingBox())!.y - before)).toBeLessThan(2);
});

test("empty record lists keep the create form closed", async ({ page }) => {
  await openApp(page);
  for (const [destination, empty, add] of [
    ["Transactions", /^No saved transactions/, "Add transaction"],
    ["Cash snapshots", /^No cash snapshots yet/, "Add cash snapshot"],
    ["Prices", /^No saved prices/, "Add price"],
    ["Investment income", /^No recorded income payments/, "Add income"],
    ["Accounts", /^No accounts recorded/, "Add account"],
    ["Instruments", /^No instruments recorded/, "Add instrument"],
  ] as const) {
    await openDestination(page, destination);
    await expect(page.getByText(empty)).toBeVisible();
    await expect(page.getByRole("button", { name: add, exact: true })).toHaveAttribute("aria-expanded", "false");
  }
});

test("changing a snapshot date keeps focus on a stable table action after records reload", async ({ page, request }) => {
  const { a, i } = await seed(request, "editor-key-change");
  await request.post("/api/cash", { data: { accountId: a.id, date: "2024-02-01", balance: "10" } });
  await request.post("/api/prices", { data: { instrumentId: i.id, date: "2024-02-01", quote: "5" } });
  await openApp(page);
  for (const [view, kind, singular, name] of [
    ["Cash snapshots", "cash", "cash snapshot", a.name],
    ["Prices", "prices", "price", i.name],
  ]) {
    await openDestination(page, view);
    const row = page.getByRole("table", { name: "Saved " + kind }).getByRole("row").filter({ hasText: name });
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Date", { exact: true }).fill("02/02/2024");
    let refresh!: () => void;
    const gate = new Promise<void>(resolve => { refresh = resolve; });
    await page.route("**/api/" + kind, async route => {
      if (route.request().method() === "GET") await gate;
      await route.continue();
    });
    try {
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page.getByLabel("Date", { exact: true })).toBeHidden();
    } finally {
      refresh();
    }
    await expect(row).toContainText("02/02/2024");
    await expect(page.getByRole("button", { name: "Add " + singular, exact: true })).toBeFocused();
    await page.unroute("**/api/" + kind);
  }
});
