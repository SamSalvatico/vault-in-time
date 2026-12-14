import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "@financial-life/data/node/db";
import { DomainError } from "@financial-life/domain/contracts";
import * as records from "@financial-life/data/portable/records";
import { createBackup, validateBackup, checksum } from "@financial-life/data/node/backups";

import { enrollReplica, freezeChanges, initializeReplica } from "../packages/sync/src/local.ts";
import { reconcile } from "../packages/sync/src/merge.ts";
import { applyReplica, replicaToken } from "../packages/sync/src/apply.ts";

const configuration = { staleDays: 7, priceDateGapDays: 1 };

function setup(t: TestContext) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const account = records.createMetadata(db, "accounts", { name: "Broker", institution: "Example", kind: "broker" });
  const instrument = records.createMetadata(db, "instruments", { name: "Fund", assetType: "etf", quotation: "per-unit" });
  const opening = { accountId: account.id, instrumentId: instrument.id, date: "2026-12-01", quantity: "10", remainingCost: "100", sourceReference: "Portfolio CSV" };
  const sale = { accountId: account.id, instrumentId: instrument.id, date: "2026-12-02", action: "sell" as const, quantity: "4", quote: "15", fee: "0", actualTotal: null };
  return { db, opening, sale };
}

test("opening position seeds a later sale and guards the opening boundary and edits", t => {
  const { db, opening, sale } = setup(t);
  records.saveOpeningPosition(db, opening);
  assert.throws(() => records.saveManualTransaction(db, { ...sale, action: "buy", date: opening.date }), error => error instanceof DomainError && /opening date/i.test(error.errors[0].message));
  const saved = records.saveManualTransaction(db, sale);
  assert.ok(saved.id);
  const key = [opening.accountId, opening.instrumentId];
  assert.throws(() => records.mutateRecord(db, "openingPositions", key, { date: sale.date }), /opening date/i);
  assert.throws(() => records.mutateRecord(db, "openingPositions", key, { quantity: "3" }), /quantity|available/i);
  assert.throws(() => records.mutateRecord(db, "openingPositions", key), /quantity|available/i);
  assert.deepEqual(records.listRecords(db, "openingPositions"), [opening]);
});

test("backups preserve opening positions and reject overlapping trade history", t => {
  const { db, opening, sale } = setup(t);
  records.saveOpeningPosition(db, opening);
  records.saveManualTransaction(db, sale);
  const backup = createBackup(db, configuration);
  assert.equal(validateBackup(backup).data.opening_positions[0].remaining_cost, "100");

  delete backup.data.opening_positions;
  backup.data.transactions = [];
  backup.checksum = checksum(backup);
  assert.deepEqual(validateBackup(backup).data.opening_positions, []);

  const invalid = createBackup(db, configuration);
  invalid.data.transactions[0].date = opening.date;
  invalid.checksum = checksum(invalid);
  assert.throws(() => validateBackup(invalid), /opening date/i);
});

test("sync applies a new opening position and rejects a conflicting remote trade", t => {
  const { db: source, opening, sale } = setup(t);
  const target = openDatabase(":memory:");
  t.after(() => target.close());
  const identity = { datasetId: "broker-sync-test", generationId: "generation" };
  const baseline = createBackup(source, configuration);
  for (const db of [source, target]) {
    initializeReplica(db);
    enrollReplica(db, identity, baseline);
  }
  records.saveOpeningPosition(source, opening);
  records.saveManualTransaction(source, sale);
  const batch = freezeChanges(source);
  assert.ok(batch);
  const result = reconcile(baseline, identity, [batch], validateBackup);
  assert.equal(result.status, "ready");
  if (result.status !== "ready") return;
  applyReplica(target, result.backup, result.frontier, replicaToken(target), validateBackup);
  assert.deepEqual(records.listRecords(target, "openingPositions"), [opening]);
  const invalid = createBackup(target, configuration);
  invalid.data.transactions[0].date = opening.date;
  invalid.checksum = checksum(invalid);
  assert.throws(() => applyReplica(target, invalid, result.frontier, replicaToken(target), validateBackup), /opening date/i);
  assert.equal(records.listRecords(target, "transactions")[0].date, sale.date);
});
