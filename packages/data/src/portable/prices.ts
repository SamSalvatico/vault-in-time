import { datasetGeneration } from './backups.ts';
import type { Database } from "../database.ts";
import { sha256 } from "./crypto.ts";
import { Decimal } from "@financial-life/domain/finance";
import { DomainError } from "@financial-life/domain/contracts";
import type { RowError } from "@financial-life/domain/contracts";
import { parseDate } from "@financial-life/domain/input";
import { listRecords } from "./records.ts";
import { isAutomaticPriceDateAllowed } from "@financial-life/domain/eodhd-spacing";

type Provider = (ticker: string, exchange: string, date: string) => Promise<{ date: string; quote: string }>;
type Cached = { instrument_id: string; ticker: string; exchange: string; date: string; quote: string };
export type FetchRow = { instrumentId: string; status: "success" | "reused" | "blocked" | "failed"; quote?: string; referenceDate?: string } & Partial<Pick<RowError, "message" | "messageKey" | "messageValues">>;
const priceError = (message: string, messageKey: string, status = 422) => new DomainError(message, status, [{ message, messageKey }]);
const changed = () => priceError("Instrument configuration changed. Fetch prices again.", "pricingListingChanged", 409);
const replaced = () => priceError("The dataset changed. Fetch prices again.", "pricingDatasetChanged", 409);
const locks = new WeakMap<Database, Promise<void>>();
export async function fetchPrices(db: Database, ids: string[], date: string, gap: number, provider: Provider): Promise<FetchRow[]> {
 parseDate(date, true);
 if (date > new Date().toLocaleDateString("en-CA")) throw priceError("Choose a price date that is today or earlier.", "pricingFutureDate");
 if (!Number.isSafeInteger(gap) || gap < 0) throw priceError("Enter a nonnegative whole number of days.", "pricingInvalidSpacing");
 const generation = datasetGeneration(db), instruments = listRecords(db,"instruments");
 const previous = locks.get(db) ?? Promise.resolve(); let release!: () => void;
 const next = new Promise<void>(resolve => { release = resolve; }); locks.set(db, next);
 await previous;
 try {
  if (datasetGeneration(db) !== generation) throw replaced();
  const rows: FetchRow[] = [];
  const providerRequests = new Map<string, Promise<{date:string;quote:string}>>();
  for (const id of [...new Set(ids)]) {
   const fail = (error: DomainError) => rows.push({ instrumentId: id, status: "failed", ...error.errors[0] });
   if (datasetGeneration(db) !== generation) { fail(replaced()); continue; }
   const instrument = instruments.find(x => x.id === id);
   const currentListing = listRecords(db,"instruments").find(x => x.id === id);
   if (instrument && (!currentListing || currentListing.eodhdTicker !== instrument.eodhdTicker || currentListing.eodhdExchange !== instrument.eodhdExchange || currentListing.quotation !== instrument.quotation || !currentListing.eodhdQuotationConfirmed)) { fail(changed()); continue; }
   if (!instrument?.eodhdTicker || !instrument.eodhdExchange) { fail(priceError("Enter the ticker and exchange in instrument settings.", "pricingMissingListing")); continue; }
   if (!instrument.eodhdQuotationConfirmed) { fail(priceError("Confirm the listing quotation convention in instrument settings.", "pricingConfirmListing")); continue; }
   const saved = db.prepare("SELECT * FROM eodhd_results WHERE instrument_id=?").get(id) as Cached | undefined;
   if (saved && saved.ticker === instrument.eodhdTicker && saved.exchange === instrument.eodhdExchange && saved.date === date) { rows.push({instrumentId:id,status:"reused",quote:saved.quote}); continue; }
   if (saved && !isAutomaticPriceDateAllowed(date,saved.date,gap)) {
    rows.push({ instrumentId: id, status: "blocked", referenceDate: saved.date,
      message: `Choose a date at least ${gap} days from ${saved.date}, or enter a price manually.`,
      messageKey: "pricingSpacingBlocked", messageValues: { date: saved.date, days: gap } });
    continue;
   }
   try {
    const listingKey = JSON.stringify([instrument.eodhdTicker,instrument.eodhdExchange]);
    let request = providerRequests.get(listingKey);
    if (!request) { request = provider(instrument.eodhdTicker,instrument.eodhdExchange,date); providerRequests.set(listingKey,request); }
    const value = await request;
    if (datasetGeneration(db) !== generation) throw replaced();
    if (value.date !== date || !new Decimal(value.quote).isFinite() || new Decimal(value.quote).isNegative()) throw priceError("No valid price for the requested date.", "pricingNoQuote");
    const current = listRecords(db,"instruments").find(x => x.id === id);
    if (!current || current.eodhdTicker !== instrument.eodhdTicker || current.eodhdExchange !== instrument.eodhdExchange || current.quotation !== instrument.quotation || !current.eodhdQuotationConfirmed) throw changed();
    db.prepare("INSERT INTO eodhd_results VALUES(?,?,?,?,?) ON CONFLICT(instrument_id) DO UPDATE SET ticker=excluded.ticker,exchange=excluded.exchange,date=excluded.date,quote=excluded.quote").run(id,instrument.eodhdTicker,instrument.eodhdExchange,date,value.quote);
    rows.push({instrumentId:id,status:"success",quote:value.quote});
   } catch (e) { fail(e instanceof DomainError ? e : priceError("Could not fetch the price. Try again.", "pricingFetchError")); }
  }
  return rows;
 } finally { release(); if (locks.get(db) === next) locks.delete(db); }
}
const hash = (v: unknown) => sha256(JSON.stringify(v));
export function reviewPrices(db: Database, date: string, ids: string[]) {
 const instruments = listRecords(db,"instruments"), prices = listRecords(db,"prices");
 const rows = [...new Set(ids)].map(id => {
  const instrument = instruments.find(i => i.id === id);
  const result = db.prepare("SELECT * FROM eodhd_results WHERE instrument_id=? AND date=?").get(id,date) as Cached | undefined;
  const existing = prices.find(p => p.instrumentId === id && p.date === date)?.quote ?? null;
  if (!instrument || !instrument.eodhdQuotationConfirmed || !result || result.ticker !== instrument.eodhdTicker || result.exchange !== instrument.eodhdExchange) return null;
  const action = existing === null ? "create" : new Decimal(existing).eq(result.quote) ? "skip" : "replace";
  return {instrumentId:id, name:instrument.name, ticker:result.ticker, exchange:result.exchange, date, quote:result.quote, existing, action, quotation:instrument.quotation};
 }).filter(x => x !== null);
 return {rows, token:hash([datasetGeneration(db),rows])};
}
export function commitPrices(db: Database, date: string, ids: string[], token: string, saveId: string) {
 const fingerprint = hash([date,ids,token]);
 return db.transaction(() => {
  const receipt = db.prepare("SELECT fingerprint,result FROM eodhd_receipts WHERE id=?").get(saveId) as {fingerprint:string;result:string}|undefined;
  if (receipt) { if(receipt.fingerprint !== fingerprint) throw new DomainError("Save ID already used",409); return JSON.parse(receipt.result); }
  const review = reviewPrices(db,date,ids);
  if (review.rows.length !== new Set(ids).size || review.token !== token) throw new DomainError("Prices or instrument configuration changed; review again",409);
  const insert = db.prepare("INSERT INTO prices(instrument_id,date,quote) VALUES(?,?,?) ON CONFLICT(instrument_id,date) DO UPDATE SET quote=excluded.quote");
  for (const row of review.rows) if (row.action !== "skip") insert.run(row.instrumentId,date,row.quote);
  const result = {saved:review.rows.filter(row => row.action !== "skip").length};
  db.prepare("INSERT INTO eodhd_receipts VALUES(?,?,?)").run(saveId,fingerprint,JSON.stringify(result)); return result;
 }).immediate();
}

