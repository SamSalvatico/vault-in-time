import type { Database } from "../database.ts";
import { randomUUID, sha256 } from "./crypto.ts";
import { DomainError, exposuresByAssetType } from "@financial-life/domain/contracts";
import type {
  Account,
  AssetType,
  Instrument,
  Transaction,
  TransactionInput,
  OpeningPosition,
  Price,
  CashSnapshot,
  EntryKind,
  EntryRow,
  BatchRequest,
  BatchPreview,
  Duplicate,
  RowError,
} from "@financial-life/domain/contracts";
import { parseDate, parseDecimal } from "@financial-life/domain/input";
import { Decimal, replayHolding } from "@financial-life/domain/finance";
import { normalizeSaleTaxRate } from "@financial-life/domain/sale-tax";
import { cashChange, calculatedCash, listCashAdjustments, syncCashAdjustment } from "./cash.ts";
import { instrumentTaxHistories, normalizeInstrumentTaxSetting, saveInstrumentTaxSetting, saveSaleTaxRateOverride } from "./sale-tax.ts";
export type RecordMap = {
  accounts: Account;
  instruments: Instrument;
  transactions: Transaction;
  openingPositions: OpeningPosition;
  prices: Price;
  cash: CashSnapshot;
};
export type Collection = keyof RecordMap;
const tables = {
  accounts: "accounts",
  instruments: "instruments",
  transactions: "transactions",
  openingPositions: "opening_positions",
  prices: "prices",
  cash: "cash_snapshots",
};
const columns: Record<Collection, Record<string, string>> = {
  accounts: {
    id: "id",
    name: "name",
    institution: "institution",
    kind: "kind",
    trackingStart: "tracking_start",
    trackingEnd: "tracking_end",
    holdsCash: "holds_cash",
  },
  instruments: {
    id: "id",
    name: "name",
    isin: "isin",
    assetType: "asset_type",
    exposure: "exposure",
    quotation: "quotation",
    defaultBrokerId: "default_broker_id",
    market: "market",
    eodhdTicker: "eodhd_ticker",
    eodhdExchange: "eodhd_exchange",
    eodhdQuotationConfirmed: "eodhd_quotation_confirmed",
  },
  transactions: {
    id: "id",
    accountId: "account_id",
    instrumentId: "instrument_id",
    date: "date",
    withinDayOrder: "within_day_order",
    action: "action",
    quantity: "quantity",
    quote: "quote",
    fee: "fee",
    actualTotal: "actual_total",
    grossDisposalProceeds: "gross_disposal_proceeds",
    note: "note",
    transactionRef: "transaction_ref",
  },
  openingPositions: {
    accountId: "account_id",
    instrumentId: "instrument_id",
    date: "date",
    quantity: "quantity",
    remainingCost: "remaining_cost",
    sourceReference: "source_reference",
  },
  prices: { instrumentId: "instrument_id", date: "date", quote: "quote" },
  cash: { accountId: "account_id", date: "date", balance: "balance" },
};
export function listRecords<K extends Collection>(
  db: Database,
  kind: K,
): RecordMap[K][] {
  const selection = Object.entries(columns[kind])
    .map(([key, column]) => `${column} AS ${key}`)
    .join(",") + (kind === "transactions" ? ",EXISTS(SELECT 1 FROM cash_adjustments WHERE transaction_id=transactions.id) AS cashAdjustment" : "");
  const order =
    kind === "transactions"
      ? "date,within_day_order,id"
      : kind === "prices" || kind === "cash"
        ? "date"
        : kind === "openingPositions" ? "date,account_id,instrument_id" : "name,id";
  const rows = db
    .prepare(`SELECT ${selection} FROM ${tables[kind]} ORDER BY ${order}`)
    .all() as RecordMap[K][];
  if (kind === "transactions") for (const row of rows as Transaction[]) {
    if (row.cashAdjustment) row.cashAdjustment = true; else delete row.cashAdjustment;
    if (row.grossDisposalProceeds === null) delete row.grossDisposalProceeds;
  }
  if (kind === "instruments") for (const row of rows) (row as Instrument).eodhdQuotationConfirmed = Boolean((row as Instrument).eodhdQuotationConfirmed);
  if (kind === "accounts")
    for (const row of rows)
      (row as Account).holdsCash = Boolean((row as Account).holdsCash);
  return rows;
}

