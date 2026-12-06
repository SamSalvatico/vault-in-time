import { Decimal } from "decimal.js";
import { assetTypes, exposureLabels } from "@financial-life/domain/contracts";
import type { Holding, CashValuation, WealthPoint } from "@financial-life/domain/contracts";
import { UNAVAILABLE } from "./table-query.ts";
import type { TableDefinition, TableField, TableChoice, TableValue } from "./table-query.ts";
import type { AllocationGroup, InstrumentProfitLoss } from "./report-data.ts";

const choices = (entries: readonly (readonly [string, string])[]): TableChoice[] => [...new Map(entries).entries()].map(([value, label]) => ({ value, label }));
const number = <Row,>(id: string, label: string, value: (row: Row) => TableValue, nullable = true, unit?: string): TableField<Row> => ({ id, label, type: "decimal", value, nullable, unit });

export function holdingsTable(rows: readonly Holding[]): TableDefinition<Holding> {
  return { id: "report-holdings", label: "Dated holdings", search: row => [row.accountId, row.accountName, row.instrumentId, row.instrumentName], fields: [
    { id: "instrumentName", label: "Instrument name", type: "text", filterable: false, value: row => row.instrumentName },
    { id: "accountId", label: "Account", type: "choice", value: row => row.accountId, sortValue: row => row.accountName, options: choices(rows.map(row => [row.accountId, row.accountName])) },
    { id: "instrumentId", label: "Instrument", type: "choice", value: row => row.instrumentId, sortValue: row => row.instrumentName, options: choices(rows.map(row => [row.instrumentId, row.instrumentName])) },
    { id: "assetType", label: "Asset type", type: "choice", value: row => row.assetType, options: assetTypes.map(value => ({ value, label: value.toUpperCase(), localize: true })) },
    { id: "exposure", label: "Exposure", type: "choice", value: row => row.exposure, options: Object.entries(exposureLabels).map(([value, label]) => ({ value, label, localize: true })) },
    number("quantity", "Quantity / nominal", row => row.quantity, false),
    number("averageCost", "Average cost", row => row.averageCost, true, "EUR"),
    number("remainingCost", "Purchase cost", row => row.remainingCost, false, "EUR"),
    number("value", "Recorded value", row => row.value, true, "EUR"),
    number("unrealizedProfitLoss", "Unrealized P/L", row => row.unrealizedProfitLoss, true, "EUR"),
    number("quote", "Recorded quote", row => row.quote),
    { id: "priceDate", label: "Price date", type: "date", nullable: true, value: row => row.priceDate ?? (new Decimal(row.quantity).isZero() ? UNAVAILABLE : null) },
  ] };
}

export function cashValuationsTable(rows: readonly CashValuation[]): TableDefinition<CashValuation> {
  return { id: "report-cash", label: "Cash valuations", search: row => [row.accountId, row.accountName], fields: [
    { id: "accountId", label: "Account", type: "choice", value: row => row.accountId, sortValue: row => row.accountName, options: choices(rows.map(row => [row.accountId, row.accountName])) },
    number("value", "Balance", row => row.value, true, "EUR"),
    { id: "sourceDate", label: "Snapshot date", type: "date", nullable: true, value: row => row.sourceDate },
  ] };
}

export function wealthTable(rows: readonly WealthPoint[]): TableDefinition<WealthPoint> {
  return { id: "report-wealth", label: "Wealth observations", defaultSort: { field: "date", direction: "desc" },
    search: row => row.sources.map(source => source.component), fields: [
    { id: "date", label: "Date", type: "date", value: row => row.date },
    { id: "complete", label: "Valuation", type: "choice", value: row => row.complete, options: [{ value: "true", label: "Complete", localize: true }, { value: "false", label: "Incomplete", localize: true }] },
    number("investmentValue", "Investments", row => row.investmentValue, true, "EUR"),
    number("cashValue", "Cash", row => row.cashValue, true, "EUR"),
    number("total", "Combined valuation", row => row.total, true, "EUR"),
  ] };
}

export function allocationTable(rows: readonly AllocationGroup[]): TableDefinition<AllocationGroup> {
  return { id: "report-allocation", label: "Allocation values", search: row => [row.id, row.label], fields: [
    { id: "id", label: "Group", type: "choice", value: row => row.id, sortValue: row => row.label, options: choices(rows.map(row => [row.id, row.label])) },
    number("value", "Recorded value", row => row.value, true, "EUR"),
    number("percentage", "Share of selected total", row => row.percentage, true, "%"),
  ] };
}
export function profitLossTable(rows: readonly InstrumentProfitLoss[]): TableDefinition<InstrumentProfitLoss> {
  return { id: "report-profit-loss", label: "Instrument unrealized profit/loss", search: row => [row.instrumentId, row.instrumentName], fields: [
    { id: "instrumentId", label: "Instrument", type: "choice", value: row => row.instrumentId, sortValue: row => row.instrumentName, options: choices(rows.map(row => [row.instrumentId, row.instrumentName])) },
    number("remainingCost", "Remaining purchase cost", row => row.remainingCost, false, "EUR"),
    number("unrealizedProfitLoss", "Unrealized profit/loss", row => row.unrealizedProfitLoss, true, "EUR"),
  ] };
}
