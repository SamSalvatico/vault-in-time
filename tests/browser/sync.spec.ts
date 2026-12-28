import { openDestination, openApp, reloadApp, confirmPin, unlockApp } from "./helpers.ts";
import { test, expect, type Page } from "./fixtures.ts";
import { randomUUID } from "node:crypto";
import { openDatabase } from "@financial-life/data/node/db";
import { putProperty } from "../../packages/sync/src/replica-support.ts";
const base = {
  automaticSync: true,
  canAutoSync: false,
  canAutoSyncOnOpen: false,
  pendingRevision: 0,
  automaticSyncError: null,
  enrolled: false,
  blocked: false,
  phase: "not-connected",
  message: "Financial synchronization is not connected",
  lastSyncAt: null,
  lastError: null,
  pendingChanges: 0,
  pendingUploads: 0,
  connection: null,
  details: null,
  frontier: [],
};
const connection = {
  version: 1,
  datasetId: "fictional-dataset",
  folderId: "fictional-folder",
  webClientId: "123-fictional.apps.googleusercontent.com",
};
const syncCode = "FL1.fictional-sync-code-12345678";
const record = { table: "accounts", key: ["fictional-account"] };
const versions = [
  {
    batchId: "a".repeat(64),
    rows: [
      {
        id: "fictional-account",
        name: "Desktop version",
        institution: "Bank",
        kind: "broker",
        holds_cash: 1,
        tracking_start: null,
        tracking_end: null,
      },
    ],
  },
  { batchId: "b".repeat(64), rows: null },
];
async function setup(
  page: Page,
  state: Record<string, unknown>,
  handler?: (action: string, body: any) => unknown,
) {
  let googleConnected = typeof state.accountEmail === "string";
  await page.route("**/api/sync/**", async (route) => {
    const action = new URL(route.request().url()).pathname.replace(
      "/api/sync/",
      "",
    );
    let result: unknown;
    if (action === "status") result = state;
    else if (action === "account") result = { connected: googleConnected, email: state.accountEmail ?? null };
    else if (action === "recoveries") result = [];
    else if (action === "resolution")
      result = {
        token: "frontier-a",
        kind: "records",
        blocked: true,
        conflicts: [{ record, versions }],
        records: { local: {}, observed: [] },
        message: "Concurrent financial record changes",
      };
    else {
      if (["join/confirm", "replacement/confirm", "reveal-code"].includes(action)) {
        expect(route.request().headers()["x-app-pin"]).toBe("123456");
      }
      result = await handler?.(action, route.request().postDataJSON());
      if (action === "sign-in" && (result as { connected?: boolean } | undefined)?.connected) googleConnected = true;
      if (action === "sign-out" && !(result instanceof Error)) googleConnected = false;
    }
    if (result instanceof Error)
      await route.fulfill({
        status: 409,
        json: { code: "sync_failed", errors: [{ message: result.message }] },
      });
    else await route.fulfill({ json: result ?? {} });
  });
  await openApp(page);
  const menu = page.getByRole("button", { name: "Menu", exact: true, includeHidden: true });
  await expect(menu).toBeAttached();
  if (await menu.isVisible()) await menu.click();
  await openDestination(page, "Sync");
}
test("Google Drive sync links to the privacy policy before sign-in", async ({ page }) => {
  await setup(page, base);
  const policy = page.getByRole("link", { name: "Privacy Policy" });
  await expect(policy).toBeVisible();
  await expect(policy).toHaveAttribute("href", "https://samsalvatico.github.io/vault-in-time/docs/privacy/");
});

