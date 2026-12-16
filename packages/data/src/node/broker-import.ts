import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { DomainError } from "@financial-life/domain/contracts";
import type { Instrument, OpeningPosition, Price, RowError, TransactionInput } from "@financial-life/domain/contracts";
import type {
  BrokerCsvRow, BrokerImportCounts, BrokerImportPreview, BrokerImportRequest, BrokerReviewRow,
} from "@financial-life/domain/broker-import";
import { normalizeBrokerCsvLabel } from "@financial-life/domain/broker-import";
import { Decimal, replayHolding } from "@financial-life/domain/finance";
import { parseDate, parseDecimal } from "@financial-life/domain/input";
import { datasetGeneration } from "./backups.ts";
import { parseBrokerCsv } from "./broker-csv.ts";
import {
  createMetadata, listRecords, mutateRecord, normalizeEntryRow, normalizeMetadata,
  saveBatch, saveOpeningPosition, transactionSignature, validateBatch,
} from "./records.ts";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value, (_key, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
    : item,
)).digest("hex");

export const brokerRequestFingerprint = (request: BrokerImportRequest) => digest(request);
const blocking = new Set(["needs-instrument", "error", "reference-conflict", "possible-duplicate"]);
const isinKey = (isin?: string | null) => isin?.trim().toUpperCase();
const same = (left: string, right: string) => new Decimal(left).eq(right);
const tradeDetail = (trade: TransactionInput) => JSON.stringify([
  transactionSignature(trade), trade.note ?? "", trade.grossDisposalProceeds == null ? null : new Decimal(trade.grossDisposalProceeds).toString(),
]);

function issue(message: string, field?: string): never {
  throw new DomainError(message, 422, [{ field, message }]);
}

function withRowError(row: BrokerReviewRow, error: unknown, errors: RowError[]) {
  if (!(error instanceof DomainError)) throw error;
  row.status = "error";
  row.message = error.errors.map(item => item.message).join(" ");
  errors.push(...error.errors.map(item => ({ ...item, row: row.row })));
}

function instrumentKey(row: BrokerCsvRow) {
  if (row.isin) return `isin:${isinKey(row.isin)}`;
  const name = normalizeBrokerCsvLabel(row.name ?? "");
  if (!row.ticker) return `name:${name}`;
  const ticker = normalizeBrokerCsvLabel(row.ticker);
  return name ? `ticker-name:${JSON.stringify([ticker, name])}` : `ticker:${ticker}`;
}

function resolveInstrument(
  db: Database.Database,
  row: BrokerReviewRow,
  key: string,
  request: BrokerImportRequest,
  instruments: Instrument[],
  pending: Map<string, Instrument>,
): Instrument | undefined {
  const values = row.values;
  const decision = Object.hasOwn(request.instruments ?? {}, key) ? request.instruments?.[key] : undefined;
  const known = values.isin
    ? instruments.filter(i => isinKey(i.isin) === isinKey(values.isin))
    : instruments.filter(i => values.name && normalizeBrokerCsvLabel(i.name) === normalizeBrokerCsvLabel(values.name!));
  const pendingMatch = pending.get(key);
  if (pendingMatch) {
    if (!decision && (values.assetType && values.assetType !== pendingMatch.assetType ||
        values.quotation && values.quotation !== pendingMatch.quotation))
      issue("Rows for this instrument have different classifications. Confirm the intended instrument.", "instrument");
    return pendingMatch;
  }
  if (decision && "matchId" in decision) {
    const found = instruments.find(i => i.id === decision.matchId);
    if (!found) issue("Choose an existing instrument", "instrument");
    if (values.isin && found.isin && isinKey(found.isin) !== isinKey(values.isin))
      issue("The selected instrument has a different ISIN", "instrument");
    if (values.isin && known.length && !known.includes(found))
      issue("Choose an instrument that matches the source ISIN", "instrument");
    return found;
  }
  if (known.length === 1) return known[0];
  const creation = decision ?? (values.name && values.assetType && values.quotation
    ? { name: values.name, assetType: values.assetType, quotation: values.quotation } : undefined);
  if (known.length > 1 || !creation) {
    row.status = "needs-instrument";
    row.message = known.length > 1 ? "Several instruments match. Choose the intended instrument." : "Match or create this instrument.";
    if (!creation && known.length === 0 && values.assetType && values.quotation && !values.name)
      row.message = "Enter a name to create this instrument, or match an existing instrument.";
    return;
  }
  let id = `broker-csv-draft-${row.row}`;
  while (instruments.some(instrument => instrument.id === id)) id += "-";
  const instrument = normalizeMetadata(db, "instruments", {
    id, ...creation, isin: isinKey(values.isin), defaultBrokerId: null,
  }) as Instrument;
  pending.set(key, instrument);
  return instrument;
}

