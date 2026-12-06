import { test } from "node:test";
import assert from "node:assert/strict";
import type { Account, Instrument, Transaction, Holding, WealthPoint } from "@financial-life/domain/contracts";
import { entryTable, effectiveSettlement } from "../apps/web/src/entry-table.ts";
import { emptyTableState, updateTableFilter, queryRows, UNAVAILABLE } from "../apps/web/src/table-query.ts";
import { accountTable, instrumentTable } from "../apps/web/src/metadata-tables.ts";
import { holdingsTable, cashValuationsTable, wealthTable, allocationTable, profitLossTable } from "../apps/web/src/report-tables.ts";
import { cycleTableSort } from "../apps/web/src/table-query.ts";

export const account: Account = { id: "a", name: "Broker A", institution: "Bank", kind: "broker", trackingStart: null, trackingEnd: null, holdsCash: true };
export const instrument: Instrument = { id: "i", name: "Example ETF", isin: "ISIN-I", assetType: "etf", exposure: "equity", quotation: "per-unit", defaultBrokerId: null, market: null, eodhdTicker: null, eodhdExchange: null, eodhdQuotationConfirmed: false };
const transaction: Transaction = { id: "t", accountId: "a", instrumentId: "i", date: "2024-01-01", action: "buy", quantity: "0.1", quote: "0.2", fee: "9", actualTotal: null, withinDayOrder: 1 };

test("saved transactions default to newest date while keeping same-day sequence", () => {
  const definition = entryTable("transactions", [account], [instrument]);
  const rows = [
    { ...transaction, id: "older" },
    { ...transaction, id: "newer-first", date: "2024-01-02" },
    { ...transaction, id: "newer-second", date: "2024-01-02", withinDayOrder: 2 },
  ];
  const ids = (state: ReturnType<typeof emptyTableState>) => queryRows(rows, definition, state).map(row => row.id);
  const initial = emptyTableState();
  assert.deepEqual(ids(initial), ["newer-first", "newer-second", "older"]);
  const ascending = cycleTableSort(initial, "date", definition.defaultSort);
  assert.deepEqual(ids(ascending), ["older", "newer-first", "newer-second"]);
  assert.deepEqual(ids(cycleTableSort(ascending, "date", definition.defaultSort)), ["newer-first", "newer-second", "older"]);
});

test("entry filters use the cell's exact effective settlement including explicit zero", () => {
  assert.equal(effectiveSettlement(transaction, [instrument]), "0.02");
  assert.equal(effectiveSettlement({ ...transaction, quantity: "10000", quote: "98.5" }, [{ ...instrument, quotation: "percentage" }]), "9850");
  assert.equal(effectiveSettlement({ ...transaction, actualTotal: "0" }, [instrument]), "0");
  const definition = entryTable("transactions", [account], [instrument]);
  const state = updateTableFilter(definition, emptyTableState(), "actualTotal", { mode: "range", min: "0,02", max: "0,02" });
  assert.deepEqual(queryRows([transaction], definition, state), [transaction]);
  assert.equal(queryRows([transaction], definition, { ...state, search: "isin-i" }).length, 1);
  const missing = updateTableFilter(definition, emptyTableState(), "transactionRef", { mode: "missing" });
  assert.equal(queryRows([transaction], definition, missing).length, 1);
});

test("saved-record search includes pricing identifiers and account institutions", () => {
  const definition = entryTable("transactions", [{ ...account, institution: "Distinct institution" }], [{ ...instrument, eodhdTicker: "XYZ-TICKER", eodhdExchange: "XETRA" }]);
  for (const search of ["xyz-ticker", "xetra", "distinct institution"]) {
    assert.equal(queryRows([transaction], definition, { ...emptyTableState(), search }).length, 1, search);
  }
});

