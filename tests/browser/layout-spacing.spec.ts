import { expect, test } from "./fixtures.ts";
import { openDestination, openApp, seed } from "./helpers.ts";

test("workspace selectors stay aligned and Transactions uses the shared ledger layout", async ({ page, request }) => {
  const { a, i } = await seed(request, "aligned-records");
  expect((await request.post("/api/transactions", { data: {
    accountId: a.id, instrumentId: i.id, date: "2025-01-03", action: "buy", quantity: "10", quote: "25", fee: "0",
  } })).ok()).toBe(true);
  expect((await request.post("/api/cash", { data: {
    accountId: a.id, date: "2025-01-03", balance: "100",
  } })).ok()).toBe(true);
  await openApp(page);
  await openDestination(page, "Cash snapshots");

  const selectedTab = (name: string) => page.getByRole("navigation", { name }).locator('[aria-current="page"]');
  const position = (name: string) => selectedTab(name).evaluate(button => {
    const bounds = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    return { top: bounds.top + scrollY, height: bounds.height, radius: style.borderRadius };
  });
  const table = (name: string) => page.getByRole("table", { name, exact: true });
  const cashInset = (await table("Saved cash").boundingBox())!.x;
  const cashTab = await position("Record sections");

  await openDestination(page, "Transactions");
  expect.soft(await position("Record sections")).toEqual(cashTab);
  const ledger = table("Saved transactions");
  const heading = page.getByRole("heading", { name: "Saved transactions", exact: true });
  const add = page.getByRole("button", { name: "Add transaction", exact: true });
  await expect(heading).toBeVisible();
  await expect(ledger).toBeVisible();
  expect.soft((await ledger.boundingBox())!.x).toBeCloseTo(cashInset);
  const action = (await add.boundingBox())!;
  const title = (await heading.boundingBox())!;
  expect(action.y + action.height / 2).toBeCloseTo(title.y + title.height / 2, 0);

  for (const [destination, label] of [["Reports", "Report sections"], ["Settings", "Settings sections"]]) {
    await openDestination(page, destination);
    expect(await position(label)).toEqual(cashTab);
  }
});

test("Sync keeps its checkbox, status values, and actions aligned on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openApp(page);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await openDestination(page, "Sync");

  const checkbox = page.getByRole("checkbox", { name: "Automatic sync" });
  await expect(checkbox).toBeEnabled();
  const label = await checkbox.evaluate(input => {
    const control = input.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(input.closest("label")!);
    const bounds = text.getBoundingClientRect();
    return { position: control.x - bounds.x, width: control.width, height: bounds.height };
  });
  expect.soft(label.position).toBeLessThan(4);
  expect.soft(label.width).toBeLessThan(24);
  expect.soft(label.height).toBeLessThan(30);

  const lastExchange = page.getByText("Last exchange", { exact: true });
  const exchangeValue = page.getByText("No completed exchange", { exact: true });
  await expect(exchangeValue).toBeVisible();
  const [term, value] = await Promise.all([lastExchange.boundingBox(), exchangeValue.boundingBox()]);
  expect.soft(term!.x).toBeCloseTo(value!.x);

  const [title, action] = await Promise.all([
    page.getByRole("heading", { name: "Not connected", exact: true }).boundingBox(),
    page.getByRole("button", { name: "Sync now", exact: true }).boundingBox(),
  ]);
  expect.soft(action!.x).toBeCloseTo(title!.x);
});

test("the transaction editor lines up amount inputs with different label lengths", async ({ page, request }) => {
  await seed(request, "amount-layout");
  await openApp(page);
  await openDestination(page, "Transactions");
  await expect(page.getByRole("group", { name: "Saved transactions table controls", exact: true })).toBeVisible();
  const quantity = page.getByRole("textbox", { name: "Quantity or nominal amount", exact: true });
  const add = page.getByRole("button", { name: "Add transaction", exact: true });
  await expect(add.or(quantity)).toBeVisible();
  if (!(await quantity.isVisible())) await add.click();
  const [quantityBounds, quoteBounds] = await Promise.all([
    quantity.boundingBox(),
    page.getByRole("textbox", { name: "Quote", exact: true }).boundingBox(),
  ]);
  expect(quantityBounds!.y).toBeCloseTo(quoteBounds!.y);
});

