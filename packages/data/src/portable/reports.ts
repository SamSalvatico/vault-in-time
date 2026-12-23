import { listIncome } from "./income.ts";
import type { InstrumentReport, RealizedAmounts, RealizedDisposal, RealizedGroup, RealizedReport } from "@financial-life/domain/realized";
import type { Database } from "../database.ts";
import type {
  ReportFilter,
  HoldingsReport,
  PortfolioOverview,
  Holding,
  CashValuation,
  WealthPoint,
  PeriodComparison,
} from "@financial-life/domain/contracts";
import { DomainError } from "@financial-life/domain/contracts";
import { parseDate } from "@financial-life/domain/input";
import { listRecords } from "./records.ts";
import { disposalTaxEstimates } from "./sale-tax-estimate.ts";
import {
  Decimal,
  advanceHolding,
  emptyHolding,
  openingHolding,
  disposalAmounts,
  settlementTotal,
  type HoldingState,
} from "@financial-life/domain/finance";
import { calculatedCash, listCashAdjustments } from "./cash.ts";
function reportDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new DomainError("Use an ISO report date");
  return parseDate(value, true);
}
function range(from: string, to: string) {
  reportDate(from);
  reportDate(to);
  if (from > to)
    throw new DomainError("The end date must be on or after the start date");
}
type HoldingsFilter = ReportFilter & { instrumentId?: string };

import { listPensions } from "./pensions.ts";
import { pensionsAt } from "@financial-life/domain/pensions";

function reportSources(db: Database, filter: HoldingsFilter) {
  const accounts = listRecords(db, "accounts").filter(
    (a) => !filter.accountIds?.length || filter.accountIds.includes(a.id),
  );
  const instruments = listRecords(db, "instruments").filter(
    (i) =>
      (filter.instrumentId === undefined || i.id === filter.instrumentId) &&
      (!filter.assetTypes?.length || filter.assetTypes.includes(i.assetType)),
  );
  const accountIds = new Set(accounts.map((a) => a.id));
  const instrumentById = new Map(instruments.map((i) => [i.id, i]));
  const transactions = listRecords(db, "transactions").filter(
    (t) => accountIds.has(t.accountId) && instrumentById.has(t.instrumentId),
  );
  const openingPositions = listRecords(db, "openingPositions").filter(
    (position) => accountIds.has(position.accountId) && instrumentById.has(position.instrumentId),
  );
  const prices = listRecords(db, "prices").filter((p) =>
    instrumentById.has(p.instrumentId),
  );
  const cashAccountIds = new Set(accounts.filter((a) => a.holdsCash).map((a) => a.id));
  const snapshots = listRecords(db, "cash").filter((p) =>
    cashAccountIds.has(p.accountId),
  );
  const adjustments = listCashAdjustments(db).filter(a => cashAccountIds.has(a.accountId));
  const funds = filter.includePensions && !filter.instrumentId ? listPensions(db) : [];
  return { funds, accounts, instruments, instrumentById, openingPositions, transactions, prices, snapshots, adjustments };
}

export function historyRange(db: Database, filter: ReportFilter) {
  const { funds, accounts, instruments, openingPositions, transactions, prices, snapshots, adjustments } = reportSources(db, filter);
  const accountIds = new Set(accounts.map(account => account.id));
  const instrumentIds = new Set(instruments.map(instrument => instrument.id));
  const payments = listIncome(db).filter(payment => accountIds.has(payment.accountId) && instrumentIds.has(payment.instrumentId));
  const usedInstruments = new Set([...openingPositions, ...transactions].map((row) => row.instrumentId));
  const dates = [
    ...funds.flatMap(f => f.snapshots),
    ...openingPositions,
    ...transactions,
    ...payments,
    ...prices.filter((p) => usedInstruments.has(p.instrumentId)),
    ...(filter.includeCash ? [...snapshots, ...adjustments] : []),
  ].map((row) => row.date).sort();
  return { from: dates[0] ?? null, to: dates.at(-1) ?? null };
}

const holdingKey = (accountId: string, instrumentId: string) =>
  JSON.stringify([accountId, instrumentId]);