type HoldingRow = { row: BrokerReviewRow; value: OpeningPosition; instrument: Instrument };
type TradeRow = { row: BrokerReviewRow; value: TransactionInput };
type QuoteRow = { value: Price; replacement: boolean; sourceRow: number };

function reviewQuote(group: HoldingRow[], prices: Price[], request: BrokerImportRequest): QuoteRow | undefined {
  const first = group[0];
  const date = request.quoteDate ? parseDate(request.quoteDate, true) : first.value.date;
  const options = group.flatMap(({ row }) => {
    const { values } = row;
    if (values.quote === undefined || values.quoteOmitted) return [];
    return [{ row: row.row, quote: values.quote, label: values.ticker ?? values.name ?? String(row.row) }];
  });
  if (!options.length) return;
  const instrumentId = first.value.instrumentId;
  const saved = prices.find(price => price.instrumentId === instrumentId && price.date === date)?.quote;
  const key = digest([first.row.instrumentKey, instrumentId, first.instrument.quotation, first.instrument.name, date, options, saved]);
  const selection = request.quotes?.[key] ?? (saved === undefined ? "skip" : "keep");
  const changes = saved === undefined ? options : options.filter(option => !same(saved, option.quote));
  first.row.quoteReview = { key, date, options: changes, saved, selection };
  for (const { row } of group.slice(1)) {
    if (options.some(option => option.row === row.row)) row.quoteReviewRow = first.row.row;
  }
  if (selection === "skip" || selection === "keep") return;
  const chosen = options.find(option => String(option.row) === selection);
  if (!chosen) issue("Choose an available quote", "quote");
  if (saved !== undefined && same(saved, chosen.quote)) return;
  return { value: { instrumentId, date, quote: chosen.quote }, replacement: saved !== undefined, sourceRow: chosen.row };
}

function groupOpenings(
  group: HoldingRow[],
  existing: OpeningPosition | undefined,
  history: ReturnType<typeof listRecords<"transactions">>,
  request: BrokerImportRequest,
  prices: Price[],
  errors: RowError[],
) {
  const first = group[0];
  const combined = { ...first.value };
  for (const other of group.slice(1)) {
    if (other.value.date !== combined.date) {
      other.row.status = "error";
      other.row.message = "Select one opening date for this instrument and account.";
      errors.push({ row: other.row.row, field: "date", message: other.row.message });
      continue;
    }
    combined.quantity = new Decimal(combined.quantity).plus(other.value.quantity).toString();
    combined.remainingCost = new Decimal(combined.remainingCost).plus(other.value.remainingCost).toString();
    other.row.status = "merged";
    other.row.message = `Combined with source row ${first.row.row}.`;
  }
  first.row.comparison = { "Snapshot quantity": combined.quantity, "Snapshot remaining cost": combined.remainingCost };
  if (existing || history.length) {
    const tracked = replayHolding(history, first.instrument.quotation, combined.date, existing);
    first.row.comparison["Tracked quantity"] = tracked.quantity;
    first.row.comparison["Tracked remaining cost"] = tracked.remainingCost;
    if (existing) first.row.comparison["First tracked date"] = existing.date;
    const matches = same(tracked.quantity, combined.quantity) && same(tracked.remainingCost, combined.remainingCost);
    first.row.status = matches ? "matches-holding" : "holding-difference";
    if (!matches) first.row.message = "Snapshot differs from the holding tracked on this date.";
  }
  const eligible = group.filter(item => item.row.status !== "error");
  const quote = reviewQuote(eligible, prices, request);
  return { opening: first.row.status === "new" ? combined : undefined, quote };
}