test("the web Sync setting persists and pending changes exchange from another page", async ({ page }) => {
  const state = { ...base, enrolled: true, connection };
  let exchanges = 0;
  await setup(page, state, (action, body) => {
    if (action === "automatic-setting") state.automaticSync = body.enabled;
    if (action === "automatic-exchange") {
      exchanges++;
      state.canAutoSync = false;
      state.pendingChanges = 0;
    }
    return state;
  });
  const automatic = page.getByRole("checkbox", { name: "Automatic sync" });
  await expect(automatic).toBeChecked();
  await automatic.uncheck();
  await expect(automatic).toBeEnabled();
  await reloadApp(page);
  await openDestination(page, "Sync");
  await expect(automatic).not.toBeChecked();
  await automatic.check();
  await expect(automatic).toBeEnabled();
  await openDestination(page, "Reports");
  state.pendingChanges = 1;
  state.canAutoSync = true;
  await expect.poll(() => exchanges, { timeout: 12000 }).toBe(1);
});
test("manual progress follows navigation and a successful exchange confirms once", async ({ page }) => {
  const state = { ...base, enrolled: true, connection, phase: "up-to-date" };
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  let count = 0;
  await setup(page, state, async action => {
    if (action === "now") {
      count++;
      await gate;
      return { action: "synced", status: state };
    }
  });
  const button = page.getByRole("button", { name: "Sync now", exact: true });
  await button.click();
  const running = page.getByRole("button", { name: "Syncing…", exact: true });
  await expect(running).toBeDisabled();
  await openDestination(page, "Overview");
  await page.screenshot({ path: test.info().outputPath("sync-activity.png") });
  await running.click();
  await expect(running).toBeDisabled();
  const sidebar = page.locator(".app-sidebar");
  const original = await sidebar.boundingBox();
  finish();
  const confirmation = page.getByText("Sync complete", { exact: true });
  await expect(confirmation).toBeVisible();
  expect(await sidebar.boundingBox()).toEqual(original);
  await page.screenshot({ path: test.info().outputPath("sync-complete.png") });
  await expect(button).toBeEnabled();
  expect(count).toBe(1);
  await expect(confirmation).toHaveCount(0, { timeout: 7000 });
});

test("automatic sync is visible on compact screens and silent when nothing changed", async ({ page }) => {
  const state = { ...base, enrolled: true, connection, phase: "up-to-date", canAutoSync: true };
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  await setup(page, state, async action => {
    if (action === "automatic-exchange") {
      state.canAutoSync = false;
      await gate;
      return state;
    }
  });
  await openDestination(page, "Overview");
  await page.setViewportSize({ width: 390, height: 800 });
  const activity = page.getByRole("button", { name: "Syncing…", exact: true });
  await expect(activity).toBeVisible({ timeout: 12000 });
  await page.screenshot({ path: test.info().outputPath("sync-compact.png") });
  await activity.click();
  await expect(activity).toBeDisabled();
  finish();
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
  await expect(page.locator(".app-confirmation")).toHaveCount(0);
});

test("a failed sync stays visible outside Settings until a successful retry", async ({ page }) => {
  const state = { ...base, enrolled: true, connection, phase: "failed" };
  await setup(page, state, action => {
    if (action === "now") {
      state.phase = "up-to-date";
      return { action: "synced", status: state };
    }
  });
  await openDestination(page, "Overview");
  await expect(page.getByText("Sync failed. Open Sync", { exact: false })).toBeVisible();
  await openDestination(page, "Reports");
  await page.getByRole("button", { name: "Open Sync", exact: true }).click();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.locator(".app-confirmation")).toBeVisible();
  await openDestination(page, "Overview");
  await expect(page.getByText("Sync failed. Open Sync", { exact: false })).toHaveCount(0);
});

