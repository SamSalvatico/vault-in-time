import assert from "node:assert/strict";
import { test } from "node:test";
import { scheduleAutomaticSync } from "../packages/sync/src/automatic.ts";

test("the automatic schedule waits for an active app and backs off after a failed exchange", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let active = false, checks = 0, exchanges = 0, revision = 1;
  const stop = scheduleAutomaticSync({
    active: () => active,
    openedAt: () => 0,
    ready: async () => {
      checks++;
      return { pendingRevision: revision, canAutoSync: true, canAutoSyncOnOpen: false, lastSyncAt: null };
    },
    exchange: async () => {
      exchanges++;
      if (exchanges === 1) throw new Error("offline");
    },
  });
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
    await Promise.resolve();
  };
  await tick(3000);
  assert.equal(checks, 0);
  active = true;
  await tick(2999);
  assert.equal(exchanges, 0);
  await tick(1);
  assert.equal(exchanges, 0);
  revision++;
  await tick(3000);
  assert.equal(exchanges, 0);
  await tick(3000);
  assert.equal(exchanges, 1);
  await tick(3000);
  assert.equal(exchanges, 1);
  await tick(27000);
  assert.equal(exchanges, 2);
  stop();
  await tick(30000);
  assert.equal(exchanges, 2);
});

test("the opening check uses the age at that opening and runs at most once until the app returns", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: new Date("2026-01-01T10:30:00Z") });
  let openedAt = Date.now();
  let active = true;
  let editorOpen = false;
  const exchanges: boolean[] = [];
  const status = {
    lastSyncAt: "2026-01-01T10:00:00Z",
    canAutoSync: false,
    canAutoSyncOnOpen: true,
    pendingRevision: 0,
  };
  const stop = scheduleAutomaticSync({
    active: () => active,
    openedAt: () => openedAt,
    ready: () => editorOpen ? null : status,
    exchange: async (onOpen) => { exchanges.push(onOpen); },
  });
  t.after(stop);
  const check = async () => {
    t.mock.timers.tick(3000);
    await Promise.resolve();
    await Promise.resolve();
  };
  await check();
  await check();
  assert.deepEqual(exchanges, [], "a fresh opening does not become due over time");

  active = false;
  await check();
  openedAt = Date.now();
  active = true;
  editorOpen = true;
  await check();
  await check();
  assert.deepEqual(exchanges, [], "the opening exchange waits for the editor");

  editorOpen = false;
  await check();
  await check();
  assert.deepEqual(exchanges, [true], "an overdue opening exchanges without local changes");
  await check();
  await check();
  assert.deepEqual(exchanges, [true]);

  openedAt = Date.now();
  await check();
  await check();
  assert.deepEqual(exchanges, [true, true]);
});