export function listInstrumentsWithTaxSettings(db: Database): Instrument[] {
  const histories = instrumentTaxHistories(db);
  return listRecords(db, "instruments").map(instrument => ({ ...instrument, taxHistory: histories.get(instrument.id) ?? [] }));
}

export function transactionHistoryThroughSale(db: Database, saleId: string): Transaction[] {
  const selection = Object.entries(columns.transactions).map(([field, column]) => `trade.${column} AS ${field}`).join(",");
  return db.prepare(`SELECT ${selection}
    FROM transactions AS sale JOIN transactions AS trade
      ON trade.account_id=sale.account_id AND trade.instrument_id=sale.instrument_id
    WHERE sale.id=? AND sale.action IN ('sell','redemption')
      AND (trade.date, trade.within_day_order) <= (sale.date, sale.within_day_order)
    ORDER BY trade.date, trade.within_day_order`).all(saleId) as Transaction[];
}

function insert(db: Database, kind: Collection, row: object) {
  const pairs = Object.entries(columns[kind]).filter(([key]) => key in row);
  db.prepare(
    `INSERT INTO ${tables[kind]} (${pairs.map(([, v]) => v).join(",")}) VALUES (${pairs.map(() => "?").join(",")})`,
  ).run(
    ...pairs.map(([k]) => {
      const value = (row as Record<string, unknown>)[k];
      return typeof value === "boolean" ? Number(value) : value;
    }),
  );
}
function failure(field: string, message: string, status = 422): never {
  throw new DomainError(message, status, [{ field, message }]);
}
function decimal(
  value: string,
  field: string,
  positive = false,
  signed = false,
) {
  try {
    const parsed = parseDecimal(value);
    const d = new Decimal(parsed);
    if (!signed && (positive ? d.lte(0) : d.lt(0)))
      failure(
        field,
        positive
          ? "Enter a positive quantity"
          : "Enter zero or a positive value",
      );
    return parsed;
  } catch (e) {
    if (e instanceof DomainError && e.errors[0]?.field) throw e;
    return failure(field, "Enter a valid decimal without thousands separators");
  }
}
function date(value: string, field = "date") {
  try {
    return parseDate(value, true);
  } catch (e) {
    return failure(field, (e as Error).message);
  }
}
export function normalizeEntryRow(
  db: Database,
  kind: EntryKind,
  row: EntryRow,
  pendingInstruments: readonly Instrument[] = [],
): EntryRow {
  const r = { ...row };
  r.date = date(r.date);
  if (
    "accountId" in r &&
    !db.prepare("SELECT id FROM accounts WHERE id=?").get(r.accountId)
  )
    failure("accountId", "Select an existing account");
  if (
    "instrumentId" in r &&
    !pendingInstruments.some(i => i.id === r.instrumentId) &&
    !db.prepare("SELECT id FROM instruments WHERE id=?").get(r.instrumentId)
  )
    failure("instrumentId", "Select an existing instrument");
  if (kind === "transactions") {
    const t = r as TransactionInput;
    t.quantity = decimal(t.quantity, "quantity", true);
    t.quote = decimal(t.quote, "quote");
    t.fee = decimal(t.fee ?? "0", "fee");
    t.actualTotal =
      t.actualTotal == null ? null : decimal(t.actualTotal, "actualTotal");
    if (t.grossDisposalProceeds != null) {
      if (t.action === "buy") failure("grossDisposalProceeds", "Enter disposal proceeds for a sale or redemption.");
      t.grossDisposalProceeds = decimal(t.grossDisposalProceeds, "grossDisposalProceeds");
    } else delete t.grossDisposalProceeds;
    t.note = t.note ?? "";
    t.transactionRef = t.transactionRef?.trim() || null;
  } else if (kind === "prices")
    (r as Price).quote = decimal((r as Price).quote, "quote");
  else
    (r as CashSnapshot).balance = decimal(
      (r as CashSnapshot).balance,
      "balance",
      false,
      true,
    );
  return r;
}
export function checkHistories(
  db: Database,
  transactions: Transaction[],
  openings = listRecords(db, "openingPositions"),
  pendingInstruments: readonly Instrument[] = [],
) {
  const instruments = new Map([...listRecords(db, "instruments"), ...pendingInstruments].map(i => [i.id, i]));
  const openingByPair = new Map(openings.map(opening => [pair(opening), opening]));
  // Small local history: replay each holding on demand; no cached derived state.
  const groups = new Map<string, Transaction[]>();
  for (const t of transactions) {
    const key = pair(t);
    const opening = openingByPair.get(key);
    if (opening && t.date <= opening.date) {
      const message = `Transaction on ${t.date} is on or before the opening date ${opening.date}`;
      throw new DomainError(message, 422, [{ field: "date", message, conflictingTransactionId: t.id }], "opening_overlap");
    }
    const group = groups.get(key) ?? [];
    group.push(t);
    groups.set(key, group);
  }
  for (const [key, group] of groups)
    replayHolding(
      group,
      instruments.get(group[0].instrumentId)!.quotation,
      "9999-12-31",
      openingByPair.get(key),
    );
}
const pair = ({ accountId, instrumentId }: Pick<OpeningPosition, "accountId" | "instrumentId">) =>
  JSON.stringify([accountId, instrumentId]);