// A request owns its timeline; source records are read once and never cached across requests.
function timeline(sources: ReturnType<typeof reportSources>, filter: HoldingsFilter, includeSnapshotBalances = false) {
  const { funds, accounts, instruments, instrumentById, openingPositions, transactions, prices, snapshots, adjustments } = sources;
  const states = new Map<string, HoldingState>();
  const firstTrackedDates = new Map<string, string>();
  const observedPrices = new Map<string, (typeof prices)[number]>();
  const observedCash = new Map<string, (typeof snapshots)[number]>();
  let openingIndex = 0,
    transactionIndex = 0,
    priceIndex = 0,
    cashIndex = 0;
  return (date: string): HoldingsReport => {
    while (openingIndex < openingPositions.length && openingPositions[openingIndex].date <= date) {
      const position = openingPositions[openingIndex++];
      const key = holdingKey(position.accountId, position.instrumentId);
      states.set(key, openingHolding(position));
      firstTrackedDates.set(key, position.date);
    }
    while (
      transactionIndex < transactions.length &&
      transactions[transactionIndex].date <= date
    ) {
      const t = transactions[transactionIndex++];
      const id = holdingKey(t.accountId, t.instrumentId);
      states.set(
        id,
        advanceHolding(
          states.get(id) ?? emptyHolding(),
          t,
          instrumentById.get(t.instrumentId)!.quotation,
        ),
      );
    }
    while (priceIndex < prices.length && prices[priceIndex].date <= date) {
      const price = prices[priceIndex++];
      observedPrices.set(price.instrumentId, price);
    }
    while (cashIndex < snapshots.length && snapshots[cashIndex].date <= date) {
      const snapshot = snapshots[cashIndex++];
      observedCash.set(snapshot.accountId, snapshot);
    }
    const holdings: Holding[] = [],
      cash: CashValuation[] = [],
      missing: string[] = [],
      sources: WealthPoint["sources"] = [];
    let investment = new Decimal(0),
      cashTotal = new Decimal(0),
      cost = new Decimal(0);
    let investmentComplete = true,
      cashComplete = true;
    for (const account of accounts) {
      if (
        (account.trackingStart && account.trackingStart > date) ||
        (account.trackingEnd && account.trackingEnd < date)
      )
        continue;
      for (const instrument of instruments) {
        const key = holdingKey(account.id, instrument.id);
        const holding = states.get(key);
        if (!holding) continue;
        const firstTrackedDate = firstTrackedDates.get(key);
        const price = observedPrices.get(instrument.id);
        const value = new Decimal(holding.quantity).isZero()
          ? "0"
          : price
            ? new Decimal(holding.quantity)
                .times(price.quote)
                .div(instrument.quotation === "percentage" ? 100 : 1)
                .toString()
            : null;
        const pnl =
          value === null
            ? null
            : new Decimal(value).minus(holding.remainingCost).toString();
        holdings.push({
          ...holding,
          accountId: account.id,
          accountName: account.name,
          instrumentId: instrument.id,
          instrumentName: instrument.name,
          ...(firstTrackedDate ? { firstTrackedDate } : {}),
          assetType: instrument.assetType,
          exposure: instrument.exposure,
          quotation: instrument.quotation,
          value,
          unrealizedProfitLoss: pnl,
          priceDate: price?.date ?? null,
          quote: price?.quote ?? null,
        });
        cost = cost.plus(holding.remainingCost);
        if (value === null) {
          investmentComplete = false;
          missing.push(`Missing price: ${instrument.name} in ${account.name}`);
        } else investment = investment.plus(value);
        if (!new Decimal(holding.quantity).isZero())
          sources.push({
            component: `${account.name} · ${instrument.name}`,
            date: price?.date ?? null,
          });
      }
      if (filter.includeCash && account.holdsCash) {
        const snapshot = observedCash.get(account.id);
        const balance = calculatedCash(snapshot, adjustments, date);
        cash.push({
          accountId: account.id,
          accountName: account.name,
          ...balance,
          sourceDate: snapshot?.date ?? null,
          ...(includeSnapshotBalances && snapshot ? { snapshotBalance: snapshot.balance } : {}),
        });
        sources.push({
          component: `${account.name} · Cash`,
          date: snapshot?.date ?? null,
        });
        if (!snapshot) {
          cashComplete = false;
          missing.push(`Missing cash snapshot: ${account.name}`);
        } else cashTotal = cashTotal.plus(balance.value!);
      }
    }
    const pension = funds.length ? pensionsAt(funds, date) : null;
    const pensions = pension?.rows.map(({ fund, snapshot }) => ({
      id: fund.id, name: fund.name, value: snapshot.value, date: snapshot.date,
    }));
    for (const row of pensions ?? []) sources.push({ component: row.name, date: row.date });
    const complete = investmentComplete && cashComplete,
      knownSubtotal = investment.plus(cashTotal).plus(pension?.value ?? 0).toString();
    return {
      date,
      holdings,
      cash,
      complete,
      ...(pension ? { pensionValue: pension.value, pensions } : {}),
      total: complete ? knownSubtotal : null,
      knownSubtotal,
      investmentValue: investmentComplete ? investment.toString() : null,
      cashValue: cashComplete ? cashTotal.toString() : null,
      purchaseCost: cost.toString(),
      unrealizedProfitLoss: investmentComplete
        ? investment.minus(cost).toString()
        : null,
      sources,
      missing,
    };
  };
}
export function holdingsAt(
  db: Database,
  date: string,
  filter: HoldingsFilter,
): HoldingsReport {
  reportDate(date);
  return timeline(reportSources(db, filter), filter)(date);
}

