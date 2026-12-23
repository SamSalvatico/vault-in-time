import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Use the real PIN flow so financial workflow tests keep exercising the access boundary. */
export async function unlockApp(page: Page) {
  await expect(page.getByRole('heading', {name:'Unlock Vault In Time',exact:true})).toBeVisible();
  await page.getByLabel('PIN',{exact:true}).fill('123456');
  await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Unlock Vault In Time',exact:true})).toBeHidden();
}
export async function openApp(page:Page, path = '/') {
 await page.goto(path);
 await waitForWorkspace(page);
}
export async function reloadApp(page:Page) {
 await page.reload();
 await waitForWorkspace(page);
}

export async function openDestination(page: Page, name: string, method: "click" | "keyboard" = "click") {
  const quoteTool = ["Fetch quotes", "Review cached quotes"].includes(name);
  const csvImport = name === "CSV import";
  const sectionName = quoteTool ? "Prices" : csvImport ? "Preferences and data" : name;
  const section = [
    { destination: "Records", label: "Record sections", names: ["Transactions", "Cash snapshots", "Prices", "Investment income", "Accounts", "Instruments", "Pension funds"] },
    { destination: "Reports", label: "Report sections", names: ["Analysis", "Bond calendar", "Planning", "Monthly review"] },
    { destination: "Settings", label: "Settings sections", names: ["Preferences and data", "Sync"] },
  ].find(group => group.names.includes(sectionName));
  const mainNavigation = page.getByRole("navigation", { name: "Main navigation", includeHidden: true });
  const destination = mainNavigation.getByRole("button", { name: section?.destination ?? name, exact: true, includeHidden: true });
  const activate = (button: typeof destination) => method === "keyboard" ? button.press("Enter") : button.click();

  await expect(mainNavigation).toBeAttached();
  if (!section || await destination.getAttribute("aria-current") !== "page") {
    if (!await mainNavigation.isVisible()) await activate(page.getByRole("button", { name: "Menu", exact: true }));
    await activate(destination);
  }
  if (section) {
    const navigation = page.getByRole("navigation", { name: section.label });
    await activate(navigation.getByRole("button", { name: sectionName, exact: true }));
  }
  if (quoteTool) await activate(page.getByRole("main").getByRole("button", { name, exact: true }));
  if (csvImport) await activate(page.getByRole("region", { name: "Backup and restore" }).getByRole("button", { name, exact: true }));
}

async function waitForWorkspace(page: Page) {
 const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
 const workspace = page.locator('.app-interactions');
 await expect.poll(async () => await unlock.isVisible() || await workspace.isVisible()).toBe(true);
 if (await unlock.isVisible()) await unlockApp(page);
 await expect(workspace).toBeVisible();
}
export async function confirmPin(page:Page) {
 const dialog=page.getByRole('dialog',{name:'Confirm with your PIN'});await expect(dialog).toBeVisible();
 await dialog.getByLabel('App PIN',{exact:true}).fill('123456');await dialog.getByRole('button',{name:'Confirm action',exact:true}).click();
 await expect(dialog).toBeHidden();
}

export async function seed(request: APIRequestContext, suffix: string) {
  const a = await (
    await request.post("/api/accounts", {
      data: { name: "Broker " + suffix, institution: "Bank", kind: "broker" },
    })
  ).json();
  const i = await (
    await request.post("/api/instruments", {
      data: {
        name: "ETF " + suffix,
        isin: "ISIN-" + suffix,
        assetType: "etf",
        quotation: "per-unit",
      },
    })
  ).json();
  return { a, i };
}
export async function pick(page: Page, label: string, value: string) {
  const input = page.getByRole("combobox", { name: label, exact: true });
  await input.fill(value);
  await expect(
    page
      .getByRole("listbox", { name: label + " matches" })
      .getByRole("option")
      .first(),
  ).toBeVisible();
  await input.press("ArrowDown");
  await input.press("Enter");
}
export async function fillTransaction(page: Page, a: string, i: string) {
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Saved transactions table controls", exact: true })).toBeVisible();
  const add = page.getByRole("button", { name: "Add transaction", exact: true });
  if (await add.isVisible()) await add.click();
  await page.getByLabel("Date", { exact: true }).fill("01/01/2024");
  await pick(page, "Account", a);
  await pick(page, "Instrument", i);
  await page.getByLabel("Quantity or nominal amount").fill("10");
  await page.getByLabel("Quote", { exact: true }).fill("5");
  await page.getByLabel("Fee", { exact: true }).fill("7");
  const optional = page.getByText("Reference and note (optional)", { exact: true });
  if (await optional.isVisible() && !(await page.getByLabel("Note", { exact: true }).isVisible())) await optional.click();
}