test("the web app checks Drive on an overdue opening without local changes", async ({ page }) => {
  const state = {
    ...base,
    enrolled: true,
    connection,
    canAutoSyncOnOpen: true,
    lastSyncAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
  };
  const requests: unknown[] = [];
  await setup(page, state, (action, body) => {
    if (action === "automatic-exchange") {
      requests.push(body);
      state.canAutoSyncOnOpen = false;
      state.lastSyncAt = new Date().toISOString();
    }
    return state;
  });
  await expect.poll(() => requests, { timeout: 12000 }).toEqual([{ onOpen: true }]);
});
test("an automatic merge retains a blurred draft in another browser tab and prevents stale saves", async ({ page, context, request, vault }) => {
  expect((await request.post("/api/accounts", {
    data: { name: "Existing synced account", institution: "Bank", kind: "bank" },
  })).ok()).toBeTruthy();
  await openApp(page);
  const other = await context.newPage();
  try {
    await openApp(other);
    await openDestination(other, "Accounts");
    await expect(other.getByRole("group", { name: "Accounts table controls" })).toBeVisible();
    await other.getByRole("button", { name: "Add account", exact: true }).click();
    const name = other.getByLabel("Account name");
    await name.fill("Unsaved bank");
    await other.getByRole("textbox", { name: "Institution", exact: true }).fill("Unsaved institution");
    await other.evaluate(() => (document.activeElement as HTMLElement)?.blur());

    const db = openDatabase(vault.databasePath);
    try {
      const generation = randomUUID();
      db.transaction(() => {
        db.prepare("UPDATE dataset_generation SET generation=?").run(generation);
        putProperty(db, "automaticSyncGeneration", generation);
      }).immediate();
    } finally { db.close(); }
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const reload = other.getByRole("button", { name: "Reload synced data", exact: true });
    await expect(reload).toBeVisible();
    await expect(name).toHaveValue("Unsaved bank");
    await other.getByRole("button", { name: "Save account", exact: true }).click();
    await expect(other.getByText("Reload the synced data before saving. Your draft is still open.")).toBeVisible();
    await expect(name).toHaveValue("Unsaved bank");
    await reload.click();
    await expect(reload).toHaveCount(0);
    await expect(other.locator(".app-confirmation")).toContainText("Data from Google Drive");
    await other.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(other.locator(".app-confirmation")).toHaveCount(0);
  } finally { await other.close(); }
});
test("Sync shows the current Drive account and clears it on sign-out", async ({ page }) => {
  const state = { ...base, accountEmail: "personal@example.com" as string | null };
  await setup(page, state, (action) => {
    if (action === "sign-in") {
      state.accountEmail = "work@example.com";
      return { connected: true };
    }
    if (action === "discover") return new Error("Drive discovery failed");
    if (action === "sign-out") {
      state.accountEmail = null;
      return { connected: false };
    }
  });
  const personal = page.getByText("Signed in as personal@example.com");
  const work = page.getByText("Signed in as work@example.com");
  await expect(personal).toBeVisible();
  await page.getByRole("button", { name: "Switch Google account", exact: true }).click();
  await expect(work).toBeVisible();
  await expect(personal).toHaveCount(0);
  state.accountEmail = null;
  await reloadApp(page);
  await openDestination(page, "Sync");
  await expect(page.getByRole("button", { name: "Switch Google account", exact: true })).toBeVisible();
  await expect(work).toHaveCount(0);
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language" }).selectOption("it");
  await page.getByRole("button", { name: "Sincronizzazione", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cambia l’account Google", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Disconnetti l’account Google", exact: true }).click();
  await expect(page.getByRole("button", { name: "Accedi con Google", exact: true })).toBeVisible();
});

