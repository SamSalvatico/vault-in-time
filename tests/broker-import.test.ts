import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDatabase } from "@financial-life/data/node/db";
import { previewImport, commitImport } from "@financial-life/data/node/imports";
import { createMetadata, listRecords, saveBatch } from "@financial-life/data/node/records";
import { Decimal } from "@financial-life/domain/finance";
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
  const request: BrokerImportRequest = { kind: "broker", csv, fileName: "portfolio.csv", format: "directa", accountId: account.id, openingDate: "2026-12-12" };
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
  assert.equal(opening.remainingCost, sourceRows.reduce((total, row) => total.plus(row.values.remainingCost!), new Decimal(0)).toString());
  assert.match(opening.sourceReference, /portfolio\.csv.*row/i);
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
  assert.equal(saved.notes, undefined);
  const inspect = await inject({ method: "POST", url: "/api/imports/inspect", payload: { csv } });
  assert.equal(inspect.statusCode, 200);
  assert.equal(inspect.json().directa, true);
  assert.equal(inspect.json().suggestedOpeningDate, "2026-12-12");
  const change = await inject({ method: "PATCH", url: `/api/import-formats/${saved.id}`, payload: { name: "Active trades" } });
  assert.equal(change.statusCode, 200);
  assert.equal(change.json().name, "Active trades");
  const formatPath = `/api/import-formats/${saved.id}`;
  const invalidNotes = await inject({ method: "PATCH", url: formatPath, payload: { notes: { en: " ", it: "Scarica le operazioni" } } });
  assert.equal(invalidNotes.statusCode, 422, invalidNotes.body);
  const notes = { en: "Export trades as CSV" };
  const addNotes = await inject({ method: "PATCH", url: formatPath, payload: { notes: { en: ` ${notes.en} `, it: " " } } });
  assert.equal(addNotes.statusCode, 200, addNotes.body);
  assert.deepEqual(addNotes.json().notes, notes);
  const updateMapping = await inject({ method: "PATCH", url: formatPath, payload: { format: saved.format } });
  assert.equal(updateMapping.statusCode, 200, updateMapping.body);
  const [withNotes] = (await inject({ method: "GET", url: "/api/import-formats" })).json();
  assert.deepEqual(withNotes.notes, notes);
  assert.deepEqual(withNotes.format, saved.format);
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
    assert.equal(result.json().counts.prices, broker.id === account.id ? 1 : 0);
  }
  assert.equal(listRecords(db, "instruments").length, 1);
  assert.equal(listRecords(db, "transactions").length, 2);
  assert.equal(createBackup(db, { staleDays: 7, priceDateGapDays: 7 }).data.broker_import_formats.length, 1);
  const clearNotes = await inject({ method: "PATCH", url: formatPath, payload: { notes: { en: "", it: "" } } });
  assert.equal(clearNotes.statusCode, 200, clearNotes.body);
  assert.equal(clearNotes.json().notes, undefined);
  assert.equal((await inject({ method: "DELETE", url: `/api/import-formats/${saved.id}` })).statusCode, 204);
  assert.deepEqual((await inject({ method: "GET", url: "/api/import-formats" })).json(), []);
});

test("combined review keeps saved quotes by default and binds replacement to the reviewed observation", t => {
  const { db, account } = setup(t);
  const instrument = createMetadata(db, "instruments", {
    name: "Tracked ETF", isin: "IT0000000063", assetType: "etf", quotation: "per-unit",
  });
  const date = "2026-12-12";
  const price = { instrumentId: instrument.id, date, quote: "1" };
  saveBatch(db, { kind: "prices", rows: [price] });
  const initial: BrokerImportRequest = { kind: "broker", csv, format: "directa", accountId: account.id, openingDate: date };
  const draft = previewImport(db, initial);
  const request = { ...initial, excludedRows: draft.rows.filter(row => row.values.isin !== instrument.isin).map(row => row.row) };
  const review = previewImport(db, request);
  const quote = review.rows.find(row => row.quoteReview)?.quoteReview;
  assert.ok(quote);
  assert.equal(quote.saved, "1");
  assert.equal(review.counts.priceReplacements, 0);
  assert.equal(quote.selection, "keep");

  const replace = { ...request, quotes: { [quote.key]: String(quote.options[0].row) } };
  const planned = previewImport(db, replace);
  assert.equal(planned.counts.priceReplacements, 1);
  db.prepare("UPDATE prices SET quote='2' WHERE instrument_id=?").run(instrument.id);
  assert.throws(() => commitImport(db, { ...replace, reviewToken: planned.reviewToken, importId: "stale-price" }), { code: "review_required" });
  assert.equal(listRecords(db, "openingPositions").length, 0);
  assert.equal(listRecords(db, "prices")[0].quote, "2");
});

