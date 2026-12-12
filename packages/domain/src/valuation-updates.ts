import type { CashSnapshot, EntryRow, HoldingsReport, Price, Quotation } from "./contracts.ts";

export type ValueKind = "cash" | "prices";

export type ValuationInput = {
  key: string;
  kind: ValueKind;
  id: string;
  name: string;
  accounts: string[];
  date: string | null;
  amount: string | null;
  calculatedValue?: string;
  quotation?: Quotation;
};

export function valueKey(kind: ValueKind, id: string) {
  return `${kind}:${id}`;
}

export function valuationInputs(report: HoldingsReport): ValuationInput[] {
  const cash = report.cash.map<ValuationInput>(row => ({
    key: valueKey("cash", row.accountId),
    kind: "cash",
    id: row.accountId,
    name: row.accountName,
    accounts: [],
    date: row.sourceDate,
    amount: row.snapshotBalance ?? row.value,
    ...(row.calculated && row.value !== null ? { calculatedValue: row.value } : {}),
  }));
  const prices = new Map<string, ValuationInput>();
  for (const holding of report.holdings) {
    if (holding.quantity === "0") continue;
    const existing = prices.get(holding.instrumentId);
    if (existing) existing.accounts.push(holding.accountName);
    else prices.set(holding.instrumentId, {
      key: valueKey("prices", holding.instrumentId),
      kind: "prices",
      id: holding.instrumentId,
      name: holding.instrumentName,
      accounts: [holding.accountName],
      date: holding.priceDate,
      amount: holding.quote,
      quotation: holding.quotation,
    });
  }
  return [...cash, ...prices.values()];
}

export function observationDraft(item: ValuationInput, date: string, amount: string): CashSnapshot | Price {
  return item.kind === "cash"
    ? { accountId: item.id, date, balance: amount }
    : { instrumentId: item.id, date, quote: amount };
}

export function observationAmount(record: CashSnapshot | Price) {
  return "balance" in record ? record.balance : record.quote;
}

export function rememberObservations(previous: ReadonlyMap<string, EntryRow>, records: readonly (CashSnapshot | Price)[]) {
  const next = new Map(previous);
  for (const row of records) {
    const key = "balance" in row ? valueKey("cash", row.accountId) : valueKey("prices", row.instrumentId);
    next.set(key, row);
  }
  return next;
}

export function valuationUpdateGroups(
  report: HoldingsReport,
  skipped?: ReadonlySet<string>,
  saved?: ReadonlyMap<string, EntryRow>,
) {
  const groups = {
    missingCount: 0,
    missing: [] as ValuationInput[],
    cash: [] as ValuationInput[],
    prices: [] as ValuationInput[],
    saved: [] as ValuationInput[],
    skipped: [] as ValuationInput[],
  };
  for (const item of valuationInputs(report)) {
    const lastSaved = saved?.get(item.key);
    if (item.date === null) groups.missingCount++;
    if (lastSaved?.date === item.date && item.amount === ("balance" in lastSaved ? lastSaved.balance : lastSaved.quote)) {
      groups.saved.push(item);
    } else if (skipped?.has(item.key)) {
      groups.skipped.push(item);
    } else if (item.date === null) {
      groups.missing.push(item);
    } else if (item.date < report.date || lastSaved) {
      groups[item.kind].push(item);
    }
  }
  return groups;
}
