import assert from "node:assert/strict";
import { test } from "node:test";
import { createBackup } from "@financial-life/data/node/backups";
import { openDatabase } from "@financial-life/data/node/db";
import { createAuthenticatedApi } from "./helpers/authenticated-api.ts";

test("the unlocked API saves a local key without exposing it in status or backup", async t => {
  const db = openDatabase(":memory:");
  const { app, inject } = await createAuthenticatedApi({ db });
  t.after(async () => { await app.close(); db.close(); });
  const url = "/api/pricing-settings";
  assert.equal((await app.inject({ url, headers: { host: "localhost" } })).statusCode, 401);
  const original = await inject(url);
  assert.equal(original.statusCode, 200);
  assert.equal(original.json().configured, false);

  const saved = await inject({ method: "POST", url, payload: { action: "save-key", key: "test-device-secret" } });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().source, "local");
  assert.doesNotMatch(saved.body, /test-device-secret/);
  assert.doesNotMatch((await inject(url)).body, /test-device-secret/);
  assert.doesNotMatch(JSON.stringify(createBackup(db, { staleDays: 7, priceDateGapDays: 7 })), /test-device-secret/);

  const removed = await inject({ method: "POST", url, payload: { action: "remove-local-key" } });
  assert.equal(removed.json().configured, false);
});

test("desktop imports legacy spacing once and accepts live zero spacing", async t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const legacy = process.env.EODHD_MIN_PRICE_DATE_GAP_DAYS;
  process.env.EODHD_MIN_PRICE_DATE_GAP_DAYS = "12";
  t.after(() => {
    if (legacy === undefined) delete process.env.EODHD_MIN_PRICE_DATE_GAP_DAYS;
    else process.env.EODHD_MIN_PRICE_DATE_GAP_DAYS = legacy;
  });
  const { app, inject } = await createAuthenticatedApi({ db });
  t.after(() => app.close());
  const url = "/api/pricing-settings";
  assert.equal((await inject(url)).json().priceDateGapDays, 12);
  const malformed = await inject({ method: "POST", url, payload: { action: "save-gap", days: -1 } });
  assert.equal(malformed.statusCode, 422);
  assert.equal(malformed.json().errors[0].messageKey, "pricingInvalidSpacing");
  const saved = await inject({ method: "POST", url, payload: { action: "save-gap", days: 0 } });
  assert.equal(saved.json().priceDateGapDays, 0);
  const restarted = await createAuthenticatedApi({ db });
  t.after(() => restarted.app.close());
  assert.equal((await restarted.inject(url)).json().priceDateGapDays, 0);
});