test("a failed final write rolls back broker instruments, positions, and receipts", t => {
  const { db, account } = setup(t);
  const source: BrokerImportRequest = {
    kind: "broker",
    format: {
      kind: "openingPositions", delimiter: ";", headerRow: 1,
      headerSignature: ["name", "asset", "convention", "quantity", "cost"],
      dateFormat: "YYYY-MM-DD", decimalSeparator: ",",
      columns: { name: "name", assetType: "asset", quotation: "convention", quantity: "quantity", remainingCost: "cost" },
    },
    accountId: account.id,
    openingDate: "2026-12-12",
    csv: "Name;Asset;Convention;Quantity;Cost\nFirst;etf;per-unit;3;0\nSecond;etf;per-unit;1,5;12,34",
  };
  const review = previewImport(db, source);
  assert.equal(review.canSave, true);
  assert.equal(review.counts.openingPositions, 2);
  assert.equal(review.counts.instruments, 2);
  db.exec(`CREATE TRIGGER reject_second_opening BEFORE INSERT ON opening_positions
    WHEN NEW.remaining_cost='12.34' BEGIN SELECT RAISE(ABORT, 'rejected opening'); END;`);
  const request = { ...source, importId: "atomic-position", reviewToken: review.reviewToken };
  assert.throws(() => commitImport(db, request), /rejected opening/);
  assert.equal(listRecords(db, "instruments").length, 0);
  assert.equal(listRecords(db, "openingPositions").length, 0);
  db.exec("DROP TRIGGER reject_second_opening");
  assert.equal(commitImport(db, request).counts?.openingPositions, 2);
  assert.ok(listRecords(db, "openingPositions").some(opening => opening.remainingCost === "0"));
});

test("Directa offers Prezzo once the instrument supplies an unresolved quotation convention", t => {
  const { db, account } = setup(t);
  const request: BrokerImportRequest = { kind: "broker", format: "directa", accountId: account.id, openingDate: "2026-12-12",
    csv: "Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Bid;Divisa\nFund;FUND;IT0000000014;43,25;3;120;130;-;EUR",
  };
  const unresolved = previewImport(db, request);
  assert.equal(unresolved.rows[0].status, "needs-instrument");
  assert.equal(unresolved.rows[0].suggestedQuotation, undefined);
  assert.equal(unresolved.rows[0].quoteReview, undefined);

  const decision = { name: "Fund", isin: "IT0000000014", assetType: "etf", quotation: "per-unit" } as const;
  const created = previewImport(db, { ...request, instruments: { "isin:IT0000000014": decision } });
  assert.equal(created.rows[0].quoteReview?.options[0].quote, "43.25");
  assert.equal(created.rows[0].values.quoteOmitted, undefined);
  assert.equal(created.canSave, true);

  createMetadata(db, "instruments", decision);
  const matched = previewImport(db, request);
  assert.equal(matched.rows[0].quoteReview?.options[0].quote, "43.25");
  assert.equal(matched.rows[0].values.quoteOmitted, undefined);
  assert.equal(matched.canSave, true);
});

test("Directa blocks a quote when Bid identifies a convention that conflicts with the instrument", t => {
  const { db, account } = setup(t);
  createMetadata(db, "instruments", { name: "Fund", isin: "IT0000000014", assetType: "etf", quotation: "per-unit" });
  const request: BrokerImportRequest = { kind: "broker", format: "directa", accountId: account.id, openingDate: "2026-12-12",
    csv: "Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Bid;Divisa\nFund;FUND;IT0000000014;98,52;1000;975,12;994,50;99,45;EUR",
  };
  const preview = previewImport(db, request);
  assert.equal(preview.rows[0].suggestedQuotation, "percentage");
  assert.equal(preview.errors[0]?.field, "quotation");
  assert.equal(preview.rows[0].quoteReview, undefined);
  assert.equal(preview.canSave, false);
});