type TradeMatch = { id: string; value: TransactionInput; sourceRow?: number };

function tradeComparison(match: TradeMatch, incoming: TransactionInput) {
  const values: Record<string, string> = { "Compare with": match.sourceRow ? `Source row ${match.sourceRow}` : `Recorded transaction ${match.id}` };
  for (const [field, label] of [
    ["date", "Date"], ["instrumentId", "Instrument"], ["action", "Action"], ["quantity", "Quantity"],
    ["quote", "Quote"], ["fee", "Fee"], ["actualTotal", "Actual settlement"], ["grossDisposalProceeds", "Gross proceeds"], ["note", "Note"],
  ] as const) {
    const before = match.value[field] ?? "", after = incoming[field] ?? "";
    values[label] = before === after ? after || "—" : `Recorded or earlier: ${before || "—"} · Incoming: ${after || "—"}`;
  }
  return values;
}

function reviewTrade(row: BrokerReviewRow, trade: TransactionInput, pool: TradeMatch[], request: BrokerImportRequest) {
  const referred = trade.transactionRef && pool.find(candidate => candidate.value.accountId === trade.accountId &&
    candidate.value.transactionRef === trade.transactionRef);
  if (referred) {
    const equal = tradeDetail(referred.value) === tradeDetail(trade);
    row.status = equal ? "already-recorded" : "reference-conflict";
    row.message = equal ? "This execution reference and its contents already appear in the import or in Records." :
      "This execution reference belongs to a transaction with different contents.";
    if (!equal) row.comparison = tradeComparison(referred, trade);
    return;
  }
  const signature = transactionSignature(trade);
  const matches = pool.filter(candidate => (!trade.transactionRef || !candidate.value.transactionRef) &&
    transactionSignature(candidate.value) === signature);
  if (!matches.length) return;
  const key = digest([row.row, signature, matches.map(match => match.id).sort()]);
  row.duplicateKey = key;
  row.comparison = tradeComparison(matches[0], trade);
  const decision = request.duplicates?.[key];
  row.status = decision === "keep" ? "new" : decision === "skip" ? "excluded" : "possible-duplicate";
  row.message = decision === "keep" ? "Keep this transaction." : decision === "skip" ? "Skipped a possible duplicate." :
    "The financial details match a transaction without enough execution reference information.";
}

