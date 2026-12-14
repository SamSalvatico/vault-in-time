import type { BrokerCommitRequest, BrokerImportPreview, BrokerImportRequest } from "@financial-life/domain/broker-import";
import { brokerRequestFingerprint, prepareBrokerImport, saveBrokerPlan } from "./broker-import.ts";
import { datasetGeneration } from './backups.ts';
import type { IncomeInput } from "@financial-life/domain/income";
import { listIncome, normalizeIncome, saveIncome } from "./income.ts";
import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { DomainError } from "@financial-life/domain/contracts";
import type { Account, Instrument, EntryKind, EntryRow, Transaction, TransactionInput, RowError } from "@financial-life/domain/contracts";
import type { ImportReviewRequest, ImportCommitRequest, ImportResult, ImportPreview, ImportPreviewRow } from "@financial-life/domain/imports";
import type { InstrumentTaxSetting } from "@financial-life/domain/sale-tax";
import { parseImportCsv } from "./csv.ts";
import { listRecords, normalizeEntryRow, normalizeMetadata, transactionSignature, validateBatch, saveBatch, createMetadata, mutateRecord } from "./records.ts";
import { Decimal } from "@financial-life/domain/finance";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ci = (s: string | null | undefined) => (s ?? "").toLocaleLowerCase();
const equalNumber = (a: string, b: string) => new Decimal(a).eq(new Decimal(b));
const fail = (message: string, field?: string): never => { throw new DomainError(message, 422, [{ message, field }]); };