export function portfolioOverviewAt(db: Database, date: string, includePensions = false): PortfolioOverview {
  reportDate(date);
  const filter = { includeCash: true, includePensions };
  const sources = reportSources(db, filter);
  const accounts = new Map(sources.accounts.map(account => [account.id, account]));
  let firstRecordedDate: string | null = sources.funds.flatMap(f => f.snapshots.slice(0, 1).map(s => s.date)).sort()[0] ?? null;
  for (const records of [sources.openingPositions, sources.transactions, sources.snapshots]) {
    for (const record of records) {
      const account = accounts.get(record.accountId)!;
      // Earlier records carry into the account's tracked period.
      const firstApplicableDate = account.trackingStart && account.trackingStart > record.date
        ? account.trackingStart : record.date;
      if (account.trackingEnd && firstApplicableDate > account.trackingEnd) continue;
      if (firstRecordedDate === null || firstApplicableDate < firstRecordedDate) {
        firstRecordedDate = firstApplicableDate;
      }
    }
  }
  const canStartWithCash = !sources.accounts.length || sources.accounts.some(account => account.holdsCash);
  const report = timeline(sources, filter, true)(date);
  if (firstRecordedDate === null || date < firstRecordedDate) {
    return {
      state: firstRecordedDate === null ? "setup" : "before-history",
      firstRecordedDate,
      canStartWithCash,
      report: { ...report, complete: false, total: null },
    };
  }
  return { state: report.complete ? "complete" : "incomplete", firstRecordedDate, canStartWithCash, report };
}

export function wealthSeries(
  db: Database,
  from: string,
  to: string,
  filter: ReportFilter,
): WealthPoint[] {
  range(from, to);
  const points: WealthPoint[] = [];
  const at = timeline(reportSources(db, filter), filter);
  const cursor = new Date(from + "T00:00:00Z");
  while (cursor.toISOString().slice(0, 10) <= to) {
    const { holdings, cash, purchaseCost, unrealizedProfitLoss, ...point } = at(
      cursor.toISOString().slice(0, 10),
    );
    points.push(point);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (point.date === to) break;
  }
  return points;
}
export function comparePeriod(
  db: Database,
  from: string,
  to: string,
  filter: ReportFilter,
): PeriodComparison {
  range(from, to);
  const at = timeline(reportSources(db, filter), filter);
  const start = at(from),
    end = at(to);
  const complete = start.total !== null && end.total !== null;
  const absolute = complete
    ? new Decimal(end.total!).minus(start.total!)
    : null;
  const zero = complete && new Decimal(start.total!).isZero();
  return {
    from,
    to,
    startingValue: start.total,
    endingValue: end.total,
    absoluteChange: absolute?.toString() ?? null,
    percentageChange:
      absolute && !zero
        ? absolute.div(start.total!).times(100).toString()
        : null,
    reason: !complete
      ? "Incomplete endpoint observations"
      : zero
        ? "Starting value is zero"
        : null,
  };
}


function realizedAmounts(rows: readonly RealizedAmounts[]): RealizedAmounts {
  const sum = (field: "netProceeds" | "allocatedCost" | "fees" | "profitLoss") =>
    rows.reduce((total, row) => total.plus(row[field]), new Decimal(0)).toString();
  const allocatedCost = sum("allocatedCost"), profitLoss = sum("profitLoss");
  return {
    netProceeds: sum("netProceeds"), allocatedCost, fees: sum("fees"), profitLoss,
    percentage: new Decimal(allocatedCost).isZero() ? null : new Decimal(profitLoss).div(allocatedCost).times(100).toString(),
  };
}