test("the transaction editor leaves room to read the ledger near the desktop breakpoint", async ({ page, request }) => {
  const { a, i } = await seed(request, "layout");
  const saved = await request.post("/api/transactions", {
    data: { accountId: a.id, instrumentId: i.id, date: "2025-01-03", action: "buy", quantity: "10", quote: "25", fee: "1", transactionRef: "tablet-layout-case" },
  });
  expect(saved.ok()).toBe(true);
  await page.setViewportSize({ width: 851, height: 1000 });
  await openApp(page);
  await openDestination(page, "Transactions");
  const add = page.getByRole("button", { name: "Add transaction", exact: true });
  if (await add.isVisible()) await add.click();

  const save = page.getByRole("button", { name: "Save transaction", exact: true });
  const ledger = page.getByRole("table", { name: "Saved transactions", exact: true });
  const savedRow = ledger.getByRole("row").filter({ hasText: i.name });
  await expect(savedRow).toBeVisible();
  const [saveBounds, ledgerBounds] = await Promise.all([save.boundingBox(), ledger.boundingBox()]);
  expect(ledgerBounds!.y).toBeGreaterThan(saveBounds!.y + saveBounds!.height);
  const [amount, edit] = await Promise.all([
    savedRow.getByRole("cell", { name: /Trade value before fees/i }).boundingBox(),
    savedRow.getByRole("button", { name: "Edit", exact: true }).boundingBox(),
  ]);
  expect(edit!.x).toBeGreaterThanOrEqual(amount!.x + amount!.width);

  await page.getByRole("searchbox", { name: "Search saved transactions", exact: true }).fill("tablet-layout-case");
  await expect(ledger.getByRole("row")).toHaveCount(2);
  const overflow = await ledger.evaluate(table => table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
  expect(overflow).toBe(0);
});

test("Settings separates the page title from its first section", async ({ page }) => {
  await openApp(page);
  await openDestination(page, "Settings");
  const heading = page.getByRole("heading", { name: "Settings", exact: true });
  const firstSection = page.getByRole("region", { name: "App unlock", exact: true });
  const [titleBounds, sectionBounds] = await Promise.all([heading.boundingBox(), firstSection.boundingBox()]);
  expect(sectionBounds!.y - (titleBounds!.y + titleBounds!.height)).toBeGreaterThanOrEqual(8);
});

test("Accounts and Instruments keep their desktop table sizing in Italian", async ({ page, request }) => {
  await seed(request, "localized-layout");
  await page.setViewportSize({ width: 851, height: 1000 });
  await openApp(page);
  const getMinimumWidth = async (label: string, navigationName = "Record sections") => {
    await page.getByRole("navigation", { name: navigationName }).getByRole("button", { name: label, exact: true }).click();
    const table = page.getByRole("table", { name: label, exact: true });
    await expect(table).toBeVisible();
    return table.evaluate(element => getComputedStyle(element).minWidth);
  };
  await openDestination(page, "Transactions");
  const accounts = await getMinimumWidth("Accounts");
  const instruments = await getMinimumWidth("Instruments");
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language", exact: true }).selectOption("it");

  await page.getByRole("navigation", { name: "Navigazione principale" }).getByRole("button", { name: "Registri", exact: true }).click();
  expect.soft(await getMinimumWidth("Conti", "Sezioni dei registri")).toBe(accounts);
  expect.soft(await getMinimumWidth("Strumenti", "Sezioni dei registri")).toBe(instruments);
});
