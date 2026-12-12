import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "@financial-life/data/node/db";
import { holdingsAt, portfolioOverviewAt } from "@financial-life/data/portable/reports";
import { listRecords, mutateRecord, saveBatch } from "@financial-life/data/portable/records";
import { observationDraft, valuationInputs, valuationUpdateGroups } from "@financial-life/domain/valuation-updates";

test("the worklist counts shared prices once and recognizes an earlier statement used by the valuation", t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  db.exec(`
    INSERT INTO accounts (id, name, institution, kind, holds_cash) VALUES
      ('a', 'Bank A', 'Bank A', 'bank', 1), ('b', 'Broker B', 'Broker B', 'broker', 1),
      ('c', 'Broker C', 'Broker C', 'broker', 0);
    INSERT INTO instruments (id, name, asset_type, quotation) VALUES ('fund', 'World ETF', 'etf', 'per-unit');
  `);
  saveBatch(db, { kind: "transactions", rows: ["b", "c"].map(accountId => ({
    accountId, instrumentId: "fund", date: "2026-11-01", action: "buy", quantity: "1", quote: "10", fee: "0",
  })) });
  db.exec("DELETE FROM prices");
  const report = () => portfolioOverviewAt(db, "2026-11-30").report;
  const initial = valuationUpdateGroups(report());
  assert.equal(initial.missingCount, 3);
  assert.deepEqual(initial.missing.find(item => item.kind === "prices")?.accounts, ["Broker B", "Broker C"]);
  const bank = initial.missing.find(item => item.id === "a")!;
  const broker = initial.missing.find(item => item.id === "b")!;
  const price = initial.missing.find(item => item.id === "fund")!;
  assert.equal(valuationInputs(holdingsAt(db, "2026-11-30", { includeCash: false, accountIds: ["c"] }))[0].accounts.length, 1);

  const cash = saveBatch(db, { kind: "cash", rows: [observationDraft(broker, "2026-11-28", "0.00")] });
  const quotes = saveBatch(db, { kind: "prices", rows: [observationDraft(price, "2026-11-27", "12")] });
  const skipped = new Set([bank.key]);
  const saved = new Map([[broker.key, cash.records[0]], [price.key, quotes.records[0]]]);
  const update = valuationUpdateGroups(report(), skipped, saved);
  assert.equal(report().holdings.every(holding => holding.quote === "12"), true);
  assert.equal(update.missingCount, 1);
  assert.deepEqual(update.skipped.map(item => item.id), ["a"]);
  assert.deepEqual(update.saved.map(item => item.date), ["2026-11-28", "2026-11-27"]);

  const older = saveBatch(db, { kind: "cash", rows: [observationDraft(broker, "2026-11-20", "9")] });
  saved.set(broker.key, older.records[0]);
  assert.equal(valuationUpdateGroups(report(), skipped, saved).cash[0].date, "2026-11-28");
});

test("creating a same-date observation fails atomically and an explicit edit checks the reviewed amount", t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  db.exec(`INSERT INTO accounts (id, name, institution, kind, holds_cash) VALUES
    ('a', 'Bank A', 'Bank A', 'bank', 1), ('b', 'Bank B', 'Bank B', 'bank', 1)`);
  const date = "2026-11-28";
  saveBatch(db, { kind: "cash", rows: [{ accountId: "b", date, balance: "8" }] });
  assert.throws(() => saveBatch(db, { kind: "cash", rows: [
    { accountId: "a", date, balance: "0" }, { accountId: "b", date, balance: "12" },
  ] }), /Batch not saved/);
  assert.deepEqual(listRecords(db, "cash").map(row => row.balance), ["8"]);
  assert.throws(() => mutateRecord(db, "cash", ["b", date], { balance: "12" }, "7"), /changed/);
  mutateRecord(db, "cash", ["b", date], { balance: "12" }, "8");
  assert.deepEqual(listRecords(db, "cash").map(row => row.balance), ["12"]);
});