export function realizedProfitLoss(db: Database, from: string, to: string, filter: HoldingsFilter): RealizedReport {
  range(from, to);
  const { accounts, instrumentById, openingPositions, transactions } = reportSources(db, filter);
  const accountById = new Map(accounts.map(account => [account.id, account]));
  const states = new Map(openingPositions.filter(position => position.date <= to).map(position => [
    holdingKey(position.accountId, position.instrumentId), openingHolding(position),
  ]));
  const disposals: RealizedDisposal[] = [];
  for (const transaction of transactions) {
    if (transaction.date > to) break;
    const key = holdingKey(transaction.accountId, transaction.instrumentId);
    const before = states.get(key) ?? emptyHolding();
    const instrument = instrumentById.get(transaction.instrumentId)!;
    const after = advanceHolding(before, transaction, instrument.quotation);
    states.set(key, after);
    if (transaction.action === "buy" || transaction.date < from) continue;
    const amounts = disposalAmounts(before, after, transaction, instrument.quotation);
    disposals.push({
      transactionId: transaction.id, date: transaction.date, withinDayOrder: transaction.withinDayOrder,
      action: transaction.action, accountId: transaction.accountId,
      accountName: accountById.get(transaction.accountId)!.name,
      instrumentId: transaction.instrumentId, instrumentName: instrument.name,
      assetType: instrument.assetType, quantity: transaction.quantity, actualTotal: transaction.actualTotal,
      ...realizedAmounts([{ ...amounts, fees: transaction.fee, percentage: null }]),
    });
  }
  const groups = (field: "accountId" | "instrumentId", name: "accountName" | "instrumentName"): RealizedGroup[] => {
    const rows = new Map<string, RealizedDisposal[]>();
    for (const disposal of disposals) {
      const group = rows.get(disposal[field]) ?? [];
      group.push(disposal); rows.set(disposal[field], group);
    }
    return [...rows].map(([id, values]) => ({ id, name: values[0][name], ...realizedAmounts(values) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };
  return { from, to, total: realizedAmounts(disposals), byInstrument: groups("instrumentId", "instrumentName"), byAccount: groups("accountId", "accountName"), disposals };
}

export function instrumentReport(
  db: Database,
  instrumentId: string,
  accountIds: string[],
  from: string | null,
  to: string,
): InstrumentReport {
  reportDate(to);
  const filter = { instrumentId, accountIds, includeCash: false };
  const { instruments: [instrument], accounts, openingPositions, transactions } = reportSources(db, filter);
  if (!instrument) throw new DomainError("Instrument not found", 404);

  const selectedAccounts = new Set(accounts.map(account => account.id));
  const income = listIncome(db).filter(row => row.instrumentId === instrumentId && selectedAccounts.has(row.accountId));
  if (from === null) {
    const dates = [...openingPositions, ...transactions, ...income].map(row => row.date).sort();
    from = dates[0] ?? to;
    const lastDate = dates.at(-1);
    if (lastDate && lastDate > to) to = lastDate;
  }
  const realized = realizedProfitLoss(db, from, to, filter);
  const transactionsById = new Map(transactions.map(row => [row.id, row]));
  const estimates = disposalTaxEstimates(db, instrument, transactions, new Set(realized.disposals.map(row => row.transactionId)));
  const disposals = realized.disposals.map(row => {
    const transaction = transactionsById.get(row.transactionId)!;
    const quoted = settlementTotal({ ...transaction, fee: "0", actualTotal: null }, instrument.quotation);
    const cost = new Decimal(row.allocatedCost);
    const gain = new Decimal(quoted).minus(cost);
    const estimate = estimates.get(row.transactionId)!;
    const gainAfterTax = estimate.estimatedTax === null || estimate.grossProceeds === null ? null
      : new Decimal(estimate.grossProceeds).minus(transaction.fee).minus(cost).minus(estimate.estimatedTax);
    return {
      ...row,
      quote: transaction.quote,
      gainBeforeSaleFees: gain.toString(),
      gainBeforeSaleFeesPercentage: cost.isZero() ? null : gain.div(cost).times(100).toString(),
      estimatedAfterTaxGain: gainAfterTax?.toString() ?? null,
      estimatedAfterTaxGainPercentage: gainAfterTax && !cost.isZero() ? gainAfterTax.div(cost).times(100).toString() : null,
      estimate,
    };
  });
  return {
    instrument, from, to, disposals,
    holdings: holdingsAt(db, to, filter).holdings,
    purchases: transactions.filter(row => row.action === "buy" && row.date >= from && row.date <= to),
    income: income.filter(row => row.date >= from && row.date <= to),
  };
}
