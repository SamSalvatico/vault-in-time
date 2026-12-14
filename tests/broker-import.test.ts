import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDatabase } from "@financial-life/data/node/db";
import { previewImport, commitImport } from "@financial-life/data/node/imports";
import { createMetadata, listRecords, saveBatch } from "@financial-life/data/node/records";
import { createBackup } from "@financial-life/data/node/backups";
import { createAuthenticatedApi } from "./helpers/authenticated-api.ts";
import type { BrokerImportRequest, CustomBrokerFormat } from "@financial-life/domain/broker-import";

const csv = readFileSync(new URL("./fixtures/directa-portfolio.csv", import.meta.url), "utf8");

function setup(t: TestContext) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const account = createMetadata(db, "accounts", { name: "Broker", institution: "Example", kind: "broker" });
  return { db, account };
}

test("Directa combines repeated rows, reviews quotes, and commits atomically with a retry receipt", t => {
  const { db, account } = setup(t);
  const request: BrokerImportRequest = { kind: "broker", csv, format: "directa", accountId: account.id, openingDate: "2026-12-12" };
  const draft = previewImport(db, request);
  assert.equal(draft.rows.length, 11);
  assert.equal(new Set(draft.rows.map(row => row.instrumentKey)).size, 10);
  assert.equal(draft.canSave, false);
  assert.equal(listRecords(db, "instruments").length, 0);
  request.instruments = Object.fromEntries(draft.rows.map(row => [row.instrumentKey!, {
    name: row.values.name!, assetType: "etf", quotation: row.suggestedQuotation ?? "per-unit",
  }]));
  const review = previewImport(db, request);
  assert.equal(review.counts.instruments, 10);
  assert.equal(review.counts.openingPositions, 10);
  assert.equal(review.rows.filter(row => row.status === "merged").length, 1);
  const competing = review.rows.find(row => row.quoteReview?.options.length === 2)!.quoteReview!;
  request.quotes = { [competing.key]: String(competing.options[1].row) };
  const selected = previewImport(db, request);
  assert.equal(selected.canSave, true);
  assert.equal(selected.counts.prices, 1);
  const commit = { ...request, importId: "snapshot", reviewToken: selected.reviewToken };
  assert.deepEqual(commitImport(db, commit).counts, selected.counts);
  assert.deepEqual(commitImport(db, commit).counts, selected.counts);
  assert.equal(listRecords(db, "openingPositions").length, 10);
  assert.equal(listRecords(db, "transactions").length, 0);
  const repeated = listRecords(db, "instruments").find(row => row.isin === "IT0000000063")!;
  const sourceRows = draft.rows.filter(row => row.values.isin === repeated.isin);
  const opening = listRecords(db, "openingPositions").find(row => row.instrumentId === repeated.id)!;
  assert.equal(Number(opening.quantity), sourceRows.reduce((total, row) => total + Number(row.values.quantity), 0));
  const laterSnapshot = previewImport(db, { ...request, openingDate: "2026-12-13", quotes: undefined });
  assert.equal(laterSnapshot.counts.openingPositions, 0);
  assert.equal(laterSnapshot.rows.filter(row => row.status === "matches-holding").length, 10);
});

const format: CustomBrokerFormat = {
  kind: "transactions", delimiter: ";", headerRow: 1,
  headerSignature: ["item", "day", "side", "qty", "price", "ref"],
  dateFormat: "DD/MM/YYYY", decimalSeparator: ",",
  columns: { isin: "item", date: "day", action: "side", quantity: "qty", quote: "price", transactionRef: "ref" },
  actionLabels: { acquisto: "buy", vendita: "sell" },
};