export function prepareBrokerImport(db: Database.Database, request: BrokerImportRequest) {
  const parsed = parseBrokerCsv(request.csv, request.format);
  const sourceName = request.fileName?.replace(/[\u0000-\u001f\u007f]/g, " ").trim() ||
    (request.format === "directa" ? "Directa portfolio CSV" : "Custom broker CSV");
  const accounts = listRecords(db, "accounts");
  const instruments = listRecords(db, "instruments");
  const openings = listRecords(db, "openingPositions");
  const transactions = listRecords(db, "transactions");
  const prices = listRecords(db, "prices");
  const account = accounts.find(item => item.id === request.accountId && item.kind === "broker");
  const errors: RowError[] = [];
  if (!account && parsed.kind !== "instruments") errors.push({ field: "accountId", message: "Choose an existing broker account." });
  const excluded = new Set(request.excludedRows ?? []);
  const pending = new Map<string, Instrument>();
  const instrumentOnly = new Set<string>();
  const claimedIsins = new Map<string, string>();
  const holdings = new Map<string, HoldingRow[]>();
  const pool: TradeMatch[] = transactions.map(value => ({ id: value.id, value }));
  const trades: TradeRow[] = [];
  const rows: BrokerReviewRow[] = [];
  for (const values of parsed.rows) {
    const key = instrumentKey(values);
    const row: BrokerReviewRow = { row: values.row, values, instrumentKey: key, status: "new", suggestedQuotation: values.quotation };
    rows.push(row);
    if (excluded.has(row.row)) {
      row.status = "excluded";
      row.message = "Excluded from this import.";
      continue;
    }
    if (values.errors.length) {
      row.status = "error";
      row.message = values.errors.map(error => error.message).join(" ");
      errors.push(...values.errors);
      continue;
    }
    if (!account && parsed.kind !== "instruments") continue;
    try {
      if (values.currency && values.currency !== "EUR") issue(`Currency ${values.currency} is unsupported. Vault In Time records amounts in EUR.`, "currency");
      const instrument = resolveInstrument(db, row, key, request, instruments, pending);
      if (!instrument) continue;
      row.instrumentName = instrument.name;
      const sourceIsin = isinKey(values.isin);
      if (sourceIsin) {
        const claim = claimedIsins.get(instrument.id);
        if (claim && claim !== sourceIsin)
          issue("This instrument is already matched to a different source ISIN in this import.", "instrument");
        claimedIsins.set(instrument.id, sourceIsin);
      }
      if (parsed.kind === "instruments") {
        if (instruments.includes(instrument) || instrumentOnly.has(instrument.id)) {
          row.status = "already-recorded";
          row.message = "Instrument already listed.";
        } else instrumentOnly.add(instrument.id);
        continue;
      }
      if (values.quotation && values.quotation !== instrument.quotation)
        issue("The source quotation convention differs from the chosen instrument.", "quotation");

      const accountId = account!.id;
      const instrumentId = instrument.id;
      const opening = openings.find(o => o.accountId === accountId && o.instrumentId === instrumentId);
      if (parsed.kind === "openingPositions") {
        const inputDate = request.openingDate || values.date;
        if (!inputDate) issue("Confirm the opening date.", "date");
        const cost = values.remainingCost ?? request.remainingCosts?.[row.row];
        if (cost === undefined || !cost.trim()) issue("Confirm the remaining cost, including zero where applicable.", "remainingCost");
        const remainingCost = parseDecimal(cost);
        if (new Decimal(remainingCost).lt(0)) issue("Enter a nonnegative remaining cost.", "remainingCost");
        const position = {
          accountId, instrumentId, date: parseDate(inputDate, true), quantity: values.quantity!,
          remainingCost, sourceReference: `${sourceName} · row ${row.row}`,
        };
        if (values.quoteOmitted === "unverified") row.values = { ...values, quoteOmitted: undefined };
        const group = holdings.get(instrumentId) ?? [];
        group.push({ row, value: position, instrument });
        holdings.set(instrumentId, group);
        continue;
      }

      const trade = normalizeEntryRow(db, "transactions", {
        accountId, instrumentId, date: values.date!, action: values.action!, quantity: values.quantity!,
        quote: values.quote!, fee: values.fee ?? "0", actualTotal: values.actualTotal ?? null,
        note: values.note ?? "", transactionRef: values.transactionRef ?? null,
      }, [...pending.values()]) as TransactionInput;
      if (opening && trade.date <= opening.date) {
        row.status = "opening-overlap";
        row.message = `Trade is on or before the opening date ${opening.date}.`;
        row.comparison = { "Opening date": opening.date };
        continue;
      }
      reviewTrade(row, trade, pool, request);
      if (row.status === "new") {
        trades.push({ row, value: trade });
        pool.push({ id: `source-row-${row.row}`, sourceRow: row.row, value: trade });
      }
    } catch (error) {
      withRowError(row, error, errors);
    }
  }

  const createOpenings: OpeningPosition[] = [];
  const saveQuotes: QuoteRow[] = [];
  for (const [instrumentId, group] of holdings) {
    try {
      const result = groupOpenings(group, openings.find(o => o.accountId === account?.id && o.instrumentId === instrumentId),
        transactions.filter(t => t.accountId === account?.id && t.instrumentId === instrumentId), request, prices, errors);
      if (result.opening) createOpenings.push(result.opening);
      if (result.quote) saveQuotes.push(result.quote);
    } catch (error) {
      withRowError(group[0].row, error, errors);
    }
  }
  if (trades.length) {
    const validated = validateBatch(db, { kind: "transactions", rows: trades.map(trade => trade.value) }, [...pending.values()]);
    for (const error of validated.errors) {
      const row = error.row ? trades[error.row - 1]?.row : undefined;
      if (row) {
        row.status = "error";
        row.message = error.message;
      }
      errors.push({ ...error, row: row?.row });
    }
  }
  const acceptedTrades = trades.filter(trade => trade.row.status === "new").map(trade => trade.value);
  const usedInstruments = new Set([
    ...instrumentOnly,
    ...createOpenings.map(row => row.instrumentId),
    ...acceptedTrades.map(row => row.instrumentId),
    ...saveQuotes.map(row => row.value.instrumentId),
  ]);
  const createInstruments = [...pending.values()].filter(i => usedInstruments.has(i.id));
  const priceKey = (row: Pick<Price, "instrumentId" | "date">) => JSON.stringify([row.instrumentId, row.date]);
  const existingPriceKeys = new Set(prices.map(priceKey));
  // Saving transactions creates the first observation per instrument and date.
  const tradePriceKeys = new Set(acceptedTrades.map(priceKey).filter(key => !existingPriceKeys.has(key)));
  const counts: BrokerImportCounts = {
    instruments: createInstruments.length, openingPositions: createOpenings.length, transactions: acceptedTrades.length,
    prices: tradePriceKeys.size + saveQuotes.filter(quote => !quote.replacement).length, priceReplacements: saveQuotes.filter(quote => quote.replacement).length,
  };
  const priceSourceRows = new Set(saveQuotes.map(quote => quote.sourceRow));
  const skipped = rows.filter(row => row.status !== "new" && row.status !== "merged" &&
    !blocking.has(row.status) && !priceSourceRows.has(row.row)).length;
  const preview: BrokerImportPreview = {
    kind: "broker", rows, errors, counts, skipped, suggestedOpeningDate: parsed.suggestedOpeningDate,
    created: counts.instruments + counts.openingPositions + counts.transactions + counts.prices,
    canSave: !errors.length && rows.length > 0 && rows.every(row => !blocking.has(row.status)),
    reviewToken: digest([datasetGeneration(db), request, accounts, instruments, openings, transactions, prices]),
  };
  return { preview, createInstruments, createOpenings, acceptedTrades, saveQuotes };
}

export function saveBrokerPlan(db: Database.Database, plan: ReturnType<typeof prepareBrokerImport>) {
  const ids = new Map<string, string>();
  for (const instrument of plan.createInstruments) {
    const saved = createMetadata(db, "instruments", instrument);
    ids.set(instrument.id, saved.id);
  }
  const link = <T extends { instrumentId: string }>(record: T): T =>
    ({ ...record, instrumentId: ids.get(record.instrumentId) ?? record.instrumentId });
  for (const opening of plan.createOpenings) saveOpeningPosition(db, link(opening));
  if (plan.acceptedTrades.length)
    saveBatch(db, { kind: "transactions", rows: plan.acceptedTrades.map(link) }, false);
  for (const quote of plan.saveQuotes) {
    const price = link(quote.value);
    if (quote.replacement) mutateRecord(db, "prices", [price.instrumentId, price.date], { quote: price.quote });
    else saveBatch(db, { kind: "prices", rows: [price] }, false);
  }
}