export function normalizeOpeningPosition(db: Database, input: OpeningPosition): OpeningPosition {
  const account = db.prepare("SELECT kind FROM accounts WHERE id=?").get(input.accountId) as { kind: string } | undefined;
  if (account?.kind !== "broker") failure("accountId", "Choose an existing broker account");
  if (!db.prepare("SELECT id FROM instruments WHERE id=?").get(input.instrumentId))
    failure("instrumentId", "Select an existing instrument");
  const sourceReference = input.sourceReference?.trim();
  if (!sourceReference || sourceReference.length > 500) failure("sourceReference", "Enter a source reference of 1 to 500 characters");
  return {
    accountId: input.accountId,
    instrumentId: input.instrumentId,
    date: date(input.date),
    quantity: decimal(input.quantity, "quantity", true),
    remainingCost: decimal(input.remainingCost, "remainingCost"),
    sourceReference,
  };
}

export function saveOpeningPosition(db: Database, input: OpeningPosition): OpeningPosition {
  return db.transaction(() => {
    const row = normalizeOpeningPosition(db, input);
    const openings = listRecords(db, "openingPositions");
    if (openings.some(opening => pair(opening) === pair(row)))
      failure("instrumentId", "An opening position already exists for this account and instrument", 409);
    checkHistories(db, listRecords(db, "transactions"), [...openings, row]);
    insert(db, "openingPositions", row);
    return row;
  }).immediate();
}