export async function eodhdProvider(key: string, ticker: string, exchange: string, date: string): Promise<{date:string;quote:string}> {
 if (!key) throw priceError("Add your EODHD API key in Settings.", "pricingKeyMissing");
 const get = async (path: string, params: Record<string,string>) => {
  const url = new URL(`https://eodhd.com/api/${path}`);
  for (const [k,v] of Object.entries({...params,fmt:"json",api_token:key})) url.searchParams.set(k,v);
  let response: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(),15000);
  try {
    const connection = () => priceError("Could not reach EODHD. Try again.", "pricingConnectionError");
    try { response = await fetch(url,{signal:controller.signal,redirect:"error"}); } catch { throw connection(); }
    if (response.status === 401) throw priceError("EODHD rejected the API key. Check it in Settings.", "pricingProviderInvalidKey");
    if (response.status === 403) throw priceError("Your EODHD subscription does not include these data.", "pricingProviderSubscription");
    if (response.status === 429) throw priceError("EODHD request limit reached. Try again later.", "pricingProviderRateLimit");
    if (response.status === 404) throw priceError("EODHD could not find this listing.", "pricingListingNotFound");
    if (!response.ok) throw priceError("EODHD could not complete the request. Try again.", "pricingFetchError");
    try { return await response.json(); }
    catch { throw controller.signal.aborted ? connection() : priceError("EODHD returned invalid data.", "pricingInvalidData"); }
  } finally { clearTimeout(timeout); }
 };
 const listing = await get(`exchange-symbol-list/${encodeURIComponent(exchange)}`,{symbols:ticker});
 const item = Array.isArray(listing) ? listing.find((x: any) => typeof x.Code === "string" && x.Code.toUpperCase() === ticker.toUpperCase()) : undefined;
 if (!item || item.Currency !== "EUR") throw priceError("Listing currency could not be verified as EUR.", "pricingListingCurrency");
 const data = await get(`eod/${encodeURIComponent(ticker)}.${encodeURIComponent(exchange)}`,{from:date,to:date,period:"d"});
 const bar = Array.isArray(data) ? data.find((x:any) => x.date === date) : undefined;
 if (!bar || typeof bar.close !== "number" || !Number.isFinite(bar.close)) throw priceError("No closing price available for the selected date.", "pricingNoQuote");
 return {date,quote:String(bar.close)};
}
