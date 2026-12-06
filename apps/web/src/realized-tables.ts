import type { RealizedAmounts, RealizedDisposal } from "@financial-life/domain/realized";
import type { TableDefinition, TableField } from "./table-query.ts";

export function realizedAmountFields<Row extends RealizedAmounts>(): TableField<Row>[] {
  return ([
    ["netProceeds", "Net proceeds", "EUR"], ["allocatedCost", "Allocated purchase cost", "EUR"],
    ["fees", "Disposal fees", "EUR"], ["profitLoss", "Realized profit/loss", "EUR"], ["percentage", "Profit/loss percentage", "%"],
  ] as const).map(([id, label, unit]) => ({ id, label, unit, type: "decimal", value: row => row[id], nullable: id === "percentage" }));
}
export function realizedDisposalsTable(rows: readonly RealizedDisposal[]): TableDefinition<RealizedDisposal> {
  const choices = (field: "account" | "instrument") => [...new Map(rows.map(row => [row[`${field}Id`], row[`${field}Name`]])).entries()].map(([value, label]) => ({ value, label }));
  return { id: "report-realized-disposals", label: "Realized disposal details",
    defaultSort: { field: "date", direction: "desc" },
    search: row => [row.transactionId, row.accountId, row.accountName, row.instrumentId, row.instrumentName], fields: [
      { id: "date", label: "Date", type: "date", value: row => row.date },
      { id: "account", label: "Account", type: "choice", value: row => row.accountId, sortValue: row => row.accountName, options: choices("account") },
      { id: "instrument", label: "Instrument", type: "choice", value: row => row.instrumentId, sortValue: row => row.instrumentName, options: choices("instrument") },
      { id: "action", label: "Action", type: "choice", value: row => row.action, options: [{ value: "sell", label: "Sale", localize: true }, { value: "redemption", label: "Redemption", localize: true }] },
      { id: "quantity", label: "Quantity / nominal", type: "decimal", value: row => row.quantity },
      ...realizedAmountFields<RealizedDisposal>(),
      { id: "actualTotal", label: "Actual settlement", type: "decimal", unit: "EUR", nullable: true, value: row => row.actualTotal },
    ] };
}
