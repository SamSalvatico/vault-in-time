import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "@financial-life/data/node/db";
import { createBackup } from "@financial-life/data/node/backups";
import { createAuthenticatedApi } from "./helpers/authenticated-api.ts";
import {
  initializeReplica,
  enrollReplica,
  blockReplica,
} from "../packages/sync/src/local.ts";
const config = { staleDays: 7, priceDateGapDays: 7 };
test("offline API startup initializes only the active replica without requesting Google configuration", async () => {
  const db = openDatabase(":memory:"),
    {app, inject} = await createAuthenticatedApi({ db });
  try {
    await app.ready();
    assert.ok(db.prepare("SELECT version FROM sync_meta").get());
    const r = await inject("/api/accounts");
    assert.equal(r.statusCode, 200, r.body);
  } finally {
    await app.close();
    db.close();
  }
});
test("API conflicts block financial entry points while reviews and backups remain readable without derived writes", async () => {
  const db = openDatabase(":memory:"),
    {app, inject} = await createAuthenticatedApi({ db });
  try {
    db.exec(
      "INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('a','Account','Bank','bank',1)",
    );
    await app.ready();
    initializeReplica(db);
    enrollReplica(
      db,
      { datasetId: "test", generationId: "one" },
      createBackup(db, config),
    );
    blockReplica(db, "Concurrent records", { kind: "records" }, []);
    const before = createBackup(db, config).data;
    for (const [method, url, payload] of [
      [
        "POST",
        "/api/accounts",
        { name: "Blocked", institution: "Bank", kind: "bank" },
      ],
      [
        "POST",
        "/api/backups/preview",
        { backup: createBackup(db, config), configuration: config },
      ],
      ["POST", "/api/eodhd/fetch", { date: "2026-10-30", ids: ["a"] }],
    ] as const) {
      const r = await inject({
        method,
        url,
        headers: { host: "localhost" },
        payload,
      });
      assert.equal(r.statusCode, 409, r.body);
      assert.equal(r.json().code, "sync_read_only");
    }
    const quotes = await inject({
      method: "POST",
      url: "/api/eodhd/review",
      headers: { host: "localhost" },
      payload: { date: "2026-10-30", ids: ["a"] },
    });
    assert.equal(quotes.statusCode, 200, quotes.body);
    const review = await inject("/api/reviews/2026-09");
    assert.equal(review.statusCode, 200, review.body);
    assert.equal(review.json().accounts[0].account.id, "a");
    const download = await inject({
      method: "POST",
      url: "/api/backups/download",
      headers: { host: "localhost", "x-app-pin":"123456" },
      payload: { configuration: config },
    });
    assert.equal(download.statusCode, 200, download.body);
    assert.deepEqual(createBackup(db, config).data, before);
    assert.throws(() => db.exec("DELETE FROM accounts"), /read-only/);
  } finally {
    await app.close();
    db.close();
  }
});
for (const holdSync of [false, true])
  test(`sync and financial handlers cannot overlap (sync first: ${holdSync})`, async () => {
    const db = openDatabase(":memory:"),
      {app, inject} = await createAuthenticatedApi({ db });
    let start!: () => void, release!: () => void;
    const started = new Promise<void>((r) => (start = r)),
      waiting = new Promise<void>((r) => (release = r));
    const hold = async () => {
      start();
      await waiting;
      return {};
    };
    app.post("/api/pending", holdSync ? async () => ({}) : hold);
    app.post(
      "/api/sync/test",
      { config: { syncControl: true, syncExchange: true } },
      holdSync ? hold : async () => ({}),
    );
    try {
      const pending = inject({
          method: "POST",
          url: holdSync ? "/api/sync/test" : "/api/pending",
          headers: { host: "localhost" },
          payload: {},
        })
        .then((r) => r);
      await started;
      const r = await inject({
        method: "POST",
        url: holdSync ? "/api/pending" : "/api/sync/test",
        headers: { host: "localhost" },
        payload: {},
      });
      assert.equal(r.statusCode, 409, r.body);
      assert.equal(r.json().code, "dataset_busy");
      release();
      await pending;
    } finally {
      release();
      await app.close();
      db.close();
    }
  });