export function transactionSignature(t: TransactionInput) {
  return JSON.stringify([
    t.date,
    t.accountId,
    t.instrumentId,
    t.action,
    ...[t.quantity, t.quote, t.fee].map((v) => new Decimal(v).toString()),
    t.actualTotal == null ? null : new Decimal(t.actualTotal).toString(),
  ]);
}
function duplicateKey(value: unknown) {
  return sha256(JSON.stringify(value));
}
export function validateBatch(
  db: Database,
  request: BatchRequest,
  pendingInstruments: readonly Instrument[] = [],
): BatchPreview {
  const errors: RowError[] = [],
    rows: EntryRow[] = [],
    duplicates: Duplicate[] = [];
  const existing = listRecords(db, "transactions"),
    candidates = [...existing];
  const seen = new Map<string, number>();
  request.rows.forEach((input, index) => {
    try {
      const row = normalizeEntryRow(db, request.kind, input, pendingInstruments);
      rows.push(row);
      if (request.kind === "transactions") {
        const t = row as TransactionInput;
        if (t.transactionRef && candidates.some((e) => e.accountId === t.accountId && e.transactionRef === t.transactionRef))
          failure("transactionRef", "A transaction with this reference already exists in this account", 409);
        const previous = candidates.filter(
          (e) =>
            e.accountId === t.accountId &&
            e.instrumentId === t.instrumentId &&
            e.date === t.date,
        );
        const next = {
          ...t,
          id: `draft-${index + 1}`,
          withinDayOrder:
            Math.max(0, ...previous.map((e) => e.withinDayOrder)) + 1,
        };
        candidates.push(next);
        rows[rows.length - 1] = next;
        const sig = transactionSignature(t);
        const matches = existing
          .filter((e) => transactionSignature(e) === sig)
          .map((e) => e.id)
          .sort();
        if (matches.length)
          duplicates.push({
            key: duplicateKey([sig, index + 1, matches]),
            rows: [index + 1],
            existingIds: matches,
          });
        const prior = seen.get(sig);
        if (prior !== undefined)
          duplicates.push({
            key: duplicateKey([sig, prior, index + 1]),
            rows: [prior, index + 1],
            existingIds: [],
          });
        else seen.set(sig, index + 1);
      } else {
        const key = JSON.stringify(
          request.kind === "prices"
            ? [(row as Price).instrumentId, row.date]
            : [(row as CashSnapshot).accountId, row.date],
        );
        const same = listRecords(db, request.kind).some(
          (e) =>
            JSON.stringify(
              request.kind === "prices"
                ? [(e as Price).instrumentId, e.date]
                : [(e as CashSnapshot).accountId, e.date],
            ) === key,
        );
        if (same || seen.has(key))
          failure(
            "date",
            "An observation already exists for this date. Edit it explicitly.",
            409,
          );
        seen.set(key, index + 1);
      }
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      errors.push(...e.errors.map((error) => ({ ...error, row: index + 1 })));
    }
  });
  if (!errors.length && request.kind === "transactions") {
    try {
      checkHistories(db, candidates, undefined, pendingInstruments);
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      const conflicting = candidates.find(
        (t) => t.id === e.errors[0]?.conflictingTransactionId,
      );
      const row = conflicting?.id.startsWith("draft-")
        ? Number(conflicting.id.slice(6))
        : request.rows.findIndex(
            (t) =>
              "accountId" in t &&
              "instrumentId" in t &&
              t.accountId === conflicting?.accountId &&
              t.instrumentId === conflicting?.instrumentId,
          ) + 1;
      errors.push(
        ...e.errors.map((error) => ({ ...error, row: row || undefined })),
      );
    }
  }
  return { rows, errors, duplicates };
}
export function saveBatch(
  db: Database,
  request: BatchRequest,
  reviewDuplicates = true,
) {
  return db
    .transaction(() => {
      const preview = validateBatch(db, request);
      if (preview.errors.length)
        throw new DomainError(
          "Batch not saved",
          preview.errors.some((e) => e.message.includes("already exists"))
            ? 409
            : 422,
          preview.errors,
        );
      const unreviewed = reviewDuplicates
        ? preview.duplicates.filter(
            (d) => !request.acknowledgedDuplicateKeys?.includes(d.key),
          )
        : [];
      if (unreviewed.length)
        throw new DomainError(
          "Review potential duplicates before saving",
          409,
          unreviewed.flatMap((d) =>
            d.rows.map((row) => ({
              row,
              message: "Review and acknowledge this potential duplicate",
            })),
          ),
          "duplicate_review",
        );
      const records = preview.rows.map((row) => {
        const record = request.kind === "transactions" ? { ...row, id: randomUUID() } : row;
        if (request.kind === "transactions") delete (record as Transaction).cashAdjustment;
        return record;
      });
      for (const row of records) insert(db, request.kind, row);
      if (request.kind === "transactions") {
        const savePrice = db.prepare(
          "INSERT INTO prices(instrument_id,date,quote) VALUES(?,?,?) ON CONFLICT(instrument_id,date) DO NOTHING",
        );
        for (const row of records as Transaction[])
          savePrice.run(row.instrumentId, row.date, row.quote);
      }
      return { records };
    })
    .immediate();
}
function keyMatches(
  kind: Collection,
  row: RecordMap[Collection],
  key: string[],
) {
  if (kind === "openingPositions")
    return (row as OpeningPosition).accountId === key[0] && (row as OpeningPosition).instrumentId === key[1];
  if (kind === "prices")
    return (
      (row as Price).instrumentId === key[0] && (row as Price).date === key[1]
    );
  if (kind === "cash")
    return (
      (row as CashSnapshot).accountId === key[0] &&
      (row as CashSnapshot).date === key[1]
    );
  return "id" in row && row.id === key[0];
}
export function mutateRecord(
  db: Database,
  kind: Collection,
  key: string[],
  patch?: Record<string, unknown>,
  expectedAmount?: string,
): RecordMap[Collection] | null {
  return db
    .transaction(() => {
      const old = listRecords(db, kind).find((row) =>
        keyMatches(kind, row, key),
      );
      if (expectedAmount !== undefined) {
        const amount = kind === "cash" ? (old as CashSnapshot | undefined)?.balance : (old as Price | undefined)?.quote;
        if (amount !== expectedAmount) {
          const message = "The observation changed. Review the current amount before editing.";
          throw new DomainError(message, 409, [{ message, messageKey: "updateObservationChanged" }], "observation_changed");
        }
      }
      if (!old) throw new DomainError("Record not found", 404);
      let next = patch ? { ...old, ...patch } : null;
      if (kind === "accounts" || kind === "instruments") {
        if (next && kind === "instruments" && ((next as Instrument).eodhdTicker !== (old as Instrument).eodhdTicker || (next as Instrument).eodhdExchange !== (old as Instrument).eodhdExchange || (next as Instrument).quotation !== (old as Instrument).quotation)) (next as Instrument).eodhdQuotationConfirmed = patch?.eodhdQuotationConfirmed === true;
        if (next) next = normalizeMetadata(db, kind, next);
        if (
          kind === "instruments" &&
          next &&
          (next as Instrument).quotation !== (old as Instrument).quotation &&
          db
            .prepare(
              "SELECT 1 FROM transactions WHERE instrument_id=? UNION ALL SELECT 1 FROM prices WHERE instrument_id=? UNION ALL SELECT 1 FROM opening_positions WHERE instrument_id=? LIMIT 1",
            )
            .get(key[0], key[0], key[0])
        )
          failure(
            "quotation",
            "Quotation convention cannot change while dependent records exist",
            409,
          );
        if (kind === "accounts" && (next as Account | null)?.kind === "bank" &&
            db.prepare("SELECT 1 FROM opening_positions WHERE account_id=?").get(key[0]))
          failure("kind", "An account with opening positions must remain a broker", 409);
      } else if (kind === "openingPositions") {
        const previous = old as OpeningPosition;
        if (next) next = normalizeOpeningPosition(db, { ...next, accountId: previous.accountId, instrumentId: previous.instrumentId } as OpeningPosition);
        checkHistories(db, listRecords(db, "transactions"), [
          ...listRecords(db, "openingPositions").filter(row => pair(row) !== pair(previous)),
          ...(next ? [next as OpeningPosition] : []),
        ]);
      } else if (next) {
        if (kind === "transactions" && (next as Transaction).action === "buy" && !Object.hasOwn(patch ?? {}, "grossDisposalProceeds"))
          delete (next as Transaction).grossDisposalProceeds;
        next = normalizeEntryRow(db, kind, next as EntryRow);
        if (kind === "transactions") {
          const t = next as Transaction,
            o = old as Transaction;
          if (t.transactionRef && listRecords(db, "transactions").some((e) => e.id !== o.id && e.accountId === t.accountId && e.transactionRef === t.transactionRef))
            failure("transactionRef", "A transaction with this reference already exists in this account", 409);
          if (
            t.date !== o.date ||
            t.accountId !== o.accountId ||
            t.instrumentId !== o.instrumentId
          )
            t.withinDayOrder =
              1 +
              Math.max(
                0,
                ...listRecords(db, "transactions")
                  .filter(
                    (e) =>
                      e.id !== o.id &&
                      e.date === t.date &&
                      e.accountId === t.accountId &&
                      e.instrumentId === t.instrumentId,
                  )
                  .map((e) => e.withinDayOrder),
              );
        }
      }
      if (kind === "transactions")
        checkHistories(db, [
          ...listRecords(db, "transactions").filter(
            (t) => t.id !== (old as Transaction).id,
          ),
          ...(next ? [next as Transaction] : []),
        ]);
      const where =
        kind === "openingPositions" ? "account_id=? AND instrument_id=?" :
        kind === "prices"
          ? "instrument_id=? AND date=?"
          : kind === "cash"
            ? "account_id=? AND date=?"
            : "id=?";
      if (next && kind === "instruments" && ((old as Instrument).eodhdTicker !== (next as Instrument).eodhdTicker || (old as Instrument).eodhdExchange !== (next as Instrument).eodhdExchange || (old as Instrument).quotation !== (next as Instrument).quotation)) db.prepare("DELETE FROM eodhd_results WHERE instrument_id=?").run((old as Instrument).id);
      const updatesInstrumentRate = kind === "instruments" && patch && Object.hasOwn(patch, "saleTaxRateOverride");
      const updatesInstrumentTax = kind === "instruments" && patch && Object.hasOwn(patch, "taxSetting");
      if (next) {
        const pairs = Object.entries(columns[kind]);
        const previous = old as Record<string, unknown>;
        const values = next as Record<string, unknown>;
        if ((!updatesInstrumentRate && !updatesInstrumentTax) || pairs.some(([field]) => previous[field] !== values[field])) {
          db.prepare(
            `UPDATE ${tables[kind]} SET ${pairs.map(([, column]) => column + "=?").join(",")} WHERE ${where}`,
          ).run(
            ...pairs.map(([field]) => {
              const value = values[field] ?? null;
              return typeof value === "boolean" ? Number(value) : value;
            }),
            ...key,
          );
        }
      } else
        db.prepare(`DELETE FROM ${tables[kind]} WHERE ${where}`).run(...key);
      if (kind === "transactions" && next) syncCashAdjustment(db, next as Transaction, old as Transaction);
      if (next && updatesInstrumentRate) {
        const instrument = next as Instrument;
        saveSaleTaxRateOverride(db, instrument.id, instrument.saleTaxRateOverride ?? null);
        if (instrument.saleTaxRateOverride === null) delete instrument.saleTaxRateOverride;
      }
      if (next && updatesInstrumentTax) {
        const instrument = next as Instrument & { taxSetting?: unknown };
        saveInstrumentTaxSetting(db, instrument.id, normalizeInstrumentTaxSetting(instrument.taxSetting, instrument.assetType));
        delete instrument.taxSetting;
        instrument.taxHistory = instrumentTaxHistories(db).get(instrument.id);
      }
      return next as RecordMap[Collection] | null;
    })
    .immediate();
}
export function normalizeMetadata(
  db: Database,
  kind: "accounts" | "instruments",
  input: object,
): any {
  const row = { ...input } as any;
  row.name = row.name.trim();
  if (!row.name) failure("name", "Enter a name");
  if (kind === "accounts") {
    if (row.kind !== "broker" && db.prepare("SELECT 1 FROM cash_adjustments WHERE account_id=? LIMIT 1").get(row.id))
      failure("kind", "Remove this account’s transaction cash adjustments before changing it to a bank", 409);
    if (
      row.kind !== "broker" &&
      db.prepare("SELECT 1 FROM instruments WHERE default_broker_id = ? LIMIT 1").get(row.id)
    )
      failure("kind", "Clear this account's default broker assignments before changing its kind", 409);
    if (row.holdsCash === undefined) row.holdsCash = true;
    if (typeof row.holdsCash !== "boolean")
      failure("holdsCash", "Choose whether this account holds cash");
    row.institution = row.institution.trim();
    if (!row.institution) failure("institution", "Enter an institution");
    row.trackingStart = row.trackingStart
      ? date(row.trackingStart, "trackingStart")
      : null;
    row.trackingEnd = row.trackingEnd
      ? date(row.trackingEnd, "trackingEnd")
      : null;
    if (
      row.trackingStart &&
      row.trackingEnd &&
      row.trackingStart > row.trackingEnd
    )
      failure("trackingEnd", "Tracking end must be on or after tracking start");
  } else {
    if (row.saleTaxRateOverride !== undefined && row.saleTaxRateOverride !== null)
      row.saleTaxRateOverride = normalizeSaleTaxRate(row.saleTaxRateOverride, "saleTaxRateOverride");
    for (const field of ["market", "eodhdTicker", "eodhdExchange"]) row[field] = row[field]?.trim() || null;
    row.eodhdTicker = row.eodhdTicker?.toUpperCase() || null;
    row.eodhdExchange = row.eodhdExchange?.toUpperCase() || null;
    if (row.eodhdQuotationConfirmed === undefined) row.eodhdQuotationConfirmed = false;
    if (typeof row.eodhdQuotationConfirmed !== "boolean") failure("eodhdQuotationConfirmed", "Confirm the quotation convention");
    if (!row.eodhdTicker || !row.eodhdExchange) row.eodhdQuotationConfirmed = false;
    if (Boolean(row.eodhdTicker) !== Boolean(row.eodhdExchange)) failure("eodhdTicker", "Enter both EODHD ticker and exchange, or leave both blank");
    if (row.defaultBrokerId === undefined) row.defaultBrokerId = null;
    if (
      row.defaultBrokerId !== null &&
      (typeof row.defaultBrokerId !== "string" ||
        !db.prepare("SELECT 1 FROM accounts WHERE id = ? AND kind = 'broker'").get(row.defaultBrokerId))
    )
      failure("defaultBrokerId", "Choose an existing broker account");
    if (row.assetType !== "bond" && db.prepare("SELECT 1 FROM bond_payments WHERE instrument_id=? LIMIT 1").get(row.id))
      failure("assetType", "Delete this bond’s forecast schedule before changing its asset type. Actual records remain preserved.");
    const allowed = exposuresByAssetType[row.assetType as AssetType];
    if (!Object.hasOwn(exposuresByAssetType, row.assetType))
      failure("assetType", "Choose a supported asset type");
    if (row.exposure === undefined) row.exposure = allowed[0];
    if (!allowed.includes(row.exposure))
      failure("exposure", `Choose a valid exposure for ${row.assetType}: ${allowed.join(", ")}`);
    row.isin = row.isin?.trim().toUpperCase() || null;
    if (
      row.isin &&
      db
        .prepare(
          "SELECT id FROM instruments WHERE isin = ? COLLATE NOCASE AND id <> ? LIMIT 1",
        )
        .get(row.isin, row.id)
    )
      failure(
        "isin",
        "This ISIN is already assigned to another instrument. Resolve the existing ISIN explicitly.",
        409,
      );
  }
  return row;
}
export function createMetadata(
  db: Database,
  kind: "accounts" | "instruments",
  input: object,
) {
  return db
    .transaction(() => {
      const row = normalizeMetadata(db, kind, { ...input, id: randomUUID() });
      insert(db, kind, row);
      if (kind === "instruments" && row.saleTaxRateOverride != null)
        saveSaleTaxRateOverride(db, row.id, row.saleTaxRateOverride);
      if (row.saleTaxRateOverride === null) delete row.saleTaxRateOverride;
      if (kind === "instruments" && Object.hasOwn(row, "taxSetting")) {
        const setting = normalizeInstrumentTaxSetting(row.taxSetting, row.assetType);
        saveInstrumentTaxSetting(db, row.id, setting);
        row.taxHistory = [setting];
        delete row.taxSetting;
      }
      return row;
    })
    .immediate();
}
export function reorder(
  db: Database,
  input: {
    accountId: string;
    instrumentId: string;
    date: string;
    transactionIds: string[];
  },
) {
  return db
    .transaction(() => {
      date(input.date);
      const all = listRecords(db, "transactions");
      const day = all.filter(
        (t) =>
          t.accountId === input.accountId &&
          t.instrumentId === input.instrumentId &&
          t.date === input.date,
      );
      if (
        !day.length ||
        day.length !== input.transactionIds.length ||
        new Set(input.transactionIds).size !== day.length ||
        day.some((t) => !input.transactionIds.includes(t.id))
      )
        failure(
          "transactionIds",
          "Supply every transaction for this holding and date exactly once",
        );
      const updated = all.map((t) =>
        day.some((d) => d.id === t.id)
          ? { ...t, withinDayOrder: input.transactionIds.indexOf(t.id) + 1 }
          : t,
      );
      checkHistories(db, updated);
      // Move to unused positive positions first to satisfy the unique order constraint.
      const offset = Math.max(...day.map((t) => t.withinDayOrder)) + day.length;
      const update = db.prepare(
        "UPDATE transactions SET within_day_order=? WHERE id=?",
      );
      day.forEach((t, i) => update.run(offset + i + 1, t.id));
      input.transactionIds.forEach((id, i) => update.run(i + 1, id));
      return listRecords(db, "transactions");
    })
    .immediate();
}