export function prepareImport(db: Database.Database, request: ImportReviewRequest): { preview: ImportPreview; createRows: Record<string, unknown>[]; updateRows: { id: string; patch: Record<string, unknown> }[] } {
 if (request.instrumentTaxMode !== undefined && (request.kind !== "instruments" || !["default", "manual"].includes(request.instrumentTaxMode))) {
  fail("Choose a tax treatment for an Instruments CSV import", "instrumentTaxMode");
 }
 const taxSetting: InstrumentTaxSetting | undefined = request.kind === "instruments" ? {
  effectiveDate: new Date().toLocaleDateString("en-CA"), mode: request.instrumentTaxMode ?? "default", manualRate: null,
  bondEligibility: null, qualifyingPublicDebtShare: null,
 } : undefined;
 const parsed = parseImportCsv(request), errors: RowError[] = [...parsed.errors], rows: ImportPreviewRow[] = [], createRows: Record<string, unknown>[] = [];
 const accounts = listRecords(db, "accounts"), instruments = listRecords(db, "instruments"), transactions = listRecords(db, "transactions"), cash = listRecords(db, "cash"), prices = listRecords(db, "prices");
 const incomes = request.kind === "income" ? listIncome(db) : [];
 const metadata: any[] = request.kind === "accounts" ? [...accounts] : [...instruments];
 const updateRows: { id: string; patch: Record<string, unknown> }[] = [];
 const pendingEntries: { row: number; value: EntryRow | IncomeInput; view: ImportPreviewRow }[] = [];
 const choiceKeys = new Set<string>();
 function resolve<T extends Account | Instrument>(value: string, all: T[], field: "account" | "instrument" | "default_broker", isin = false): T {
  const matches = all.filter(x => x.id === value || ci(x.name) === ci(value) || (isin && "isin" in x && !!x.isin && ci(x.isin) === ci(value)));
  if (matches.length !== 1) return fail(matches.length ? "Reference is ambiguous; use an unambiguous ID" : "Unknown reference", field);
  return matches[0];
 }
 for (const item of parsed.rows) {
  const v = item.values, view: ImportPreviewRow = { row: item.row, values: { ...v }, disposition: "create" }; rows.push(view);
  if (errors.some(e => e.row === item.row)) { view.disposition = "error"; continue; }
  try {
   if (request.kind === "accounts" || request.kind === "instruments") {
    const kind = request.kind;
    const byId = v.id ? metadata.find(x => x.id === v.id && !String(x.id).startsWith("pending-")) : undefined;
    if (v.id && !byId) fail("Unknown internal ID", "id");
    const byIsin = kind === "instruments" && v.isin ? metadata.filter(x => ci(x.isin) === ci(v.isin)) : [];
    if (byIsin.length > 1 || (byId && byIsin.length && byId !== byIsin[0])) fail("Conflicting or ambiguous identifiers", "isin");
    const byName = metadata.filter(x => ci(x.name) === ci(v.name));
    let match = byId ?? byIsin[0];
    if (!match && !(kind === "instruments" && v.isin)) { if (byName.length > 1) fail("Name is ambiguous", "name"); match = byName[0]; }
    const broker = kind === "instruments" ? (v.default_broker ? resolve(v.default_broker, accounts, "default_broker") : accounts.find(a => a.id === match?.defaultBrokerId)) : undefined;
    if (broker && broker.kind !== "broker") fail("Choose an existing broker account", "default_broker");
    if (broker) view.resolved = { account: { id: broker.id, name: broker.name } };
    const raw: any = kind === "accounts" ? { name: v.name, institution: v.institution, kind: v.kind, trackingStart: v.tracking_start || match?.trackingStart || null, trackingEnd: v.tracking_end || match?.trackingEnd || null } : { name: v.name, assetType: v.asset_type, exposure: v.exposure || match?.exposure, quotation: v.quotation, isin: v.isin || match?.isin || null, defaultBrokerId: broker?.id ?? null, market: v.market || match?.market || null, eodhdTicker: v.eodhd_ticker || match?.eodhdTicker || null, eodhdExchange: v.eodhd_exchange || match?.eodhdExchange || null };
    const normalized = normalizeMetadata(db, kind, { ...raw, id: match?.id ?? `pending-${item.row}` });
    if (match) {
     if (kind === "instruments" && v.default_broker && normalized.defaultBrokerId !== match.defaultBrokerId) fail("Existing default broker differs; edit it explicitly", "default_broker");
     const fields = kind === "accounts" ? ["name", "institution", "kind", ...(v.tracking_start ? ["trackingStart"] : []), ...(v.tracking_end ? ["trackingEnd"] : [])] : ["name", "assetType", "quotation", ...(v.isin ? ["isin"] : []), ...(v.exposure ? ["exposure"] : [])];
     if (fields.some(k => k === "name" || k === "isin" ? ci(normalized[k]) !== ci(match[k]) : normalized[k] !== match[k])) fail("Existing metadata differs; edit it explicitly");
     const patch: Record<string, unknown> = {};
     if (kind === "instruments") for (const field of ["market", "eodhdTicker", "eodhdExchange"]) if (normalized[field] !== match[field]) patch[field] = normalized[field];
     if (Object.keys(patch).length && String(match.id).startsWith("pending-")) fail("Conflicting metadata for an instrument in this file");
     if (Object.keys(patch).length) { updateRows.push({id:match.id,patch}); Object.assign(match,patch); view.disposition = "update"; } else view.disposition = "skip";
    } else { metadata.push(normalized); const { id, ...creation } = normalized; createRows.push(taxSetting ? { ...creation, taxSetting } : creation); }
   } else {
    const kind = request.kind;
    const a = kind !== "prices" ? resolve(v.account, accounts, "account") : undefined;
    const i = kind !== "cash" ? resolve(v.instrument, instruments, "instrument", true) : undefined;
    view.resolved = { ...(a ? { account: { id: a.id, name: a.name } } : {}), ...(i ? { instrument: { id: i.id, name: i.name } } : {}) };
    if (kind === "income") {
     const value = normalizeIncome(db, { date: v.date, accountId: a!.id, instrumentId: i!.id, paymentType: v.payment_type as IncomeInput["paymentType"], amount: v.amount, note: v.note || "" });
     const signature = (x: IncomeInput) => JSON.stringify([x.date,x.accountId,x.instrumentId,x.paymentType,x.amount]);
     const matches = [...incomes.map(x=>({id:x.id,value:x})), ...pendingEntries.map(x=>({id:`row-${x.row}`,value:x.value as IncomeInput}))].filter(x=>signature(x.value)===signature(value)).map(x=>x.id).sort();
     if (matches.length) { const key=hash(["income-duplicate",item.row,signature(value),matches]);view.duplicateKey=key;choiceKeys.add(key);const choice=request.choices?.[key];view.disposition=choice==="keep"?"create":choice==="skip"?"skip":"duplicate"; }
     pendingEntries.push({row:item.row,value,view});continue;
    }
    const raw: any = kind === "cash" ? { date: v.date, accountId: a!.id, balance: v.balance } : kind === "prices" ? { date: v.date, instrumentId: i!.id, quote: v.quote } : { date: v.date, accountId: a!.id, instrumentId: i!.id, action: v.action, quantity: v.quantity, quote: v.quote, fee: v.fee || "0", actualTotal: v.actual_total || null, note: v.note || "", transactionRef: v.transaction_ref || null };
    const value = normalizeEntryRow(db, kind, raw);
    if (kind !== "transactions") {
     const existing: any[] = kind === "cash" ? cash : prices;
     const key = kind === "cash" ? "accountId" : "instrumentId", amount = kind === "cash" ? "balance" : "quote";
     const match: any = [...existing, ...pendingEntries.map(p => p.value)].find((x: any) => x[key] === (value as any)[key] && x.date === value.date);
     if (match) { if (!equalNumber(match[amount], (value as any)[amount])) fail("A different observation already exists for this date"); view.disposition = "skip"; }
    } else {
     const t = value as TransactionInput;
     const pool = [...transactions.map(x => ({ id: x.id, value: x })), ...pendingEntries.map(p => ({ id: `row-${p.row}`, value: p.value as TransactionInput }))];
     const ref = t.transactionRef && pool.find(x => x.value.accountId === t.accountId && x.value.transactionRef === t.transactionRef);
     if (ref) {
      if (transactionSignature(ref.value) !== transactionSignature(t) || (ref.value.note ?? "") !== (t.note ?? "")) fail("Transaction reference conflicts with existing contents", "transaction_ref");
      view.disposition = "skip";
     } else {
      const matches = pool.filter(x => transactionSignature(x.value) === transactionSignature(t) && (!x.value.transactionRef || !t.transactionRef)).map(x => x.id).sort();
      if (matches.length) {
       const key = hash(["duplicate", item.row, transactionSignature(t), matches]); view.duplicateKey = key; choiceKeys.add(key);
       const choice = request.choices?.[key]; view.disposition = choice === "keep" ? "create" : choice === "skip" ? "skip" : "duplicate";
      }
     }
    }
    pendingEntries.push({ row: item.row, value, view });
   }
  } catch (e) {
   if (!(e instanceof DomainError)) throw e;
   view.disposition = "error"; errors.push(...e.errors.map(x => ({ ...x, row: item.row })));
  }
 }
 for (const key of Object.keys(request.choices ?? {})) if (!choiceKeys.has(key)) errors.push({ message: "Duplicate choices have changed; review again" });
 if (request.kind !== "accounts" && request.kind !== "instruments") {
  const selected = pendingEntries.filter(x => x.view.disposition === "create");
  if (selected.length) {
   const validation = request.kind === "income" ? { errors: [] as RowError[] } : validateBatch(db, { kind: request.kind as EntryKind, rows: selected.map(x => x.value as EntryRow) });
   for (const error of validation.errors) { const original = error.row ? selected[error.row - 1] : undefined; errors.push({ ...error, row: original?.row }); if (original) original.view.disposition = "error"; }
   selected.filter(x => x.view.disposition === "create").forEach(x => createRows.push(x.value as unknown as Record<string, unknown>));
  }
 }
 const created = rows.filter(r => r.disposition === "create").length, skipped = rows.filter(r => r.disposition === "skip").length;
 const updated = rows.filter(r => r.disposition === "update").length;
 const preview: ImportPreview = { ...(updated ? {updated} : {}), kind: request.kind, rows, errors, created, skipped, canSave: !errors.length && !rows.some(r => r.disposition === "duplicate" || r.disposition === "error"), reviewToken: "" };
 if (taxSetting) {
  preview.instrumentTaxMode = taxSetting.mode;
  preview.instrumentTaxEffectiveDate = taxSetting.effectiveDate;
 }
 preview.reviewToken = hash([datasetGeneration(db), request.kind, request.csv, Object.entries(request.choices ?? {}).sort(), rows, errors, accounts, instruments, transactions, cash, prices, incomes, listRecords(db, "openingPositions"), ...(taxSetting ? [taxSetting] : [])]);
 return { preview, createRows, updateRows };
}
export function previewImport(db: Database.Database, request: BrokerImportRequest): BrokerImportPreview;
export function previewImport(db: Database.Database, request: ImportReviewRequest): ImportPreview;
export function previewImport(db: Database.Database, request: ImportReviewRequest | BrokerImportRequest): ImportPreview | BrokerImportPreview;
export function previewImport(db: Database.Database, request: ImportReviewRequest | BrokerImportRequest): ImportPreview | BrokerImportPreview {
 return request.kind === "broker" ? prepareBrokerImport(db, request).preview : prepareImport(db, request).preview;
}

