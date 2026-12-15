import { openDestination, openApp, reloadApp } from "./helpers.ts";
import { test, expect } from "./fixtures.ts";

async function seedPlanning(request: any, suffix: string, exposure = "equity") {
  const account = await (await request.post("/api/accounts", { data: { name: `Planning broker ${suffix}`, institution: "Bank", kind: "broker" } })).json();
  const instrument = await (await request.post("/api/instruments", { data: { name: `Planning holding ${suffix}`, assetType: "etf", quotation: "per-unit", exposure } })).json();
  expect((await request.post("/api/transactions", { data: { accountId: account.id, instrumentId: instrument.id, date: "2024-01-01", action: "buy", quantity: "10", quote: "100", fee: "0" } })).ok()).toBeTruthy();
  return { account, instrument };
}
const planning = async (page: any) => {
  await openApp(page, "/?view=planning");
  await expect(page.getByRole("heading", { name: "Planning", exact: true })).toBeVisible();
};

test("saved targets drive before/after budgets independently of reports and survive reload", async ({ page, request }) => {
  const { account } = await seedPlanning(request, "workflow");
  await planning(page);
  const settings = page.locator("details[data-planning=settings]");
  if (!(await settings.getAttribute("open") !== null)) await settings.locator("summary").click();
  for (const box of await settings.getByRole("checkbox").all()) await box.uncheck();
  await page.getByLabel(account.name, { exact: true }).check();
  for (const name of ["Unspecified", "Money market", "Mixed", "Other", "Corporate bonds"]) await page.getByLabel(`${name} target (%)`, { exact: true }).fill("0");
  await page.getByLabel("Equity target (%)", { exact: true }).fill("50");
  await page.getByLabel("Government bonds target (%)", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Save targets and accounts" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved targets" })).toContainText("Saved targets and account scope");
  await page.getByLabel("Valuation date").fill("02/01/2024");
  await page.getByLabel("Contribution (EUR)", { exact: true }).fill("1000");
  await page.getByRole("button", { name: "Update plan" }).click();
  const table = page.getByRole("table", { name: "Allocation comparison" });
  await expect(table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Government bonds", exact: true }) })).toContainText("1,000.00");
  await expect(page.getByTestId("planning-scope")).toContainText(account.name);
  await expect(page.getByTestId("planning-result")).toContainText("02/01/2024");
  await expect(page.getByTestId("planning-result")).toContainText("2,000.00 EUR");
  await page.screenshot({ path: test.info().outputPath("planning-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("planning-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  const comparison = page.getByRole("region", { name: "Allocation comparison", exact: true });
  await expect(comparison).toHaveAttribute("tabindex", "0");
  await comparison.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => comparison.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await expect(comparison.getByRole("columnheader", { name: "Deviation pp" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await settings.locator("summary").click();
  await page.getByLabel("Equity target (%)", { exact: true }).fill("49.99");
  await page.getByRole("button", { name: "Save targets and accounts" }).click();
  await expect(page.getByRole("alert")).toContainText("exactly 100%");
  await expect(page.getByLabel("Equity target (%)", { exact: true })).toHaveValue("49.99");
  expect((await (await request.get("/api/planning")).json()).targets.equity).toBe("50");
  await openDestination(page, "Reports");
  await page.getByLabel("Report account").selectOption(account.id);
  await page.getByLabel("Include cash").uncheck();
  await openApp(page, "/?view=planning");
  await expect(page.getByTestId("planning-scope")).toContainText(account.name);
  await reloadApp(page);
  await page.locator("details[data-planning=settings] > summary").click();
  await expect(page.getByLabel("Equity target (%)", { exact: true })).toHaveValue("50");
  await expect(page.getByLabel(account.name, { exact: true })).toBeChecked();
  await expect(page.getByLabel("Contribution (EUR)", { exact: true })).toHaveValue("0");
});

test("missing prices block recommendations while targets remain editable; older prices show source dates", async ({ page, request }) => {
  const { account, instrument } = await seedPlanning(request, "missing", "unspecified");
  await request.put("/api/planning", { data: { accountIds: [account.id], targets: { equity: "100" } } });
  expect((await request.delete(`/api/prices/${instrument.id}/2024-01-01`)).ok()).toBeTruthy();
  await planning(page);
  await expect(page.getByTestId("planning-result")).toContainText("Missing price:");
  await expect(page.getByRole("table", { name: "Allocation comparison" })).toContainText("Unavailable");
  await expect(page.getByText("Review Unspecified holdings")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("planning-missing.png"), fullPage: true });
  await page.locator("details[data-planning=settings] > summary").click();
  await page.getByRole("button", { name: "Save targets and accounts" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved targets" })).toContainText("Saved targets");
  await request.post("/api/prices", { data: { instrumentId: instrument.id, date: "2024-01-01", quote: "100" } });
  await page.getByLabel("Valuation date").fill("04/01/2024");
  await page.getByRole("button", { name: "Update plan" }).click();
  await expect(page.getByTestId("planning-result")).toContainText("04/01/2024");
  await expect(page.getByTestId("planning-result")).not.toContainText("Older prices are carried forward");
  await page.getByLabel("Valuation date").fill("10/01/2024");
  await page.getByRole("button", { name: "Update plan" }).click();
  await expect(page.getByTestId("planning-result")).toContainText("Older prices are carried forward");
  await page.getByRole("button", { name: "Show price sources" }).click();
  await expect(page.getByRole("table", { name: "Planning price sources" })).toContainText("01/01/2024");
  await expect(page.getByRole("table", { name: "Planning price sources" })).toContainText("Stale");
  await page.screenshot({ path: test.info().outputPath("planning-warning.png"), fullPage: true });
});

test("zero portfolio, invalid contribution and retry preserve the user inputs", async ({ page, request }) => {
  const account = await (await request.post("/api/accounts", { data: { name: "Planning zero broker", institution: "Bank", kind: "broker" } })).json();
  await request.put("/api/planning", { data: { accountIds: [account.id], targets: { equity: "50", "government-bonds": "50" } } });
  await planning(page);
  await expect(page.getByTestId("planning-result")).toContainText("Weights are unavailable when their investment total is zero");
  await page.getByLabel("Contribution (EUR)", { exact: true }).fill("0.001");
  await page.getByRole("button", { name: "Update plan" }).click();
  await expect(page.getByRole("alert")).toContainText("two decimal places");
  await expect(page.getByLabel("Contribution (EUR)", { exact: true })).toHaveValue("0.001");
  await page.getByLabel("Contribution (EUR)", { exact: true }).fill("0.01");
  await page.getByRole("button", { name: "Update plan" }).click();
  const row = page.getByRole("table", { name: "Allocation comparison" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Equity", exact: true }) });
  await expect(row).toContainText("0.01");
  await page.route("**/api/planning/simulate", route => route.abort());
  await page.getByRole("button", { name: "Update plan" }).click();
  await expect(page.getByRole("alert")).toContainText("Could not reach");
  await page.screenshot({ path: test.info().outputPath("planning-error.png"), fullPage: true });
  await expect(page.getByLabel("Contribution (EUR)", { exact: true })).toHaveValue("0.01");
  await page.unroute("**/api/planning/simulate");
  await page.getByRole("button", { name: "Update plan" }).click();
  await expect(page.getByTestId("planning-result")).toContainText("0.01 EUR");
});

test("empty and loading settings have clear states and a working retry", async ({ page, request }) => {
  await planning(page);
  await expect(page.getByText("Save target percentages and select accounts to start planning.")).toBeVisible();
  await expect(page.locator("details[data-planning=settings]")).toHaveAttribute("open", "");
  await page.screenshot({ path: test.info().outputPath("planning-empty.png"), fullPage: true });
  const { account } = await seedPlanning(request, "loading-retry");
  expect((await request.put("/api/planning", {
    data: { accountIds: [account.id], targets: { equity: "100" } },
  })).ok()).toBeTruthy();
  let finish: () => void = () => {};
  const gate = new Promise<void>(resolve => finish = resolve);
  await page.route("**/api/planning", async route => { await gate; await route.continue(); });
  await reloadApp(page);
  await expect(page.getByRole("status")).toContainText("Loading target settings");
  await page.screenshot({ path: test.info().outputPath("planning-loading.png"), fullPage: true });
  finish();
  await expect(page.getByRole("button", { name: "Update plan" })).toBeVisible();
  await page.unroute("**/api/planning");
  await page.route("**/api/planning", route => route.abort());
  await reloadApp(page);
  await expect(page.getByRole("alert")).toContainText("Could not reach");
  await page.unroute("**/api/planning");
  await page.getByRole("button", { name: "Retry target settings" }).click();
  await expect(page.getByRole("button", { name: "Update plan" })).toBeVisible();
});

test("an unavailable saved account requires explicit scope review", async ({ page, request }) => {
  const { account } = await seedPlanning(request, "scope-review");
  const unavailable = await (await request.post("/api/accounts", { data: { name: "Removed planning account", institution: "Bank", kind: "bank" } })).json();
  await request.put("/api/planning", { data: { accountIds: [account.id, unavailable.id], targets: { equity: "100" } } });
  expect((await request.delete(`/api/accounts/${unavailable.id}`)).ok()).toBeTruthy();
  await planning(page);
  await expect(page.getByTestId("planning-result")).toContainText("A saved account is unavailable");
  await expect(page.getByTestId("planning-scope")).toContainText(unavailable.id);
  await page.locator("details[data-planning=settings] > summary").click();
  await page.getByRole("checkbox", { name: /Unavailable account/ }).click();
  await expect(page.getByRole("checkbox", { name: /Unavailable account/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Save targets and accounts" }).click();
  await expect(page.getByTestId("planning-result")).toContainText("1,000.00 EUR");
  expect((await (await request.get("/api/planning")).json()).accountIds).toEqual([account.id]);
});

test("a delayed target save locks navigation until the saved scope and results update", async ({ page, request }) => {
  const original = await seedPlanning(request, "pending-original");
  const replacement = await seedPlanning(request, "pending-replacement");
  await request.put("/api/planning", { data: { accountIds: [original.account.id], targets: { equity: "100" } } });
  await planning(page);
  await expect(page.getByTestId("planning-scope")).toContainText(original.account.name);
  await page.locator("details[data-planning=settings] > summary").click();
  await page.getByLabel(original.account.name, { exact: true }).uncheck();
  await page.getByLabel(replacement.account.name, { exact: true }).check();
  await page.getByLabel("Equity target (%)", { exact: true }).fill("50");
  await page.getByLabel("Government bonds target (%)", { exact: true }).fill("50");
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { arrived = resolve; });
  await page.route("**/api/planning", async route => {
    if (route.request().method() === "PUT") { arrived(); await gate; }
    await route.continue();
  });
  try {
    await page.getByRole("button", { name: "Save targets and accounts" }).click();
    await started;
    await expect(page.getByRole("button", { name: "Reports", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Records", exact: true })).toBeDisabled();
    await expect(page.getByLabel("Equity target (%)", { exact: true })).toBeDisabled();
    await page.screenshot({ path: test.info().outputPath("planning-pending-desktop.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await expect(page.getByRole("button", { name: "Reports", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Records", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.screenshot({ path: test.info().outputPath("planning-pending-mobile.png"), fullPage: true });
  } finally { release(); }
  await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reports", exact: true })).toBeEnabled();
  await expect(page.getByRole("status").filter({ hasText: "Saved targets" })).toBeVisible();
  await expect(page.getByTestId("planning-scope")).toContainText(replacement.account.name);
  await expect(page.getByTestId("planning-scope")).not.toContainText(original.account.name);
  await openDestination(page, "Reports");
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await openApp(page, "/?view=planning");
  await expect(page.getByTestId("planning-scope")).toContainText(replacement.account.name);
  await expect(page.getByRole("table", { name: "Allocation comparison" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Government bonds", exact: true }) })).toContainText("50.00");
  expect((await (await request.get("/api/planning")).json()).accountIds).toEqual([replacement.account.id]);
});