// The receipt and all financial writes share the same SQLite transaction.
export function saveManualTransaction(db: Database, input: TransactionInput & { saveId?: string }) {
  return db.transaction(() => {
    const { saveId, ...row } = input;
    const normalized = normalizeEntryRow(db, "transactions", row) as TransactionInput;
    const fingerprint = duplicateKey([normalized.accountId, normalized.instrumentId, normalized.date, normalized.action, normalized.quantity, normalized.quote, normalized.fee, normalized.actualTotal, normalized.note, normalized.transactionRef, Boolean(normalized.cashAdjustment),
      ...(normalized.grossDisposalProceeds == null ? [] : [normalized.grossDisposalProceeds])]);
    if (saveId) {
      const receipt = db.prepare("SELECT fingerprint,result_json AS result FROM manual_save_receipts WHERE save_id=?").get(saveId) as { fingerprint: string; result: string } | undefined;
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) throw new DomainError("This save key was already used for another transaction. Start a new save.", 409);
        return JSON.parse(receipt.result) as Transaction;
      }
    }
    const transaction = saveBatch(db, { kind: "transactions", rows: [normalized] }, false).records[0] as Transaction;
    if (normalized.cashAdjustment) transaction.cashAdjustment = true;
    syncCashAdjustment(db, transaction);
    if (saveId) db.prepare("INSERT INTO manual_save_receipts(save_id,fingerprint,result_json) VALUES(?,?,?)").run(saveId, fingerprint, JSON.stringify(transaction));
    return transaction;
  }).immediate();
}
export function previewTransactionCash(db: Database, input: TransactionInput & { transactionId?: string }) {
  const row = normalizeEntryRow(db, "transactions", input) as TransactionInput;
  const instrument = listRecords(db, "instruments").find(i => i.id === row.instrumentId)!;
  const snapshot = listRecords(db, "cash").filter(s => s.accountId === row.accountId && s.date <= row.date).at(-1);
  const change = cashChange(row, instrument.quotation);
  const adjustments = listCashAdjustments(db).filter(a => a.transactionId !== input.transactionId);
  adjustments.push({ transactionId: "preview", accountId: row.accountId, date: row.date, amount: change });
  return { effectiveDate: row.date, change, sourceDate: snapshot?.date ?? null, value: calculatedCash(snapshot, adjustments, row.date).value, covered: Boolean(snapshot && snapshot.date === row.date) };
}