test("custom trade review distinguishes overlap, confirmed duplicates, uncertainty and conflicting references", t => {
  const { db, account } = setup(t);
  const instrument = createMetadata(db, "instruments", { name: "Fund", isin: "IT0000000063", assetType: "etf", quotation: "per-unit" });
  db.prepare("INSERT INTO opening_positions VALUES(?,?,?,?,?,?)")
    .run(account.id, instrument.id, "2026-12-12", "10", "50", "Snapshot");
  saveBatch(db, { kind: "transactions", rows: [
    { accountId: account.id, instrumentId: instrument.id, date: "2026-12-13", action: "sell", quantity: "1", quote: "5.5", fee: "0", actualTotal: null, transactionRef: "A" },
  ] });
  const request: BrokerImportRequest = { kind: "broker", format, accountId: account.id, csv: [
    "Item;Day;Side;Qty;Price;Ref",
    "IT0000000063;11/12/2026;Acquisto;1;5,5;Z",
    "IT0000000063;12/12/2026;Acquisto;1;5,5;Y",
    "IT0000000063;13/12/2026;Vendita;1;5,5;A",
    "IT0000000063;13/12/2026;Vendita;1;5,5;B",
    "IT0000000063;13/12/2026;Vendita;1;5,5;B",
    "IT0000000063;13/12/2026;Vendita;1;5,5;",
    "IT0000000063;13/12/2026;Vendita;1;5,6;A",
  ].join("\n") };
  const review = previewImport(db, request);
  assert.deepEqual(review.rows.map(row => row.status), [
    "opening-overlap", "opening-overlap", "already-recorded", "new", "already-recorded", "possible-duplicate", "reference-conflict",
  ]);
  assert.equal(review.canSave, false);
  assert.equal(listRecords(db, "transactions").length, 1);
  request.excludedRows = [8];
  request.duplicates = { [review.rows[5].duplicateKey!]: "skip" };
  const selected = previewImport(db, request);
  assert.equal(selected.canSave, true);
  assert.equal(commitImport(db, { ...request, importId: "trades", reviewToken: selected.reviewToken }).created, 1);
  assert.equal(listRecords(db, "transactions").length, 2);
});

test("saved custom formats contain only reusable mapping and work across accounts", async t => {
  const { db, account } = setup(t);
  const second = createMetadata(db, "accounts", { name: "Second", institution: "Example", kind: "broker" });
  const { app, inject } = await createAuthenticatedApi({ db });
  t.after(() => app.close());
  const create = await inject({ method: "POST", url: "/api/import-formats", payload: {
    name: "Broker trades", format: { ...format, accountId: account.id, csv: "private input" },
  } });
  assert.equal(create.statusCode, 201, create.body);
  const saved = create.json();
  assert.equal(saved.format.accountId, undefined);
  assert.equal(saved.format.csv, undefined);
  const inspect = await inject({ method: "POST", url: "/api/imports/inspect", payload: { csv } });
  assert.equal(inspect.statusCode, 200);
  assert.equal(inspect.json().directa, true);
  assert.equal(inspect.json().suggestedOpeningDate, "2026-12-12");
  const change = await inject({ method: "PATCH", url: `/api/import-formats/${saved.id}`, payload: { name: "Active trades" } });
  assert.equal(change.statusCode, 200);
  assert.equal(change.json().name, "Active trades");
  const source = `Item;Day;Side;Qty;Price;Ref\nIT0000000063;13/12/2026;Acquisto;1;5,5;A`;
  for (const broker of [account, second]) {
    const request = { kind: "broker", csv: source, format: saved.format, accountId: broker.id };
    const pending = await inject({ method: "POST", url: "/api/imports/preview", payload: request });
    assert.equal(pending.statusCode, 200);
    const instrumentKey = pending.json().rows[0].instrumentKey;
    const planned = broker.id === account.id ? { ...request, instruments: {
      [instrumentKey]: { name: "Example ETF", quotation: "per-unit", assetType: "etf" },
    } } : request;
    const preview = await inject({ method: "POST", url: "/api/imports/preview", payload: planned });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.json().canSave, true);
    const result = await inject({ method: "POST", url: "/api/imports", payload: {
      ...planned, importId: broker.id, reviewToken: preview.json().reviewToken,
    } });
    assert.equal(result.statusCode, 201, result.body);
    assert.equal(result.json().counts.transactions, 1);
  }
  assert.equal(listRecords(db, "instruments").length, 1);
  assert.equal(listRecords(db, "transactions").length, 2);
  assert.equal(createBackup(db, { staleDays: 7, priceDateGapDays: 7 }).data.broker_import_formats.length, 1);
  assert.equal((await inject({ method: "DELETE", url: `/api/import-formats/${saved.id}` })).statusCode, 204);
  assert.deepEqual((await inject({ method: "GET", url: "/api/import-formats" })).json(), []);
});