const holding: Holding = { accountId: "a", accountName: "Broker A", instrumentId: "i", instrumentName: "Example ETF", assetType: "etf", exposure: "equity", quotation: "per-unit", quantity: "1", remainingCost: "8", averageCost: "8", value: null, unrealizedProfitLoss: null, priceDate: null, quote: null };
test("allocation filters use percentage points and profit/loss sorting retains exact values", () => {
  const groups = [{ id: "a", label: "Equity", value: "25", knownSubtotal: "25", percentage: "25" }, { id: "b", label: "Cash", value: null, knownSubtotal: "10", percentage: null }];
  const definition = allocationTable(groups);
  const state = updateTableFilter(definition, emptyTableState(), "percentage", { mode: "range", min: "25", max: "25" });
  assert.deepEqual(queryRows(groups, definition, state).map(row => row.id), ["a"]);
  const missing = updateTableFilter(definition, emptyTableState(), "value", { mode: "missing" });
  assert.deepEqual(queryRows(groups, definition, missing).map(row => row.id), ["b"]);
  const pnl = [{ instrumentId: "a", instrumentName: "A", remainingCost: "1", unrealizedProfitLoss: "100000000000000000000.02", knownProfitLoss: "100000000000000000000.02" }, { instrumentId: "b", instrumentName: "B", remainingCost: "1", unrealizedProfitLoss: "100000000000000000000.01", knownProfitLoss: "100000000000000000000.01" }];
  assert.deepEqual(queryRows(pnl, profitLossTable(pnl), cycleTableSort(emptyTableState(), "unrealizedProfitLoss")).map(row => row.instrumentId), ["b", "a"]);
});
test("report definitions retain unknown values and exclude not-needed dates from Missing", () => {
  const definition = holdingsTable([holding]);
  const state = updateTableFilter(definition, emptyTableState(), "priceDate", { mode: "missing" });
  assert.equal(queryRows([holding], definition, state).length, 1);
  assert.equal(queryRows([{ ...holding, quantity: "0" }], definition, state).length, 0);
  const cash = { accountId: "a", accountName: "Broker A", value: null, sourceDate: null };
  const cashDefinition = cashValuationsTable([cash]);
  assert.equal(queryRows([cash], cashDefinition, updateTableFilter(cashDefinition, emptyTableState(), "value", { mode: "missing" })).length, 1);
  const point: WealthPoint = { date: "2024-01-01", complete: false, total: null, knownSubtotal: "8", investmentValue: "8", cashValue: null, sources: [], missing: ["Cash"] };
  const wealth = wealthTable([point]);
  const complete = updateTableFilter(wealth, emptyTableState(), "complete", { mode: "values", values: [{ value: "true", label: "Complete" }] });
  assert.equal(queryRows([point], wealth, complete).length, 0);
  assert.equal(queryRows([{ ...point, complete: true, total: "8" }], wealth, complete).length, 1);
});

test("observation filters distinguish loaded missing dates from unavailable and not applicable", () => {
  const observations = { loading: false, failed: false, snapshots: {}, prices: {} };
  const missing = accountTable([account], observations);
  const state = updateTableFilter(missing, emptyTableState(), "latestSnapshot", { mode: "missing" });
  assert.equal(queryRows([account], missing, state).length, 1);
  assert.equal(queryRows([{ ...account, holdsCash: false }], missing, state).length, 0);
  for (const context of [{ ...observations, loading: true }, { ...observations, failed: true }]) {
    const definition = accountTable([account], context);
    assert.equal(definition.fields.find(f => f.id === "latestSnapshot")?.value(account), UNAVAILABLE);
    assert.equal(queryRows([account], definition, state).length, 0);
  }
  const definition = instrumentTable([instrument], [account], observations);
  assert.equal(definition.fields.find(f => f.id === "latestPrice")?.value(instrument), null);
  const selected = updateTableFilter(definition, emptyTableState(), "defaultBrokerId", { mode: "values", values: [{ value: "a", label: "Broker A" }, { value: null, label: "Unassigned" }] });
  assert.equal(queryRows([instrument, { ...instrument, id: "j", defaultBrokerId: "a" }], definition, selected).length, 2);
});