test("sync status works offline and control routes enforce local origin, schema and secret-free exports", async () => {
  const db = openDatabase(":memory:"),
    {app, inject} = await createAuthenticatedApi({ db });
  try {
    const status = await inject("/api/sync/status");
    assert.equal(status.statusCode, 200, status.body);
    assert.equal(status.json().phase, "not-connected");
    assert.equal(status.headers["cache-control"], "no-store");
    const denied = await inject({
      method: "POST",
      url: "/api/sync/now",
      headers: { host: "localhost", origin: "https://example.invalid" },
      payload: {},
    });
    assert.equal(denied.statusCode, 403);
    const invalid = await inject({
      method: "POST",
      url: "/api/sync/join/preview",
      headers: { host: "localhost" },
      payload: { secret: "fictional", extra: true },
    });
    assert.equal(invalid.statusCode, 400, invalid.body);
    const connection = await inject("/api/sync/connection");
    assert.equal(connection.statusCode, 404, connection.body);
    const obsoleteEnrollment = await inject({
      method: "POST",
      url: "/api/sync/enroll/preview",
      headers: { host: "localhost" },
      payload: {},
    });
    assert.equal(obsoleteEnrollment.statusCode, 404, obsoleteEnrollment.body);
  } finally {
    await app.close();
    db.close();
  }
});

test("the automatic sync setting is local and an automatic request cannot start first setup", async () => {
  const db = openDatabase(":memory:"), { app, inject } = await createAuthenticatedApi({ db });
  const post = (url: string, payload: object) => inject({ method: "POST", url, payload });
  try {
    assert.equal((await inject("/api/sync/status")).json().automaticSync, true);
    const idle = await post("/api/sync/automatic-exchange", {});
    assert.equal(idle.statusCode, 200, idle.body);
    assert.equal(idle.json().phase, "not-connected");
    const opening = await post("/api/sync/automatic-exchange", { onOpen: true });
    assert.equal(opening.statusCode, 200, opening.body);
    assert.equal(opening.json().phase, "not-connected");
    const disabled = await post("/api/sync/automatic-setting", { enabled: false });
    assert.equal(disabled.statusCode, 200, disabled.body);
    assert.equal((await inject("/api/sync/status")).json().automaticSync, false);
    assert.equal((await post("/api/sync/automatic-setting", { enabled: "false" })).statusCode, 400);
  } finally { await app.close(); db.close(); }
});

test("cached quote review remains readable on a blocked populated replica", async () => {
  const { readFileSync } = await import("node:fs");
  const { previewRestore, restoreBackup } =
    await import("@financial-life/data/node/backups");
  const fixture = JSON.parse(
    readFileSync("apps/mobile/src/native-fixture.json", "utf8"),
  ).backup;
  const db = openDatabase(":memory:"),
    config = { staleDays: 7, priceDateGapDays: 7 };
  const preview = previewRestore(db, fixture, config);
  restoreBackup(db, fixture, config, preview.token, "cached-fixture");
  const {app, inject} = await createAuthenticatedApi({ db });
  try {
    await app.ready();
    enrollReplica(
      db,
      { datasetId: "cached-test", generationId: "one" },
      createBackup(db, config),
    );
    blockReplica(db, "Persistent conflict", { kind: "records" }, []);
    const before = createBackup(db, config).data,
      quote = fixture.data.eodhd_results[0];
    const result = await inject({
      method: "POST",
      url: "/api/eodhd/review",
      headers: { host: "localhost" },
      payload: { date: quote.date, ids: [quote.instrument_id] },
    });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().rows[0].quote, quote.quote);
    assert.deepEqual(createBackup(db, config).data, before);
  } finally {
    await app.close();
    db.close();
  }
});