test("Google sign-in discovers an empty Drive and setup starts sync without revealing the code", async ({ page }) => {
  const state = { ...base };
  const calls: string[] = [];
  await setup(page, state, (action) => {
    calls.push(action);
    if (action === "sign-in") return { connected: true };
    if (action === "discover") return { action: "create" };
    if (action === "setup") {
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date" });
      return { action: "synced", status: state };
    }
  });
  const start = page.getByRole("button", { name: "Set up sync", exact: true });
  await expect(start).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  await expect(start).toBeEnabled();
  expect(calls).toEqual(["sign-in", "discover"]);
  await start.click();
  await expect(page.getByRole("dialog", { name: "Confirm with your PIN" })).toBeVisible();
  expect(calls).toEqual(["sign-in", "discover"]);
  await confirmPin(page);
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show Sync code", exact: true })).toBeEnabled();
  await expect(page.locator("[data-private]")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Confirm with your PIN" })).toHaveCount(0);
  expect(calls).toEqual(["sign-in", "discover", "setup"]);
});

test("failed discovery blocks setup until Drive can be checked again", async ({ page }) => {
  let checks = 0;
  await setup(page, { ...base }, (action) => {
    if (action === "sign-in") return { connected: true };
    if (action === "discover") {
      if (++checks === 1) return new Error("Drive is temporarily unavailable");
      return { action: "create" };
    }
  });
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Drive is temporarily unavailable");
  const start = page.getByRole("button", { name: "Set up sync", exact: true });
  await expect(start).toHaveCount(0);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(start).toBeEnabled();
});

test("setup offers code entry when Drive finds a dataset before publication", async ({ page }) => {
  await setup(page, { ...base }, (action) => {
    if (action === "sign-in") return { connected: true };
    if (action === "discover") return { action: "create" };
    if (action === "setup") return { action: "unlock" };
  });
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  await page.getByRole("button", { name: "Set up sync", exact: true }).click();
  await confirmPin(page);
  await expect(page.getByLabel("Sync code", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Set up sync", exact: true })).toHaveCount(0);
});

test("an interrupted first publication retries through Sync now after local enrollment", async ({ page }) => {
  const state = { ...base };
  const calls: string[] = [];
  await setup(page, state, (action) => {
    calls.push(action);
    if (action === "sign-in") return { connected: true };
    if (action === "discover") return { action: "create" };
    if (action === "setup") {
      Object.assign(state, {
        enrolled: true,
        connection,
        phase: "failed",
        message: "First publication failed. Retry Sync now.",
        lastError: "Drive upload interrupted",
        pendingUploads: 1,
      });
      return new Error("Drive upload interrupted");
    }
    if (action === "now") {
      Object.assign(state, { phase: "up-to-date", pendingUploads: 0 });
      return { action: "synced", status: state };
    }
  });
  const sync = page.getByRole("button", { name: "Sync now", exact: true });
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  await page.getByRole("button", { name: "Set up sync", exact: true }).click();
  await confirmPin(page);
  await expect(page.getByRole("alert")).toContainText("Drive upload interrupted");
  await expect(page.getByRole("heading", { name: "Sync failed", exact: true })).toBeVisible();
  await expect(page.locator("[data-private]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set up sync", exact: true })).toHaveCount(0);
  await sync.click();
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  expect(calls).toEqual(["sign-in", "discover", "setup", "now"]);
});
test("conflicts retain failed corrections and permit financial browsing and export", async ({
  page,
}) => {
  await setup(
    page,
    {
      ...base,
      enrolled: true,
      blocked: true,
      phase: "conflict",
      message: "Resolve the complete conflicting records before editing",
      reason: "Concurrent financial record changes",
      connection,
    },
    (action) =>
      action === "resolve"
        ? new Error(
            "The conflict frontier changed. Review current versions again.",
          )
        : {},
  );
  await page.getByRole("button", { name: "Review current conflicts" }).click();
  await expect(
    page.getByText("Desktop version", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText("This version deletes the complete record."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Use version 1 for record 1" })
    .click();
  await page.screenshot({
    path: ".impeccable/review/sync-conflict-desktop.png",
    fullPage: true,
  });
  const draft = page.getByLabel("Complete record corrections (JSON)");
  const value = await draft.inputValue();
  await page
    .getByRole("button", { name: "Validate and save resolution" })
    .click();
  await expect(page.getByRole("alert")).toContainText("frontier changed");
  await expect(draft).toHaveValue(value);
  await openDestination(page, "Accounts");
  await expect(
    page.getByRole("button", { name: /^(?:Add account|Hide account form)$/ }),
  ).toBeDisabled();
  await openDestination(page, "Reports");
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();
  await openDestination(page, "Settings");
  await expect(
    page.getByRole("button", { name: "Download backup", exact: true }),
  ).toBeEnabled();
  await reloadApp(page);
  await openDestination(page, "Sync");
  await expect(
    page.getByRole("heading", { name: "Conflicts need review" }),
  ).toBeVisible();
});
test("joining with local records requires a preview, recovery-copy confirmation and fresh PIN", async ({ page }) => {
  const state = { ...base };
  let applies = 0;
  await setup(page, state, (action, body) => {
    if (action === "sign-in") return { connected: true };
    if (action === "discover") return { action: "unlock" };
    if (action === "join") {
      expect(body).toEqual({ secret: syncCode });
      return { token: "join-preview", replacing: true, counts: { accounts: 2, review_dependencies: 4 } };
    }
    if (action === "cancel") expect(body).toEqual({ token: "join-preview" });
    if (action === "join/confirm") {
      expect(body).toEqual({ token: "join-preview", confirmed: true });
      applies++;
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date", message: "Shared dataset connected" });
      return state;
    }
  });
  const signIn = page.getByRole("button", { name: "Sign in to Google", exact: true });
  const code = page.getByLabel("Sync code", { exact: true });
  const connect = page.getByRole("button", { name: "Connect shared dataset", exact: true });
  const preview = page.getByRole("heading", { name: "Confirm dataset replacement" });
  await signIn.click();
  await code.fill(syncCode);
  await connect.click();
  await expect(preview).toBeVisible();
  await page.getByRole("button", { name: "Cancel replacement", exact: true }).click();
  await expect(preview).toHaveCount(0);
  expect(applies).toBe(0);
  await page.getByRole("button", { name: "Switch Google account", exact: true }).click();
  await code.fill(syncCode);
  await connect.click();
  await expect(preview).toBeVisible();
  await expect(page.getByText("Review dependencies", { exact: true })).toBeVisible();
  const apply = page.getByRole("button", { name: "Confirm replacement", exact: true });
  await expect(apply).toBeDisabled();
  await page.getByLabel("Retain a recovery copy and replace this device’s dataset.").check();
  await apply.click();
  await confirmPin(page);
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  await expect(code).toHaveCount(0);
  expect(applies).toBe(1);
});

test("an empty device can retry an incorrect Sync code and join without another PIN", async ({ page }) => {
  const state = { ...base };
  const calls: string[] = [];
  await setup(page, state, (action, body) => {
    calls.push(action);
    if (action === "sign-in") return { connected: true };
    if (action === "discover") return { action: "unlock" };
    if (action === "join") {
      if (body.secret !== syncCode) return new Error("The Sync code cannot decrypt this dataset");
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date", message: "Shared dataset connected" });
      return { replacing: false };
    }
  });
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  const code = page.getByLabel("Sync code", { exact: true });
  const connect = page.getByRole("button", { name: "Connect shared dataset", exact: true });
  await code.fill("incorrect-code");
  await connect.click();
  await expect(page.getByRole("alert")).toContainText("cannot decrypt");
  await expect(code).toHaveValue("incorrect-code");
  await code.fill(syncCode);
  await connect.click();
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Confirm with your PIN" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Confirm dataset replacement" })).toHaveCount(0);
  await expect(code).toHaveCount(0);
  expect(calls).toEqual(["sign-in", "discover", "join", "join"]);
});

test("cancelling code entry clears the draft before starting another connection", async ({ page }) => {
  const calls: string[] = [];
  await setup(page, { ...base }, (action, body) => {
    calls.push(action);
    if (action === "sign-in") return { connected: true };
    if (action === "discover") return { action: "unlock" };
    if (action === "cancel") expect(body).toEqual({});
  });
  const signIn = page.getByRole("button", { name: "Sign in to Google", exact: true });
  const code = page.getByLabel("Sync code", { exact: true });
  await signIn.click();
  await code.fill("unfinished-code");
  await page.getByRole("button", { name: "Cancel connection", exact: true }).click();
  await expect(code).toHaveCount(0);
  await page.getByRole("button", { name: "Check Google Drive", exact: true }).click();
  await expect(code).toHaveValue("");
  await code.fill("another-unfinished-code");
  await page.getByRole("button", { name: "Sign out of Google", exact: true }).click();
  await expect(code).toHaveCount(0);
  expect(calls).toEqual(["sign-in", "discover", "cancel", "discover", "sign-out"]);
});

test("an enrolled device restores its encryption key from a Sync code", async ({ page }) => {
  let restored = false;
  await setup(page, { ...base, enrolled: true, connection }, (action, body) => {
    if (action === "restore-key") {
      expect(body).toEqual({ secret: syncCode });
      restored = true;
    }
  });
  await page.getByRole("button", { name: "Recover sync connection", exact: true }).click();
  const code = page.getByLabel("Sync code", { exact: true });
  await code.fill(syncCode);
  await page.getByRole("button", { name: "Restore local encryption key", exact: true }).click();
  await expect(code).toHaveCount(0);
  expect(restored).toBe(true);
});

test("showing the Sync code requires a fresh PIN and the code can be copied and hidden", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let reveals = 0;
  await setup(page, { ...base, enrolled: true, connection }, (action) => {
    if (action === "reveal-code") {
      reveals++;
      return { code: syncCode };
    }
  });
  const code = page.locator("[data-private]");
  const show = page.getByRole("button", { name: "Show Sync code", exact: true });
  await expect(code).toHaveCount(0);
  await show.click();
  await expect(page.getByRole("dialog", { name: "Confirm with your PIN" })).toBeVisible();
  await expect(code).toHaveCount(0);
  expect(reveals).toBe(0);
  await confirmPin(page);
  await expect(code).toHaveText(syncCode);
  const copy = page.getByRole("button", { name: "Copy Sync code", exact: true });
  await copy.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(syncCode);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: () => Promise.reject(new Error("Clipboard unavailable")),
    });
  });
  await copy.click();
  await expect(page.getByRole("alert")).toContainText(/select and copy/i);
  await expect(code).toHaveText(syncCode);
  await page.getByRole("button", { name: "Hide Sync code", exact: true }).click();
  await expect(code).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(syncCode);
  expect(reveals).toBe(1);
});

