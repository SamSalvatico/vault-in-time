import { test, expect } from "./fixtures.ts";
import { openApp, seed } from "./helpers.ts";
async function paste(page: import("@playwright/test").Page, text: string) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.getByLabel("Spreadsheet rows").focus();
  await page.keyboard.press("ControlOrMeta+V");
  await page
    .getByRole("button", { name: "Preview rows", exact: true })
    .press("Enter");
}
test("spreadsheet paste corrects a row, reviews duplicates and saves atomically once", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "paste");
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page
    .getByRole("button", { name: "Paste rows", exact: true })
    .press("Enter");
  const text = `01/01/2024\t${a.name}\t${i.isin}\tbuy\t10\t5\t7\n2024-01-01\t\t\tbuy\t10\t5\t7\n31/02/2024\t\t\tsell\t5\t8\t0`;
  await paste(page, text);
  await expect(page.getByTestId("paste-errors")).toContainText("Row 3");
  expect(
    (await (await request.get("/api/transactions?accountId=" + a.id)).json())
      .length,
  ).toBe(0);
  await page.getByLabel("Row 3 Date", { exact: true }).fill("01/03/2024");
  await page.getByRole("button", { name: "Review changes" }).press("Enter");
  await expect(
    page.getByText("Potential duplicate", { exact: false }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /Keep duplicate/ }).check();
  await page.route("**/api/batches", async (route) => {
    await new Promise((r) => setTimeout(r, 250));
    await route.continue();
  });
  await page
    .getByRole("button", { name: "Save batch", exact: true })
    .press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("paste-status")).toContainText("Saved 3");
  const records = await (
    await request.get("/api/transactions?accountId=" + a.id)
  ).json();
  expect(records.length).toBe(3);
  expect(records.slice(0, 2).map((r: any) => r.withinDayOrder)).toEqual([1, 2]);
  const report = await (
    await request.get(
      "/api/reports/holdings?date=2024-03-01&includeCash=false&accountIds=" +
        a.id,
    )
  ).json();
  expect(report.holdings[0].remainingCost).toBe("85.5");
});
test("price and cash paste preserve drafts when a collision appears after review", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "paste-collision");
  await openApp(page);
  await page.getByRole("button", { name: "Price history", exact: true }).click();
  await page.getByRole("button", { name: "Paste rows", exact: true }).click();
  await paste(page, `2024-01-01\t${i.id}\t8,50`);
  await expect(
    page.getByRole("button", { name: "Save batch", exact: true }),
  ).toBeEnabled();
  await request.post("/api/prices", {
    data: { instrumentId: i.id, date: "2024-01-01", quote: "9" },
  });
  await page
    .getByRole("button", { name: "Save batch", exact: true })
    .press("Enter");
  await expect(page.getByTestId("paste-errors")).toContainText(
    "already exists",
  );
  await expect(page.getByLabel("Row 1 Quote", { exact: true })).toHaveValue(
    "8,50",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Close paste preview" }).click();
  await page
    .getByRole("button", { name: "Cash snapshots", exact: true })
    .click();
  await page.getByRole("button", { name: "Paste rows", exact: true }).click();
  await paste(page, `01/01/2024\t${a.id}\t0\n02/01/2024\t\t-5,00`);
  await page
    .getByRole("button", { name: "Save batch", exact: true })
    .press("Enter");
  await expect(page.getByTestId("paste-status")).toContainText("Saved 2");
  expect(
    (await (await request.get("/api/cash?accountId=" + a.id)).json()).length,
  ).toBe(2);
});
test("unknown mappings stay editable and historical changes after preview reject the whole batch", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "paste-history");
  const buy = await (
    await request.post("/api/transactions", {
      data: {
        date: "2024-01-01",
        accountId: a.id,
        instrumentId: i.id,
        action: "buy",
        quantity: "10",
        quote: "5",
        fee: "0",
      },
    })
  ).json();
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("button", { name: "Paste rows", exact: true }).click();
  await paste(page, `2024-02-01\t${a.id}\tUnknown\tsell\t5\t8\t0`);
  await expect(page.getByTestId("paste-errors")).toContainText("instrument");
  const mapping = page.getByRole("combobox", {
    name: "Row 1 Instrument",
    exact: true,
  });
  await mapping.fill(i.isin);
  await mapping.press("Enter");
  await page.getByRole("button", { name: "Review changes" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Save batch", exact: true }),
  ).toBeEnabled();
  await request.patch("/api/transactions/" + buy.id, {
    data: { quantity: "2" },
  });
  await page
    .getByRole("button", { name: "Save batch", exact: true })
    .press("Enter");
  await expect(page.getByTestId("paste-errors")).toContainText("exceeds");
  await expect(
    page.getByLabel("Row 1 Quantity or nominal amount", { exact: true }),
  ).toHaveValue("5");
  expect(
    (await (await request.get("/api/transactions?accountId=" + a.id)).json())
      .length,
  ).toBe(1);
});