test("two source ISINs cannot be combined into one instrument without an ISIN", t => {
  const { db, account } = setup(t);
  const instrument = createMetadata(db, "instruments", { name: "Fund", assetType: "etf", quotation: "per-unit" });
  const request: BrokerImportRequest = {
    kind: "broker", csv: "ISIN;Quantity;Cost\nIT0000000014;1;100\nIT0000000022;2;200",
    format: {
      kind: "openingPositions", delimiter: ";", headerRow: 1, headerSignature: ["isin", "quantity", "cost"],
      dateFormat: "YYYY-MM-DD", decimalSeparator: ",",
      columns: { isin: "ISIN", quantity: "Quantity", remainingCost: "Cost" },
    },
    accountId: account.id, openingDate: "2026-12-12",
    instruments: {
      "isin:IT0000000014": { matchId: instrument.id },
      "isin:IT0000000022": { matchId: instrument.id },
    },
  };
  const reviewed = previewImport(db, request);
  assert.equal(reviewed.canSave, false);
  assert.equal(reviewed.rows[1].status, "error");
  assert.match(reviewed.rows[1].message ?? "", /different source ISIN/i);
  const corrected = previewImport(db, { ...request, excludedRows: [2] });
  assert.equal(corrected.canSave, true);
  assert.equal(corrected.counts.openingPositions, 1);
});

test("quote approval belongs to the reviewed instrument when matching a ticker", t => {
  const { db, account } = setup(t);
  const first = createMetadata(db, "instruments", { name: "First ETF", assetType: "etf", quotation: "per-unit" });
  const second = createMetadata(db, "instruments", { name: "Second ETF", assetType: "etf", quotation: "per-unit" });
  const request: BrokerImportRequest = {
    kind: "broker", csv: "Symbol;Quantity;Cost;Quote\nITEM;1;100;115",
    format: {
      kind: "openingPositions", delimiter: ";", headerRow: 1, headerSignature: ["symbol", "quantity", "cost", "quote"],
      dateFormat: "YYYY-MM-DD", decimalSeparator: ".",
      columns: { ticker: "Symbol", quantity: "Quantity", remainingCost: "Cost", quote: "Quote" },
    },
    accountId: account.id, openingDate: "2026-12-12",
    instruments: { "ticker:item": { matchId: first.id } },
  };
  const reviewed = previewImport(db, request).rows[0].quoteReview;
  assert.ok(reviewed);
  request.quotes = { [reviewed.key]: "2" };
  assert.equal(previewImport(db, request).counts.prices, 1);
  request.instruments = { "ticker:item": { matchId: second.id } };
  const changed = previewImport(db, request);
  assert.notEqual(changed.rows[0].quoteReview?.key, reviewed.key);
  assert.equal(changed.counts.prices, 0);
});

test("rows with the same ticker and different names do not share a pending instrument", t => {
  const { db, account } = setup(t);
  const request: BrokerImportRequest = {
    kind: "broker", csv: "Ticker;Name;Type;Quotation;Quantity;Cost\nABC;Alpha;stock;per-unit;1;10\nABC;Beta;stock;per-unit;2;30",
    format: {
      kind: "openingPositions", delimiter: ";", headerRow: 1,
      headerSignature: ["ticker", "name", "type", "quotation", "quantity", "cost"],
      dateFormat: "YYYY-MM-DD", decimalSeparator: ".",
      columns: { ticker: "Ticker", name: "Name", assetType: "Type", quotation: "Quotation", quantity: "Quantity", remainingCost: "Cost" },
    },
    accountId: account.id, openingDate: "2026-12-12",
  };
  const reviewed = previewImport(db, request);
  assert.equal(reviewed.counts.instruments, 2);
  assert.equal(reviewed.counts.openingPositions, 2);
  assert.notEqual(reviewed.rows[0].instrumentKey, reviewed.rows[1].instrumentKey);
  commitImport(db, { ...request, importId: "shared-ticker", reviewToken: reviewed.reviewToken });
  assert.deepEqual(listRecords(db, "instruments").map(instrument => instrument.name), ["Alpha", "Beta"]);
});
