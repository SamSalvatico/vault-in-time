import { Decimal as BaseDecimal } from "decimal.js";
import type { Account, Instrument, EntryKind, Transaction, Price, CashSnapshot } from "@financial-life/domain/contracts";
import type { TableDefinition, TableField } from "./table-query.ts";

const Decimal = BaseDecimal.clone({ precision: 40 });
export type EntryRecord = Transaction | Price | CashSnapshot;
export function effectiveSettlement(row: Transaction, instruments: readonly Instrument[]): string {
  return row.actualTotal ?? new Decimal(row.quantity).times(row.quote)
    .div(instruments.find(i => i.id === row.instrumentId)?.quotation === "percentage" ? 100 : 1).toString();
}

export function entryTable(kind: EntryKind, accounts: readonly Account[], instruments: readonly Instrument[]): TableDefinition<EntryRecord> {
  const accountNames = new Map(accounts.map(a => [a.id, a.name]));
  const instrumentNames = new Map(instruments.map(i => [i.id, i.name]));
  const accountDetails = new Map(accounts.map(a => [a.id, a]));
  const instrumentDetails = new Map(instruments.map(i => [i.id, i]));
  const fields: TableField<EntryRecord>[] = [
    { id: "date", label: "Date", type: "date", value: row => row.date },
  ];
  if (kind !== "prices") fields.push({ id: "accountId", label: "Account", type: "choice", value: row => "accountId" in row ? row.accountId : null,
    sortValue: row => "accountId" in row ? accountNames.get(row.accountId) ?? row.accountId : null,
    options: accounts.map(a => ({ value: a.id, label: a.name })) });
  if (kind !== "cash") fields.push({ id: "instrumentId", label: "Instrument", type: "choice", value: row => "instrumentId" in row ? row.instrumentId : null,
    sortValue: row => "instrumentId" in row ? instrumentNames.get(row.instrumentId) ?? row.instrumentId : null,
    options: instruments.map(i => ({ value: i.id, label: i.name })) });
  if (kind === "transactions") fields.push(
    { id: "withinDayOrder", label: "Order", type: "decimal", filterable: false, value: row => "withinDayOrder" in row ? row.withinDayOrder : null },
    { id: "action", label: "Action", type: "choice", value: row => "action" in row ? row.action : null, options: ["buy", "sell", "redemption"].map(value => ({ value, label: value, localize: true })) },
    { id: "quantity", label: "Quantity / nominal", type: "decimal", value: row => "quantity" in row ? row.quantity : null },
  );
  fields.push(kind === "cash"
    ? { id: "balance", label: "Balance", type: "decimal", unit: "EUR", value: row => "balance" in row ? row.balance : null }
    : { id: "quote", label: "Quote", type: "decimal", value: row => "quote" in row ? row.quote : null });
  if (kind === "transactions") fields.push(
    { id: "fee", label: "Fee", type: "decimal", unit: "EUR", value: row => "fee" in row ? row.fee : null },
    { id: "actualTotal", label: "Amount", type: "decimal", unit: "EUR", value: row => "action" in row ? effectiveSettlement(row, instruments) : null },
    { id: "transactionRef", label: "Transaction reference", type: "text", nullable: true, value: row => "action" in row ? row.transactionRef ?? null : null },
  );
  return { id: "saved-" + kind, label: "Saved " + (kind === "cash" ? "cash snapshots" : kind), fields,
    defaultSort: { field: "date", direction: "desc" },
    search: row => {
      const account = "accountId" in row ? accountDetails.get(row.accountId) : undefined;
      const instrument = "instrumentId" in row ? instrumentDetails.get(row.instrumentId) : undefined;
      return ["id" in row ? row.id : null, account?.id, account?.name, account?.institution,
        instrument?.id, instrument?.name, instrument?.isin, instrument?.eodhdTicker, instrument?.eodhdExchange,
        "action" in row ? row.transactionRef : null];
    },
  };
}
