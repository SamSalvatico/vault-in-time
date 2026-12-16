import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { CustomBrokerFormat } from "@financial-life/domain/broker-import";
import { inspectBrokerCsv, parseBrokerCsv, validateCustomBrokerFormat } from "@financial-life/data/node/broker-csv";

const snapshot = readFileSync(new URL("./fixtures/directa-portfolio.csv", import.meta.url), "utf8");

test("Directa locates the holdings table and keeps both listings for a repeated ISIN", () => {
  const inspected = inspectBrokerCsv(snapshot);
  assert.equal(inspected.directa, true);
  assert.equal(inspected.delimiter, ";");
  assert.equal(inspected.headerRow, 8);
  assert.equal(inspected.suggestedOpeningDate, "2026-12-12");
  assert.equal(inspected.samples[0][0], 'Example "Global"; ETF');

  const result = parseBrokerCsv(snapshot, "directa");
  assert.equal(result.kind, "openingPositions");
  assert.equal(result.suggestedOpeningDate, "2026-12-12");
  assert.equal(result.rows.length, 11);
  assert.equal(new Set(result.rows.map(row => row.isin)).size, 10);
  assert.ok(result.rows.every(row => !row.errors.length));
  assert.deepEqual(result.rows.filter(row => row.isin === "IT0000000063").map(row => [
    row.row, row.ticker, row.quantity, row.remainingCost, row.quote,
  ]), [
    [14, "WORLD", "400", "4300.15", "12.55"],
    [18, "X.WORLD", "53", "613.28", "12.6"],
  ]);
  assert.equal(result.rows[0].quantity, "50");
  assert.equal(result.rows[0].remainingCost, "700.15");
  assert.equal(result.rows[0].quotation, "per-unit");
  assert.equal(result.rows[4].quotation, "percentage");
});

test("Directa infers a quotation only when the reported value identifies one convention", () => {
  const csv = snapshot
    .replace(";154,98;", ";154,975;")
    .replace(";458,70;", ";600;")
    .replace(";5,14;0;90;415,38;462,60;", ";0,0001;0;1;415,38;0,005;")
    .replace(";75,75;0;7;", ";-;0;7;")
    .replace(";135,598;-;-;EUR", ";135,598;-;-;USD");
  const result = parseBrokerCsv(csv, "directa");
  assert.equal(result.rows[1].quotation, "per-unit");
  assert.equal(result.rows[2].quotation, undefined);
  assert.equal(result.rows[2].quoteOmitted, "unverified");
  assert.equal(result.rows[3].quotation, undefined);
  assert.equal(result.rows[7].quote, undefined);
  assert.equal(result.rows[7].quoteOmitted, "missing");
  assert.equal(result.rows[7].errors.length, 0);
  assert.equal(result.rows[8].quotation, undefined);
});

test("Directa uses Bid to identify the quotation convention and keeps Prezzo as the quote", () => {
  const rows = parseBrokerCsv([
    "Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Bid;Divisa",
    "Fund;FUND;IT0000000014;43,25;3;120;129,60;43,20;EUR",
    "Bond;BOND;IT0000000055;98,52;1000;975,12;994,50;99,45;EUR",
    "Ambiguous;AMB;IT0000000063;40;3;120;120;4000;EUR",
    "No bid;NONE;IT0000000022;40;3;120;120;-;EUR",
    "No quote;NOQUOTE;IT0000000030;-;3;120;129,60;43,20;EUR",
  ].join("\n"), "directa").rows;

  assert.deepEqual(rows.map(({ quote, quotation, quoteOmitted }) => [quote, quotation, quoteOmitted]), [
    ["43.25", "per-unit", undefined],
    ["98.52", "percentage", undefined],
    ["40", undefined, "unverified"],
    ["40", "per-unit", undefined],
    [undefined, "per-unit", "missing"],
  ]);
});

test("Directa preserves the source number of malformed financial rows", () => {
  const result = parseBrokerCsv(snapshot.replace(
    ";7;120,43;",
    ";seven;120,43;",
  ).replace(
    "Example Bonds ETF;EBOND;IT0000000048;5,14;0;90;415,38;462,60;47,22;11,37;0;4,615;-;-;EUR",
    "Example Bonds ETF;EBOND",
  ), "directa");
  assert.equal(result.rows.length, 11);
  assert.ok(result.rows[1].errors.some(error => error.row === 10 && error.field === "quantity"));
  assert.ok(result.rows[3].errors.some(error => error.row === 12));
});