test("navigation and Google sign-out clear a revealed Sync code", async ({ page }) => {
  await setup(page, { ...base, enrolled: true, connection }, (action) =>
    action === "reveal-code" ? { code: syncCode } : undefined,
  );
  const code = page.locator("[data-private]");
  const show = page.getByRole("button", { name: "Show Sync code", exact: true });
  await show.click();
  await confirmPin(page);
  await expect(code).toHaveText(syncCode);
  await openDestination(page, "Reports");
  await expect(code).toHaveCount(0);
  await openDestination(page, "Sync");
  await expect(code).toHaveCount(0);
  await show.click();
  await confirmPin(page);
  await expect(code).toHaveText(syncCode);
  await page.getByRole("button", { name: "Sign out of Google", exact: true }).click();
  await expect(code).toHaveCount(0);
});

test("locking the app from a shared tab clears a revealed Sync code", async ({ page, context }) => {
  await setup(page, { ...base, enrolled: true, connection }, (action) =>
    action === "reveal-code" ? { code: syncCode } : undefined,
  );
  const other = await context.newPage();
  try {
    await openApp(other);
    await openDestination(other, "Settings");
    await page.getByRole("button", { name: "Show Sync code", exact: true }).click();
    await confirmPin(page);
    const code = page.locator("[data-private]");
    await expect(code).toHaveText(syncCode);
    await other.getByRole("button", { name: "Lock now", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Unlock Vault In Time", exact: true })).toBeVisible();
    await expect(code).toHaveCount(0);
    await unlockApp(page);
    await expect(page.getByRole("button", { name: "Show Sync code", exact: true })).toBeEnabled();
  } finally {
    await other.close();
  }
});

test("a connected exchange reports conflicts without a success notice", async ({ page }) => {
  const state = { ...base, enrolled: true, connection };
  await setup(page, state, action => {
    if (action === "now") {
      Object.assign(state, { phase: "conflict", blocked: true, message: "Resolve conflicting financial records" });
      return { action: "synced", status: state };
    }
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Conflicts need review" })).toBeVisible();
  await expect(page.locator(".app-confirmation")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review current conflicts" })).toBeEnabled();
});

test("Sync layout remains readable at compact width", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await setup(page, {
    ...base,
    enrolled: true,
    blocked: true,
    phase: "conflict",
    message: "Resolve the complete conflicting records before editing",
    reason: "Concurrent financial record changes",
    connection,
  });
  await page.getByRole("button", { name: "Review current conflicts" }).click();
  await expect(
    page.getByLabel("Complete record corrections (JSON)"),
  ).toBeVisible();
  await page.screenshot({
    path: ".impeccable/review/sync-conflict-compact.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
