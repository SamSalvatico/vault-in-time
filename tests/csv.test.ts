import { test } from "node:test";
import assert from "node:assert/strict";
import { parseImportCsv } from "@financial-life/data/node/csv";
import { csvTemplate, importFormats } from "@financial-life/domain/imports";

test("CSV accepts reordered headers, BOM, blank records and 300 records", () => {
  const p = parseImportCsv({ kind: "cash", csv: "\uFEFFbalance,account,date\r\n1.00,Broker,2024-01-01\r\n" });
  assert.deepEqual(p.errors, []);
  assert.equal(p.rows[0].values.balance, "1.00");
  assert.equal(p.rows[0].row, 1);
  assert.equal(csvTemplate("instruments"), "name,asset_type,quotation,id,isin,exposure,default_broker,market,eodhd_ticker,eodhd_exchange\r\n");
  assert.equal(importFormats.transactions.columns.find(c => c.header === "transaction_ref")!.required, false);
  const rows = "date,account,balance\n" + Array(300).fill("2024-01-01,Broker,1").join("\n");
  assert.equal(parseImportCsv({ kind: "cash", csv: rows }).rows.length, 300);
  assert.ok(parseImportCsv({ kind: "cash", csv: rows + "\n2024-01-01,Broker,1" }).errors.length);
});

test("CSV rejects invalid structure and strict scalar formats", () => {
  for (const csv of [
    "date,account,balance\n", "account,balance\nBroker,1", "date,account,balance,x\n2024-01-01,Broker,1,x", "date,date,account,balance\n2024-01-01,2024-01-01,Broker,1",
    "date,account,balance\n2024-01-01,Broker", "date,account,balance\n2024-01-01,Broker,\"1,2\"", "date,account,balance\n2024-02-30,Broker,1", "date,account,balance\n01/01/2024,Broker,1", "date,account,balance\n2024-01-01,,1", "date,account,balance,currency\n2024-01-01,Broker,1,USD", "date,account,balance\n2024-01-01,\"bad,1",
  ]) assert.ok(parseImportCsv({ kind: "cash", csv }).errors.length, csv);
});

test("CSV reports one header error when the file has more columns than its format", () => {
  const parsed = parseImportCsv({
    kind: "cash",
    csv: "date,account,balance,currency,bank_reference,source\n2024-01-01,Broker,1,EUR,42,Statement",
  });
  assert.deepEqual(parsed.rows, []);
  assert.deepEqual(parsed.errors.map(error => error.messageKey), ["csvUnknownHeader"]);
});

test("quoted multiline notes preserve text", () => {
  const csv = 'date,account,instrument,action,quantity,quote,note\n2024-01-01,Broker,ETF,buy,1,2,"  first,\n""second""  "';
  const p = parseImportCsv({ kind: "transactions", csv });
  assert.deepEqual(p.errors, []);
  assert.equal(p.rows[0].values.note, '  first,\n"second"  ');
});

test("all templates document the literal required and optional column contracts", () => {
  const expected = {
    accounts: [["name", "institution", "kind"], ["id", "tracking_start", "tracking_end"]],
    instruments: [["name", "asset_type", "quotation"], ["id", "isin", "exposure", "default_broker", "market", "eodhd_ticker", "eodhd_exchange"]],
    cash: [["date", "account", "balance"], ["currency"]],
    transactions: [["date", "account", "instrument", "action", "quantity", "quote"], ["fee", "actual_total", "note", "transaction_ref", "currency"]],
    prices: [["date", "instrument", "quote"], ["currency"]],
  } as const;
  for (const kind of Object.keys(expected) as (keyof typeof expected)[]) {
    const [required, optional] = expected[kind];
    const columns = importFormats[kind].columns;
    assert.deepEqual(columns.filter(c => c.required).map(c => c.header), required);
    assert.deepEqual(columns.filter(c => !c.required).map(c => c.header), optional);
    assert.equal(csvTemplate(kind), [...required, ...optional].join(",") + "\r\n");
    for (const column of columns) for (const field of [column.description, column.format, column.blank, column.example]) assert.ok(field.trim());
  }
});

test("CSV rejects invalid enums and overlong text and numeric cells", () => {
  const samples = [
    { kind: "accounts" as const, csv: "name,institution,kind\nA,B,invalid" },
    { kind: "instruments" as const, csv: "name,asset_type,quotation\nA,etf,invalid" },
    { kind: "cash" as const, csv: `date,account,balance\n2024-01-01,${"a".repeat(1001)},1` },
    { kind: "cash" as const, csv: `date,account,balance\n2024-01-01,A,${"1".repeat(1001)}` },
    { kind: "transactions" as const, csv: `date,account,instrument,action,quantity,quote,note\n2024-01-01,A,I,buy,1,2,${"a".repeat(10001)}` },
  ];
  for (const source of samples) assert.ok(parseImportCsv(source).errors.length, source.kind);
});

test("blank records do not count and ordinary values are normalized", () => {
  const p = parseImportCsv({ kind: "instruments", csv: "name,asset_type,quotation,isin\n\n Example ,bond,percentage,  ie00abc  \n\n" });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.rows, [{ row: 1, values: { name: "Example", asset_type: "bond", quotation: "percentage", isin: "IE00ABC" } }]);
});

test("whitespace-only notes still respect the note length limit", () => {
 const csv = `date,account,instrument,action,quantity,quote,note\n2024-01-01,A,I,buy,1,2,"${" ".repeat(10001)}"`;
 assert.ok(parseImportCsv({ kind: "transactions", csv }).errors.some(e => e.field === "note"));
});
