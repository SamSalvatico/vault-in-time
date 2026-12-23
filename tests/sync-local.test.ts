import { saveBrokerFormat } from "@financial-life/data/node/broker-import-formats";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@financial-life/data/node/db";
import {
  createBackup,
  previewRestore,
  restoreBackup,
} from "@financial-life/data/node/backups";
import {
  initializeReplica,
  enrollReplica,
  replicaStatus,
  freezeChanges,
  queuedBatches,
  retainUpload,
  markUploaded,
  blockReplica,
} from "../packages/sync/src/local.ts";
import { nodeCrypto } from "../packages/sync/src/node-crypto.ts";
import { seal } from "../packages/sync/src/crypto.ts";
import { canonical, MAX_BYTES } from "../packages/sync/src/protocol.ts";
import { recordSchema } from "../packages/sync/src/schema.ts";
const config = { staleDays: 7, priceDateGapDays: 7 },
  identity = { datasetId: "local-test", generationId: "generation" };
const fixture = JSON.parse(
  readFileSync("apps/mobile/src/native-fixture.json", "utf8"),
).backup;
const broker = fixture.data.accounts.find((row: { kind: string }) => row.kind === "broker");
const openingInstrument = { ...fixture.data.instruments[0], id: "opening-instrument", isin: null, eodhd_ticker: null, eodhd_exchange: null, eodhd_quotation_confirmed: 0 };
function addBrokerRecords(db: ReturnType<typeof openDatabase>) {
  db.exec("INSERT INTO pension_funds VALUES('fund','Plan','','',NULL);INSERT INTO pension_snapshots VALUES('fund','2025-01-01','20','21','0')");
  const fields = Object.keys(openingInstrument);
  db.prepare(`INSERT INTO instruments(${fields.join(",")}) VALUES(${fields.map(() => "?").join(",")})`).run(...Object.values(openingInstrument));
  db.prepare("INSERT INTO opening_positions VALUES(?,?,?,?,?,?)")
    .run(broker.id, openingInstrument.id, "2099-12-01", "5", "500", "Portfolio snapshot");
  saveBrokerFormat(db, { name: "Example format", format: { kind: "instruments", delimiter: ",", headerRow: 1, headerSignature: ["name"], dateFormat: "YYYY-MM-DD", decimalSeparator: ".", columns: { name: "name" } } });
}

test("distinct replicas produce distinct batches for identical edits and parents", () => {
  const a = replica(),
    b = replica();
  try {
    enroll(a);
    enroll(b);
    account(a, "same");
    account(b, "same");
    assert.notEqual(freezeChanges(a)!.id, freezeChanges(b)!.id);
  } finally {
    a.close();
    b.close();
  }
});
function replica(path = ":memory:") {
  const db = openDatabase(path);
  initializeReplica(db);
  return db;
}
function enroll(db: ReturnType<typeof replica>) {
  enrollReplica(db, identity, createBackup(db, config), []);
}
function account(
  db: ReturnType<typeof replica>,
  id: string,
  institution = "Example",
) {
  db.prepare(
    "INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES(?,?,?,'bank',1)",
  ).run(id, id, institution);
}