test("Directa keeps a malformed final record visible when its totals fields are invalid", () => {
  const csv = snapshot.replace("5500,99;5600,10", "missing;not a value");
  const result = parseBrokerCsv(csv, "directa");
  assert.equal(result.rows.length, 12);
  assert.equal(result.rows.at(-1)?.row, 20);
  assert.ok(result.rows.at(-1)?.errors.some(error => error.field === "remainingCost"));
});

test("custom transaction mapping uses the selected locale, action labels and source row", () => {
  const csv = '\uFEFFBroker report\n\nWhat;When;Listing;Amount;Price;Fee;Settled;Text;Execution\n"Bought";28-02-2026;abc;1.234,010;2,40;0,55;2962,174;"first line\nsecond; line";exec-01\nDividend;01-03-2026;abc;1;2;;;;';
  const inspect = inspectBrokerCsv(csv);
  assert.equal(inspect.headerRow, 3);
  assert.equal(inspect.delimiter, ";");
  const format: CustomBrokerFormat = {
    kind: "transactions", delimiter: ";", headerRow: 3, headerSignature: inspect.headerSignature,
    dateFormat: "DD-MM-YYYY", decimalSeparator: ",",
    columns: { action: "What", date: "When", ticker: "Listing", quantity: "Amount", quote: "Price", fee: "Fee",
      actualTotal: "Settled", note: "Text", transactionRef: "Execution" },
    actionLabels: { Bought: "buy" },
  };
  const result = parseBrokerCsv(csv, format);
  assert.deepEqual(result.rows[0], {
    row: 4, action: "buy", actionLabel: "Bought", date: "2026-02-28", ticker: "abc", quantity: "1234.01", quote: "2.4",
    fee: "0.55", actualTotal: "2962.174", note: "first line\nsecond; line", transactionRef: "exec-01", errors: [],
  });
  assert.equal(result.rows[1].actionLabel, "Dividend");
  assert.ok(result.rows[1].errors.some(error => error.row === 6 && error.field === "action"));
  assert.throws(() => parseBrokerCsv(csv.replace("Listing", "Instrument"), format), /headers/i);
});

test("custom opening positions allow missing cost but distinguish it from zero", () => {
  const csv = 'Code,Qty,Cost,Date\nab1234567890,3,,2026-02-28\nAB1234567891,7,0,2026-02-28\nAB1234567892,-1,5,2026-02-29';
  const format: CustomBrokerFormat = {
    kind: "openingPositions", delimiter: ",", headerRow: 1, headerSignature: inspectBrokerCsv(csv).headerSignature,
    dateFormat: "YYYY-MM-DD", decimalSeparator: ".",
    columns: { isin: "Code", quantity: "Qty", remainingCost: "Cost", date: "Date" },
  };
  const result = parseBrokerCsv(csv, format);
  assert.equal(result.rows[0].isin, "AB1234567890");
  assert.equal(result.rows[0].remainingCost, undefined);
  assert.equal(result.rows[1].remainingCost, "0");
  assert.equal(result.rows[2].errors.length, 2);
});

test("custom instrument mappings allow missing classifications for review", () => {
  const csv = "Identifier\tLabel\nAB1234567890\tExample";
  const format: CustomBrokerFormat = {
    kind: "instruments", delimiter: "\t", headerRow: 1, headerSignature: inspectBrokerCsv(csv).headerSignature,
    dateFormat: "YYYY-MM-DD", decimalSeparator: ".",
    columns: { isin: "Identifier", name: "Label" },
  };
  assert.deepEqual(parseBrokerCsv(csv, format).rows, [{
    row: 2, isin: "AB1234567890", name: "Example", errors: [],
  }]);
  assert.throws(() => validateCustomBrokerFormat({ ...format, columns: { name: "Removed" } }), /column/i);
  assert.throws(() => validateCustomBrokerFormat({ ...format, decimalSeparator: "#" }), /decimal/i);
});

test("inspection honors explicit delimiter and physical header row", () => {
  const csv = '\n\n"Portfolio, from broker"\nName;ISIN\n"Name, including comma";AB1234567890';
  const inspected = inspectBrokerCsv(csv, { delimiter: ";", headerRow: 4 });
  assert.deepEqual(inspected.headers, ["Name", "ISIN"]);
  assert.deepEqual(inspected.samples, [["Name, including comma", "AB1234567890"]]);
});