export function commitImport(db: Database.Database, request: ImportCommitRequest | BrokerCommitRequest): ImportResult {
 const { importId, reviewToken, ...review } = request;
 const fingerprint = request.kind === "broker" ? brokerRequestFingerprint(review as BrokerImportRequest) : hash([request.kind, request.csv, Object.entries(request.choices ?? {}).sort(([a], [b]) => a.localeCompare(b)), ...(request.instrumentTaxMode === undefined ? [] : [request.instrumentTaxMode])]);
 return db.transaction(() => {
  const receipt = db.prepare("SELECT fingerprint, result FROM import_receipts WHERE id=?").get(request.importId) as { fingerprint: string; result: string } | undefined;
  if (receipt) {
   if (receipt.fingerprint !== fingerprint) throw new DomainError("Import ID already belongs to different content", 409, undefined, "import_identity_conflict");
   return JSON.parse(receipt.result) as ImportResult;
  }
  if (request.kind === "broker") {
   const plan = prepareBrokerImport(db, review as BrokerImportRequest);
   const preview = plan.preview;
   if (preview.reviewToken !== reviewToken) throw new DomainError("Review the updated import before saving", 409, undefined, "review_required");
   if (!preview.canSave) throw new DomainError("Import requires correction or review decisions", 422, preview.errors);
   saveBrokerPlan(db, plan);
   const result = { importId, created: preview.created, skipped: preview.skipped, counts: preview.counts };
   db.prepare("INSERT INTO import_receipts(id,fingerprint,result) VALUES(?,?,?)").run(importId, fingerprint, JSON.stringify(result));
   return result;
  }
  const { preview, createRows, updateRows } = prepareImport(db, request);
  if (preview.reviewToken !== request.reviewToken) throw new DomainError("Review the updated import before saving", 409, undefined, "review_required");
  if (!preview.canSave) throw new DomainError("Import requires correction or duplicate decisions", 422, preview.errors.length ? preview.errors : [{ message: "Review duplicate decisions" }]);
  if (request.kind === "accounts" || request.kind === "instruments") for (const row of createRows) createMetadata(db, request.kind, row);
  if (request.kind === "instruments") for (const row of updateRows) mutateRecord(db,"instruments",[row.id],row.patch);
  if (request.kind === "income") for (const row of createRows) saveIncome(db,row as IncomeInput);
  if (request.kind !== "accounts" && request.kind !== "instruments" && request.kind !== "income" && createRows.length) saveBatch(db, { kind: request.kind, rows: createRows as EntryRow[] }, false);
  const result = { importId: request.importId, created: preview.created, skipped: preview.skipped, ...(preview.updated ? {updated:preview.updated} : {}) };
  db.prepare("INSERT INTO import_receipts(id,fingerprint,result) VALUES(?,?,?)").run(request.importId, fingerprint, JSON.stringify(result));
  return result;
 }).immediate();
}
