import { test, expect } from "./fixtures.ts";
import { openApp, openDestination, reloadApp } from "./helpers.ts";

test("track statements, update values and remember separate pension choices", async ({
  page,
}) => {
  await openApp(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const choice = page.getByRole("checkbox", { name: "Include pension funds" });
  await openDestination(page, "Records");
  await button("Pension funds").click();
  await button("Add pension fund").click();
  await page.getByLabel("Name", { exact: true }).fill("Arbor");
  await button("Save").click();
  await button("Add snapshot").click();
  const form = page.locator(".pension-page form");
  await form
    .getByRole("textbox", { name: "Date", exact: true })
    .fill("2025-01-01");
  await form.getByLabel(/Total contributions/).fill("20000");
  await form.getByLabel(/Fund value/).fill("18000");
  await form.getByLabel(/Total withdrawals/).fill("5000");
  await button("Save").click();
  await expect(
    page.getByRole("table", { name: "Pension snapshots" }),
  ).toContainText("15.00%");
  await openDestination(page, "Overview");
  await expect(page.getByText("Excluded from total")).toBeVisible();
  await choice.check();
  await expect(page.locator(".overview-amount")).toContainText("18,000.00");
  await button("Update values").click();
  await button("Add snapshot").click();
  await expect(form.getByLabel(/Total contributions/)).toHaveValue("20000");
  await expect(form.getByLabel(/Fund value/)).toHaveValue("");
  await form.getByLabel(/Fund value/).fill("19000");
  await button("Save").click();
  await expect(page.getByText(/Snapshot saved/)).toBeVisible();
  await openDestination(page, "Reports");
  await expect(choice).not.toBeChecked();
  await choice.check();
  await expect(page.getByTestId("report-ending-value")).toContainText(
    "19,000.00",
  );
  await choice.uncheck();
  await reloadApp(page);
  await expect(choice).toBeChecked();
  await openDestination(page, "Records");
  await button("Pension funds").click();
  await page.locator(".pension-row button").click();
  await expect(page.locator(".pension-chart")).toBeVisible();
  await button("Close fund").click();
  await form.getByLabel(/Final withdrawal/).fill("19000");
  await form.getByRole("button", { name: "Close fund" }).click();
  await expect(button("Reopen fund")).toBeVisible();
  await expect(page.locator(".pension-page tbody tr").first()).toContainText(
    "24,000.00",
  );
  await button("Reopen fund").click();
  await expect(button("Add snapshot")).toBeVisible();
});
test("edit metadata and correct cumulative amounts only after confirmation", async ({
  page,
  request,
}) => {
  const created = await request.post("/api/pensions", {
    data: { kind: "fund", name: "Plan" },
  });
  const { id } = await created.json();
  for (const date of ["2024-01-01", "2024-02-01"]) {
    const response = await request.post("/api/pensions", {
      data: {
        kind: "save",
        id,
        snapshot: {
          date,
          contributions: "100",
          value: "101",
          withdrawals: "4",
        },
      },
    });
    expect(response.ok()).toBe(true);
  }
  await openApp(page);
  await openDestination(page, "Pension funds");
  const area = page.locator(".pension-page");
  const button = (name: string) =>
    area.getByRole("button", { name, exact: true });
  await area.locator(".pension-row button").click();
  await button("Edit fund").click();
  await area.getByLabel("Name", { exact: true }).fill("Renamed");
  await button("Save").click();
  await expect(area.getByRole("heading", { name: "Renamed" })).toBeVisible();
  await button("Edit").first().click();
  await area.getByLabel(/Total contributions/).fill("90");
  page.once("dialog", (dialog) => dialog.dismiss());
  await button("Save").click();
  await expect(button("Save")).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await button("Save").click();
  await expect(area.locator("tbody tr").first()).toContainText("90.00");
  page.once("dialog", (dialog) => dialog.accept());
  await button("Delete").first().click();
  await expect(area.locator("tbody tr")).toHaveCount(1);
});
