import { test, expect } from "./fixtures.ts";
import { openApp, seed, unlockApp } from "./helpers.ts";

const createdRecords: string[] = [];

test.afterEach(async ({ request }) => {
  for (const path of createdRecords.splice(0).reverse()) {
    await expect(await request.delete(path)).toBeOK();
  }
});

test("the browser loads the local typefaces for headings, controls, dates, and figures", async ({ page, request, baseURL }) => {
  const accountResponse = await request.post("/api/accounts", {
    data: { name: "Typography bank", institution: "Example bank", kind: "bank" },
  });
  expect(accountResponse.status()).toBe(201);
  const account = await accountResponse.json();
  createdRecords.push(`/api/accounts/${account.id}`);
  const date = "2024-06-01";
  const balanceResponse = await request.post("/api/cash", {
    data: { accountId: account.id, date, balance: "100.50" },
  });
  expect(balanceResponse.status()).toBe(201);
  createdRecords.push(`/api/cash/${account.id}/${date}`);

  const fontOrigins = new Set<string>();
  page.on("request", request => {
    if (request.resourceType() === "font") fontOrigins.add(new URL(request.url()).origin);
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Unlock Vault In Time" })).toHaveCSS("font-family", /^"Bricolage Grotesque"/);
  await expect(page.getByRole("button", { name: "Unlock", exact: true })).toHaveCSS("font-family", /^Commissioner/);
  await expect(page.getByLabel("PIN", { exact: true })).toHaveCSS("font-family", /^"Spline Sans Mono"/);

  await unlockApp(page);
  await expect(page.getByRole("textbox", { name: "Valuation date", exact: true })).toHaveCSS("font-family", /^"Spline Sans Mono"/);
  const valuation = page.getByRole("region", { name: "Tracked financial assets" });
  await expect(valuation.locator("time").first()).toHaveCSS("font-family", /^"Spline Sans Mono"/);
  await expect(valuation.locator("dd")).toHaveCSS("font-family", /^"Spline Sans Mono"/);

  const loadedFamilies = await page.evaluate(async () => {
    const fonts = await document.fonts.ready;
    return [...fonts].filter(font => font.status === "loaded").map(font => font.family.replaceAll('"', ""));
  });
  expect(loadedFamilies).toEqual(expect.arrayContaining(["Bricolage Grotesque", "Commissioner", "Spline Sans Mono"]));
  expect([...fontOrigins]).toEqual([new URL(baseURL!).origin]);
});

test("investment income uses the local figures face for saved dates and amounts", async ({ page, request }) => {
  const { a, i } = await seed(request, "type specimen");
  createdRecords.push(`/api/accounts/${a.id}`, `/api/instruments/${i.id}`);
  const paymentResponse = await request.post("/api/income", {
    data: { accountId: a.id, instrumentId: i.id, date: "2024-06-01", amount: "12.50", paymentType: "dividend" },
  });
  expect(paymentResponse.status()).toBe(201);
  const payment = await paymentResponse.json();
  createdRecords.push(`/api/income/${payment.id}`);

  await openApp(page);
  await page.getByRole("button", { name: "Records", exact: true }).click();
  await page.getByRole("button", { name: "Investment income", exact: true }).click();
  const row = page.getByRole("table", { name: "Income payments" }).getByRole("row").filter({ hasText: i.name });
  await expect(row.getByText("01/06/2024", { exact: true })).toHaveCSS("font-family", /^"Spline Sans Mono"/);
  await expect(row.getByRole("cell", { name: "12.50 EUR", exact: true })).toHaveCSS("font-family", /^"Spline Sans Mono"/);
});
