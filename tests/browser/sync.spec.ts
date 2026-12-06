import { openApp, reloadApp, confirmPin } from "./helpers.ts";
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
  approval?: (body: any) => unknown,
) {
  await page.route("**/api/sync/**", async (route) => {
    const action = new URL(route.request().url()).pathname.replace(
      "/api/sync/",
      "",
    );
    let result: unknown;
    if (action === "status") result = state;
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
    else if (action === "device-approval") {
      const body = route.request().postDataJSON();
      if (body.type === "approve" && !route.request().headers()["x-app-pin"]) {
        await route.fulfill({ status: 409, json: { code: "pin_required", errors: [{ message: "Confirm this action with your PIN" }] } });
        return;
      }
      result = await approval?.(body) ?? (body.type === "list" ? { phase: "list", requests: [] } : {
        phase: body.type === "cancel" ? "cancelled" : "waiting", requestId: "a".repeat(32), expiresAt: Date.now() + 60_000,
      });
    } else {
      result = await handler?.(action, route.request().postDataJSON());
      if(action==='now' && (result as any)?.action==='create' && !route.request().headers()['x-app-pin']) {
        await route.fulfill({status:409,json:{code:'pin_required',errors:[{message:'Confirm this action with your PIN'}]}});return;
      }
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
  await page.getByRole("button", { name: "Sync", exact: true }).click();
}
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
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(automatic).not.toBeChecked();
  await automatic.check();
  await expect(automatic).toBeEnabled();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  state.pendingChanges = 1;
  state.canAutoSync = true;
  await expect.poll(() => exchanges, { timeout: 12000 }).toBe(1);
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
test("an automatic merge retains a blurred draft in another browser tab and prevents stale saves", async ({ page, context }) => {
  await openApp(page);
  const other = await context.newPage();
  try {
    await openApp(other);
    await other.getByRole("button", { name: "Accounts" }).click();
    await expect(other.getByRole("group", { name: "Accounts table controls" })).toBeVisible();
    const add = other.getByRole("button", { name: "Add account", exact: true });
    if (await add.isVisible()) await add.click();
    const name = other.getByLabel("Account name");
    await name.fill("Unsaved bank");
    await other.getByRole("textbox", { name: "Institution", exact: true }).fill("Unsaved institution");
    await other.evaluate(() => (document.activeElement as HTMLElement)?.blur());

    const db = openDatabase(process.env.FINANCIAL_LIFE_TEST_DB!);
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
  } finally { await other.close(); }
});
test("Google sign-in stays separate from manual creation and secret retention", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const state = { ...base };
  const calls: string[] = [];
  await setup(page, state, (action, body) => {
    calls.push(action);
    if (action === "now") {
      Object.assign(state, { phase: "preparing", message: "Save the recovery secret separately before publishing" });
      return { action: "create", token: "preview", secret: "fictional-recovery-secret-12345678", connection };
    }
    if (action === "enroll/confirm") {
      expect(body).toEqual({ token: "preview", confirmed: true });
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date", message: "Exchanged the changes observed during this operation" });
      return state;
    }
  });
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
  expect(calls).toEqual(["sign-in"]);
  await expect(page.locator("[data-private]")).toHaveCount(0);
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await confirmPin(page);
  await expect(page.locator("[data-private]")).toContainText("fictional-recovery-secret-12345678");
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeDisabled();
  const publish = page.getByRole("button", { name: "I saved my recovery secret" });
  await expect(publish).toBeEnabled();
  await page.getByRole("button", { name: "Copy recovery secret" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("fictional-recovery-secret-12345678");
  expect(calls).toEqual(["sign-in", "now", "now"]);
  await page.screenshot({ path: ".impeccable/review/sync-enrollment-desktop.png", fullPage: true });
  await publish.click();
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  await expect(page.locator("[data-private]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export connection file" })).toHaveCount(0);
  await expect(page.getByLabel("Connection JSON", { exact: true })).toHaveCount(0);
  expect(calls).toEqual(["sign-in", "now", "now", "enroll/confirm"]);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("fictional-recovery-secret");
});
test("failed creation keeps the secret visible until cancellation", async ({ page }) => {
  await setup(page, { ...base }, action => {
    if (action === "now") return { action: "create", token: "preview", secret: "fictional-recovery-secret-12345678", connection };
    if (action === "enroll/confirm") return new Error("Drive is temporarily unavailable");
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await confirmPin(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: () => Promise.reject(new Error("Clipboard unavailable")),
    });
  });
  await page.getByRole("button", { name: "Copy recovery secret" }).click();
  await expect(page.getByRole("alert")).toContainText("Select and copy it manually");
  await expect(page.locator("[data-private]")).toContainText("fictional-recovery-secret-12345678");
  await page.getByRole("button", { name: "I saved my recovery secret" }).click();
  await expect(page.getByRole("alert")).toContainText("Drive is temporarily unavailable");
  await expect(page.locator("[data-private]")).toContainText("fictional-recovery-secret-12345678");
  await page.getByRole("button", { name: "Cancel enrollment" }).click();
  await expect(page.locator("[data-private]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy recovery secret" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
});
test("an interrupted first publication retries through Sync now after local enrollment", async ({ page }) => {
  const state = { ...base };
  const calls: string[] = [];
  await setup(page, state, (action, body) => {
    calls.push(action);
    if (action === "now") {
      if (!state.enrolled)
        return {
          action: "create",
          token: "preview",
          secret: "fictional-recovery-secret-12345678",
          connection,
        };
      Object.assign(state, {
        phase: "up-to-date",
        message: "Exchanged retained changes",
        pendingUploads: 0,
      });
      return { action: "synced", status: state };
    }
    if (action === "enroll/confirm") {
      expect(body).toEqual({ token: "preview", confirmed: true });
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
  });
  const sync = page.getByRole("button", { name: "Sync now", exact: true });
  await sync.click();
  await confirmPin(page);
  await page.getByRole("button", { name: "I saved my recovery secret" }).click();
  await expect(page.getByRole("alert")).toContainText("Drive upload interrupted");
  await expect(page.getByRole("heading", { name: "Sync failed", exact: true })).toBeVisible();
  await expect(page.locator("[data-private]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel enrollment" })).toHaveCount(0);
  await expect(sync).toBeEnabled();
  await sync.click();
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  expect(calls).toEqual(["now", "now", "enroll/confirm", "now"]);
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
  await page
    .getByRole("button", { name: "Accounts", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /^(?:Add account|Hide account form)$/ }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Download backup", exact: true }),
  ).toBeEnabled();
  await reloadApp(page);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conflicts need review" }),
  ).toBeVisible();
});
test("discovered joining requires a preview and explicit recovery-copy confirmation", async ({ page }) => {
  const state = { ...base };
  let applies = 0;
  await setup(page, state, (action, body) => {
    if (action === "now") return { action: "unlock" };
    if (action === "join/preview") {
      expect(body).toEqual({ secret: "fictional-secret" });
      return { token: "join-preview", replacing: true, counts: { accounts: 2, review_dependencies: 4 } };
    }
    if (action === "join/confirm") {
      expect(body).toEqual({ token: "join-preview", confirmed: true });
      applies++;
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date", message: "Shared dataset connected" });
      return state;
    }
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page.getByRole("button", { name: "Use recovery secret" }).click();
  await page.getByLabel("Recovery secret", { exact: true }).fill("fictional-secret");
  await page.getByRole("button", { name: "Connect shared dataset", exact: true }).click();
  if(await page.getByRole("dialog",{name:"Confirm with your PIN"}).isVisible())await confirmPin(page);
  await expect(page.getByRole("heading", { name: "Confirm dataset replacement" })).toBeVisible();
  await expect(page.getByText("Review dependencies", { exact: true })).toBeVisible();
  const apply = page.getByRole("button", { name: "Confirm replacement", exact: true });
  await expect(apply).toBeDisabled();
  expect(applies).toBe(0);
  await page.getByLabel("Retain a recovery copy and replace this device’s dataset.").check();
  await apply.click();await confirmPin(page);
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  await expect(page.getByLabel("Recovery secret", { exact: true })).toHaveCount(0);
  expect(applies).toBe(1);
});
test("an empty device connects after key validation without a replacement prompt", async ({ page }) => {
  const state = { ...base };
  await setup(page, state, (action, body) => {
    if (action === "now") return { action: "unlock" };
    if (action === "join/preview") return { token: "empty-preview", replacing: false, counts: { accounts: 2 } };
    if (action === "join/confirm") {
      expect(body).toEqual({ token: "empty-preview", confirmed: true });
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date", message: "Shared dataset connected" });
      return state;
    }
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page.getByRole("button", { name: "Use recovery secret" }).click();
  await page.getByLabel("Recovery secret", { exact: true }).fill("fictional-secret");
  await page.getByRole("button", { name: "Connect shared dataset", exact: true }).click();
  await confirmPin(page);
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Confirm dataset replacement" })).toHaveCount(0);
  await expect(page.getByLabel("Recovery secret", { exact: true })).toHaveCount(0);
});
test("failed key validation keeps the draft and sign-out clears setup prompts", async ({ page }) => {
  await setup(page, { ...base }, action => {
    if (action === "now") return { action: "unlock" };
    if (action === "join/preview") return new Error("The recovery secret cannot decrypt this dataset");
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page.getByRole("button", { name: "Use recovery secret" }).click();
  await page.getByLabel("Recovery secret", { exact: true }).fill("wrong-secret");
  await page.getByRole("button", { name: "Connect shared dataset", exact: true }).click();
  if(await page.getByRole("dialog",{name:"Confirm with your PIN"}).isVisible())await confirmPin(page);
  await expect(page.getByRole("alert")).toContainText("cannot decrypt");
  await expect(page.getByLabel("Recovery secret", { exact: true })).toHaveValue("wrong-secret");
  await page.getByRole("button", { name: "Sign out of Google", exact: true }).click();
  await expect(page.getByLabel("Recovery secret", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
});
test("cancelling an unconnected unlock resets setup before another Google sign-in", async ({ page }) => {
  const calls: string[] = [];
  let cancelled = false;
  await setup(page, { ...base }, (action, body) => {
    calls.push(action);
    if (action === "now") return { action: "unlock" };
    if (action === "cancel") {
      expect(body).toEqual({});
      cancelled = true;
    }
    if (action === "sign-in" && !cancelled)
      return new Error("Cancel setup before signing in with another Google account");
  });
  const sync = page.getByRole("button", { name: "Sync now", exact: true });
  await sync.click();
  await page.getByRole("button", { name: "Use recovery secret" }).click();
  await page.getByLabel("Recovery secret", { exact: true }).fill("unfinished-secret");
  await page.getByRole("button", { name: "Cancel connection", exact: true }).click();
  await expect(page.getByLabel("Recovery secret", { exact: true })).toHaveCount(0);
  expect(calls).toEqual(["now", "cancel"]);
  await page.getByRole("button", { name: "Sign in to Google", exact: true }).click();
  await expect(sync).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await sync.click();
  await page.getByRole("button", { name: "Use recovery secret" }).click();
  await expect(page.getByLabel("Recovery secret", { exact: true })).toHaveValue("");
  expect(calls).toEqual(["now", "cancel", "sign-in", "now"]);
});

test("desktop approval polling pauses outside Sync and resumes on return", async ({ page }) => {
  let lists = 0;
  await page.clock.install();
  await setup(page, { ...base, enrolled: true, connection }, undefined, (body) => {
    expect(body).toEqual({ type: "list" });
    lists++;
    return { phase: "list", requests: [] };
  });
  await expect.poll(() => lists).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  const before = lists;
  const polledWhileHidden = page.waitForRequest(request => request.url().endsWith("/api/sync/device-approval"), { timeout: 1000 })
    .then(() => true, () => false);
  await page.clock.fastForward(7000);
  expect(await polledWhileHidden).toBe(false);
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect.poll(() => lists).toBeGreaterThan(before);
});

test("device approval compares both codes and connects an empty device after both confirmations", async ({ page, context }) => {
  const next = { ...base }, connected = { ...base, enrolled: true, connection };
  const shown = { requestId: "a".repeat(32), expiresAt: Date.now() + 120_000, code: "1000 2000 3000" };
  const approvals: string[] = [], replacementAttempts: string[] = [];
  const other = await context.newPage();
  try {
    await setup(page, next, (action) => {
      if (action === "now") return { action: "unlock" };
      if (action === "join/confirm") replacementAttempts.push(action);
    }, (body) => {
      if (body.type === "approve") {
        expect(body).toEqual({ type: "approve", requestId: shown.requestId, code: shown.code });
        approvals.push("new");
      }
      if (approvals.length === 2) {
        Object.assign(next, { enrolled: true, connection, phase: "up-to-date", message: "Shared dataset connected" });
        return { ...shown, phase: "complete" };
      }
      return { ...shown, phase: body.type === "begin" ? "waiting" : "compare" };
    });
    await setup(other, connected, undefined, (body) => {
      if (body.type === "list") return { phase: "list", requests: [shown] };
      if (body.type === "approve") {
        expect(body).toEqual({ type: "approve", requestId: shown.requestId, code: shown.code });
        approvals.push("connected");
      }
      return { ...shown, phase: approvals.length ? "confirmed" : "compare" };
    });
    await page.getByRole("button", { name: "Sync now", exact: true }).click();
    await other.getByRole("button", { name: "Review request" }).click();
    await expect(other.getByText(shown.code, { exact: true })).toBeVisible();
    await expect(page.getByText(shown.code, { exact: true })).toBeVisible();
    await other.getByRole("button", { name: "Approve", exact: true }).click();
    await confirmPin(other);
    await expect(other.getByText("Waiting for confirmation on the other device.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toHaveCount(0);
    await page.getByRole("button", { name: "Codes match", exact: true }).click();
    await confirmPin(page);
    await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Confirm dataset replacement" })).toHaveCount(0);
    expect(approvals).toEqual(["connected", "new"]);
    expect(replacementAttempts).toEqual([]);
  } finally { await other.close(); }
});

test("device approval cancels a mismatch and offers recovery", async ({ page }) => {
  const request = { requestId: "b".repeat(32), expiresAt: Date.now() + 60_000 };
  await setup(page, { ...base }, action => action === "now" ? { action: "unlock" } : undefined,
    body => body.type === "cancel" ? { ...request, phase: "cancelled" } : { ...request, phase: "compare", code: "1001 2002 3003" });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page.getByRole("button", { name: "Codes do not match" }).click();
  await expect(page.getByText("Device approval cancelled.")).toBeVisible();
  await page.getByRole("button", { name: "Use recovery secret" }).click();
  await expect(page.getByLabel("Recovery secret", { exact: true })).toBeVisible();
});

test("device approval keeps the explicit replacement confirmation for a device with records", async ({ page }) => {
  const request = { requestId: "c".repeat(32), expiresAt: Date.now() + 60_000 }, state = { ...base };
  await setup(page, state, (action, body) => {
    if (action === "now") return { action: "unlock" };
    if (action === "join/confirm") {
      expect(body).toEqual({ token: "approved-preview", confirmed: true });
      Object.assign(state, { enrolled: true, connection, phase: "up-to-date" });
      return state;
    }
  }, body => body.type === "approve" ? { ...request, phase: "preview", preview: {
    token: "approved-preview", replacing: true, counts: { accounts: 2 },
  } } : { ...request, phase: "compare", code: "1001 2002 3003" });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page.getByRole("button", { name: "Codes match", exact: true }).click();
  await confirmPin(page);
  const apply = page.getByRole("button", { name: "Confirm replacement", exact: true });
  await expect(apply).toBeDisabled();
  await page.getByLabel("Retain a recovery copy and replace this device’s dataset.").check();
  await apply.click();
  await confirmPin(page);
  await expect(page.getByRole("heading", { name: "Observed changes exchanged" })).toBeVisible();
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
  await expect(page.getByText("Exchange finished. Review the current status.")).toHaveCount(0);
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