test("replica setup is idempotent, portable backups stay unchanged, and un-enrolled edits do not queue", () => {
  const db = replica();
  try {
    const before = createBackup(db, config).data;
    initializeReplica(db);
    assert.deepEqual(createBackup(db, config).data, before);
    account(db, "before");
    assert.equal(replicaStatus(db).pendingChanges, 0);
    enroll(db);
    db.exec("UPDATE accounts SET institution=institution");
    assert.equal(replicaStatus(db).pendingChanges, 0);
    assert.throws(() => enroll(db), /already enrolled/);
    assert.equal(replicaStatus(db).enrolled, true);
  } finally {
    db.close();
  }
});
test("financial edits and journal rows roll back together; frozen bytes retain later edits separately", async () => {
  const db = replica();
  try {
    enroll(db);
    assert.throws(() =>
      db
        .transaction(() => {
          account(db, "rolled-back");
          throw new Error("interrupt");
        })
        .immediate(),
    );
    assert.equal(replicaStatus(db).pendingChanges, 0);
    account(db, "one");
    db.prepare(
      "UPDATE accounts SET institution='Updated' WHERE id='one'",
    ).run();
    assert.throws(() =>
      db
        .transaction(() => {
          freezeChanges(db);
          throw new Error("stop during freeze");
        })
        .immediate(),
    );
    assert.equal(queuedBatches(db).length, 0);
    assert.equal(replicaStatus(db).pendingChanges, 1);
    const batch = freezeChanges(db)!;
    assert.equal(batch.changes.length, 1);
    assert.equal(batch.changes[0].rows![0].institution, "Updated");
    assert.equal(replicaStatus(db).pendingChanges, 0);
    account(db, "two");
    const second = freezeChanges(db)!;
    assert.deepEqual(second.parents, [batch.id]);
    const envelope = canonical(
      await seal(nodeCrypto, new Uint8Array(32), batch),
    );
    retainUpload(db, batch.id, "remote-id", envelope);
    retainUpload(db, batch.id, "remote-id", envelope);
    assert.throws(
      () => retainUpload(db, batch.id, "other-id", envelope),
      /retry/,
    );
    assert.throws(
      () => retainUpload(db, batch.id, "remote-id", envelope + " "),
      /retry|canonical/,
    );
    markUploaded(db, batch.id);
    assert.deepEqual(
      queuedBatches(db).map((x) => x.batch.id),
      [second.id],
    );
    assert.equal(freezeChanges(db), null);
  } finally {
    db.close();
  }
});
test("a primary-key correction captures the old deletion and complete new post-image", () => {
  const db = replica();
  try {
    account(db, "old");
    enroll(db);
    db.prepare("UPDATE accounts SET id='new' WHERE id='old'").run();
    const changes = freezeChanges(db)!.changes;
    assert.equal(changes.length, 2);
    assert.equal(changes.find((c) => c.key[0] === "old")!.rows, null);
    assert.equal(changes.find((c) => c.key[0] === "new")!.rows![0].id, "new");
  } finally {
    db.close();
  }
});
test("all portable tables and complete duplicate review-dependency collections enter the journal", () => {
  const db = replica();
  try {
    enroll(db);
    const preview = previewRestore(db, fixture, config);
    restoreBackup(db, fixture, config, preview.token, "sync-fixture");
    addBrokerRecords(db);
    const batch = freezeChanges(db)!;
    assert.deepEqual(
      new Set(batch.changes.map((c) => c.table)),
      new Set(Object.keys(recordSchema)),
    );
    const dependencies = batch.changes.filter(
      (c) => c.table === "review_dependencies",
    );
    assert.equal(
      dependencies.reduce((n, c) => n + (c.rows?.length ?? 0), 0),
      createBackup(db, config).data.review_dependencies.length,
    );
    const row = fixture.data.review_dependencies[0];
    const columns = Object.keys(row);
    db.prepare(
      `INSERT INTO review_dependencies(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")})`,
    ).run(...columns.map((c) => row[c]));
    const next = freezeChanges(db)!;
    const group = next.changes.find((c) => c.table === "review_dependencies")!;
    assert.equal(
      group.rows!.filter((r) => canonical(r) === canonical(row)).length,
      2,
    );
  } finally {
    db.close();
  }
});
test("conflict guards survive reopen, block every portable SQL mutation and preserve readable/exportable data", () => {
  const dir = mkdtempSync(join(tmpdir(), "financial-sync-")),
    path = join(dir, "test.sqlite");
  let db = replica(path);
  try {
    const loaded = previewRestore(db, fixture, config);
    restoreBackup(db, fixture, config, loaded.token, "before-enrollment");
    addBrokerRecords(db);
    enroll(db);
    account(db, "readable");
    freezeChanges(db);
    blockReplica(
      db,
      "Concurrent financial records",
      { versions: ["a", "b"] },
      [],
    );
    const before = createBackup(db, config).data;
    db.close();
    db = replica(path);
    assert.equal(replicaStatus(db).blocked, true);
    for (const table of Object.keys(recordSchema)) {
      assert.throws(
        () => db.exec(`INSERT INTO ${table} SELECT * FROM ${table}`),
        /read-only/,
      );
      const cols = recordSchema[table as keyof typeof recordSchema].columns;
      assert.throws(
        () => db.exec(`UPDATE ${table} SET ${cols[0]}=${cols[0]}`),
        /read-only/,
      );
      assert.throws(() => db.exec(`DELETE FROM ${table}`), /read-only/);
    }
    assert.equal(
      (
        db.prepare("SELECT name FROM accounts WHERE id='readable'").get() as {
          name: string;
        }
      ).name,
      "readable",
    );
    assert.deepEqual(createBackup(db, config).data, before);
    const p = previewRestore(db, fixture, config);
    assert.throws(
      () => restoreBackup(db, fixture, config, p.token, "blocked-import"),
      /read-only/,
    );
    assert.deepEqual(createBackup(db, config).data, before);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("UTF-8 batch splitting retains remaining edits and refuses one oversized record without losing it", () => {
  const db = replica();
  try {
    enroll(db);
    account(db, "first", "€".repeat(400000));
    account(db, "second", "€".repeat(400000));
    const first = freezeChanges(db)!;
    assert.equal(first.changes.length, 1);
    assert.ok(new TextEncoder().encode(canonical(first)).length <= MAX_BYTES);
    assert.equal(replicaStatus(db).pendingChanges, 1);
    const second = freezeChanges(db)!;
    assert.equal(second.changes.length, 1);
    assert.deepEqual(second.parents, [first.id]);
    account(db, "too-big", "€".repeat(800000));
    assert.throws(() => freezeChanges(db), /record.*large/);
    assert.equal(replicaStatus(db).pendingChanges, 1);
  } finally {
    db.close();
  }
});
