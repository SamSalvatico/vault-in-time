import { test, expect } from "./fixtures.ts";
import { openApp, seed, fillTransaction } from "./helpers.ts";
async function delay(page: import("@playwright/test").Page, path: string) {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const started = new Promise<void>((r) => {
    arrived = r;
  });
  await page.route("**" + path, async (route) => {
    if (route.request().method() === "POST") {
      arrived();
      await gate;
    }
    await route.continue();
  });
  return { release, started };
}
test("pending row save blocks navigation and leaves no saved row ready to resubmit", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "pending-nav");
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await fillTransaction(page, a.name, i.name);
  const pending = await delay(page, "/api/transactions");
  try {
    await page.getByLabel("Note", { exact: true }).press("Enter");
    await pending.started;
    await expect(
      page.getByRole("button", { name: "Price history", exact: true }),
    ).toBeDisabled();
  } finally {
    pending.release();
  }
  await expect(page.getByRole("status")).toContainText("Saved");
  await page.getByRole("button", { name: "Price history", exact: true }).click();
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue("");
  expect(
    (await (await request.get("/api/transactions?accountId=" + a.id)).json())
      .length,
  ).toBe(1);
});
test("pending row save protects fields, row actions and the new-row shortcut", async ({
  page,
  request,
}) => {
  const { a, i } = await seed(request, "pending-fields");
  await openApp(page);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await fillTransaction(page, a.name, i.name);
  const pending = await delay(page, "/api/transactions");
  try {
    await page.getByLabel("Note", { exact: true }).press("Enter");
    await pending.started;
    await expect(page.getByLabel("Note", { exact: true })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "New row · Alt+N", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Alt+n");
    await expect(page.getByLabel("Quantity or nominal amount")).toHaveValue(
      "10",
    );
  } finally {
    pending.release();
  }
  await expect(page.getByRole("status")).toContainText("Saved");
  await expect(page.getByRole("button", { name: "Add transaction", exact: true })).toBeFocused();
});
test("pending account save protects the form and navigation", async ({
  page,
  request,
}) => {
  await seed(request, "pending-account");
  await openApp(page);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await page.getByLabel("Account name").fill("Pending metadata");
  await page.getByLabel("Institution").fill("Bank");
  const pending = await delay(page, "/api/accounts");
  try {
    await page
      .getByRole("button", { name: "Save account", exact: true })
      .click();
    await pending.started;
    await expect(page.getByLabel("Account name")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Instruments", exact: true })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Transactions", exact: true }),
    ).toBeDisabled();
  } finally {
    pending.release();
  }
  await expect(page.getByRole("status")).toContainText("Saved account");
});
test("pending batch save protects pasted source, cells and navigation", async ({
  page,
  request,
}) => {
  const { a } = await seed(request, "pending-paste");
  await openApp(page);
  await page
    .getByRole("button", { name: "Cash snapshots", exact: true })
    .click();
  await page.getByRole("button", { name: "Paste rows", exact: true }).click();
  await page.getByLabel("Spreadsheet rows").fill(`2024-01-01\t${a.id}\t100`);
  await page.getByRole("button", { name: "Preview rows", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save batch", exact: true }),
  ).toBeEnabled();
  const pending = await delay(page, "/api/batches");
  try {
    await page.getByRole("button", { name: "Save batch", exact: true }).click();
    await pending.started;
    await expect(page.getByLabel("Spreadsheet rows")).toBeDisabled();
    await expect(
      page.getByLabel("Row 1 Balance", { exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Transactions", exact: true }),
    ).toBeDisabled();
  } finally {
    pending.release();
  }
  await expect(page.getByTestId("paste-status")).toContainText("Saved 1");
});
test("changing pasted source requires a fresh preview and drafts survive other paste views", async ({
  page,
  request,
}) => {
  const { a } = await seed(request, "paste-source");
  await openApp(page);
  await page
    .getByRole("button", { name: "Cash snapshots", exact: true })
    .click();
  await page.getByRole("button", { name: "Paste rows", exact: true }).click();
  const source = page.getByLabel("Spreadsheet rows");
  await source.fill(`2024-01-01\t${a.id}\t100`);
  await page.getByRole("button", { name: "Preview rows", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save batch", exact: true }),
  ).toBeEnabled();
  await source.fill(`2024-01-02\t${a.id}\t200`);
  await expect(page.getByRole("table", { name: "Paste preview" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Review changes", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByRole("button", { name: "Paste rows", exact: true }).click();
  await page
    .getByLabel("Spreadsheet rows")
    .filter({ visible: true })
    .fill("another unsaved draft");
  await page
    .getByRole("button", { name: "Cash snapshots", exact: true })
    .click();
  await expect(
    page.getByLabel("Spreadsheet rows").filter({ visible: true }),
  ).toHaveValue(`2024-01-02\t${a.id}\t200`);
  await page
    .getByRole("button", { name: "Preview rows", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("button", { name: "Save batch", exact: true })
    .filter({ visible: true })
    .click();
  await expect(
    page.getByTestId("paste-status").filter({ visible: true }),
  ).toContainText("Saved 1");
  const records = await (
    await request.get("/api/cash?accountId=" + a.id)
  ).json();
  expect(records.map((r: any) => [r.date, r.balance])).toEqual([
    ["2024-01-02", "200"],
  ]);
});
