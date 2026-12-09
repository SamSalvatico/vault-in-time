import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { DateInput } from "./DateInput.tsx";
import { useEffect, useRef, useState } from "react";
import type { Instrument } from "@financial-life/domain/contracts";
import { request, write, RequestError } from "./api.ts";
import { displayDate, parseDate } from "@financial-life/domain/input";
import { errorText } from "@financial-life/i18n";
import type { FetchRow } from "@financial-life/data/portable/prices";

type Lookup = FetchRow;
type Row = { instrumentId:string; name:string; ticker:string; exchange:string; date:string; quote:string; existing:string|null; action:string; quotation:string };
type Review = { rows:Row[]; token:string };
export function Eodhd({instruments,onSaved,onConfigure,onPricingSettings,active}:{instruments:Instrument[];onSaved:()=>void;onConfigure:()=>void;onPricingSettings:()=>void;active:boolean}) {
 const { language, t: appText } = useAppLanguage();
 const failure = (error: unknown) => error instanceof RequestError
  ? error.errors.map(issue => errorText(language, appText, issue)).join(" ") : appText("requestFailed");
 const readOnly=useFinancialReadOnly();
 const saveAttempt = useRef<{key:string;id:string;token:string}|null>(null);
 const [date,setDate] = useState(() => { const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1); return yesterday.toLocaleDateString("en-CA"); });
 const [ids,setIds] = useState<string[]>([]), [selected,setSelected] = useState<string[]>([]), [results,setResults] = useState<Lookup[]>([]), [review,setReview] = useState<Review|null>(null), [message,setMessage] = useState(""), [configured,setConfigured] = useState<boolean | null>(null), [checking,setChecking] = useState(true), [connectionError,setConnectionError] = useState(""), [messageState,setMessageState] = useState<"success" | "warning" | "error">("success"), [busy,setBusy] = useState(false), [operation,setOperation] = useState<"fetch" | "review" | "save">("fetch");
 const eligible = instruments.filter(i => i.eodhdTicker && i.eodhdExchange);
 async function checkConnection() {
  setChecking(true); setConnectionError("");
  try { const status = await request<{configured:boolean}>("/api/eodhd/status"); setConfigured(status.configured); }
  catch(e) { setConfigured(null); setConnectionError(failure(e)); }
  finally { setChecking(false); }
 }
 useEffect(() => { if (active) void checkConnection(); }, [active, language]);
 const toggle = (value:string, values:string[], setter:(v:string[])=>void) => setter(values.includes(value) ? values.filter(x=>x!==value) : [...values,value]);
 async function fetchSelected() {
  setOperation("fetch");
  setBusy(true); setMessage(""); setReview(null); setSelected([]); setResults([]);
  try {
   const rows = await write<Lookup[]>("/api/eodhd/fetch",{date:parseDate(date,true),ids}); setResults(rows);
   const successes = rows.filter(r=>r.status === "success" || r.status === "reused").map(r=>r.instrumentId);
   if (successes.length) { const preview = await write<Review>("/api/eodhd/review",{date:parseDate(date,true),ids:successes}); setReview(preview); setSelected(preview.rows.filter(r=>r.action === "create").map(r=>r.instrumentId)); }
  } catch(e) { setMessageState("error"); setMessage(failure(e)); } finally { setBusy(false); }
 }
 async function reviewCached() {
  setOperation("review");
  setBusy(true); setMessage(""); setReview(null); setSelected([]); setResults([]);
  try {
   const preview = await write<Review>("/api/eodhd/review",{date:parseDate(date,true),ids});
   setReview(preview);
   setResults(preview.rows.map(row=>({instrumentId:row.instrumentId,status:"reused",quote:row.quote})));
   if (!readOnly) setSelected(preview.rows.filter(row=>row.action === "create").map(row=>row.instrumentId));
   if (!preview.rows.length) { setMessageState("warning"); setMessage(appText("noMatchingCachedQuotesFetchQuotesForThis")); }
  } catch(e) { setMessageState("error"); setMessage(failure(e)); } finally { setBusy(false); }
 }
 async function save() {
  setOperation("save");
  setBusy(true); setMessage("");
  try {
   const selectionKey = JSON.stringify([date,selected]);
   if (saveAttempt.current?.key === selectionKey) {
    const result = await write<{saved:number}>("/api/eodhd/commit",{date:parseDate(date,true),ids:selected,token:saveAttempt.current.token,saveId:saveAttempt.current.id});
    saveAttempt.current = null; setMessageState("success"); setMessage(appText("pricesObservationsSaved", { count: result.saved })); setSelected([]); onSaved(); return;
   }
   const fresh = await write<Review>("/api/eodhd/review",{date:parseDate(date,true),ids:selected});
   const shown = selected.map(id => review!.rows.find(row=>row.instrumentId === id));
   if (JSON.stringify(fresh.rows) !== JSON.stringify(shown)) { setReview(fresh); setSelected([]); setMessageState("warning"); setMessage(appText("pricingReviewChanged")); return; }
   saveAttempt.current = {key:selectionKey,id:crypto.randomUUID(),token:fresh.token};
   const result = await write<{saved:number}>("/api/eodhd/commit",{date:parseDate(date,true),ids:selected,token:fresh.token,saveId:saveAttempt.current.id});
   saveAttempt.current = null;
   setMessageState("success"); setMessage(appText("pricesObservationsSaved", { count: result.saved })); setSelected([]); onSaved();
  } catch(e) { if (!(e instanceof RequestError) || e.code !== "network") saveAttempt.current = null; setMessageState("error"); setMessage(failure(e)); } finally { setBusy(false); }
 }
 return <section><h1>{appText("automaticPricing")}</h1><p>{appText("retrieveDailyClosingPricesForTheSelectedDate")}</p>
 {checking && <p role="status" className="loading">{appText("checkingThePricingConnection")}</p>}
 {connectionError && <div className="error-list" role="alert"><p>{connectionError}</p><button type="button" disabled={checking} onClick={()=>void checkConnection()}>{appText("retryConnectionCheck")}</button></div>}
 {configured === false && <div className="unavailable"><strong>{appText("eodhdApiKeyIsNotConfigured")}</strong><p>{appText("pricingKeyMissing")}</p><button type="button" onClick={onPricingSettings}>{appText("pricingOpenSettings")}</button></div>}
 <label className="field field-date">{appText("priceDate")} <DateInput label={appText("priceDate")} iso aria-describedby="price-date-help" disabled={busy} value={date} max={new Date().toLocaleDateString("en-CA")} onChange={value=>{setDate(value);setResults([]);setReview(null);setSelected([]);setMessage("");}} /></label>
 <p className="field-help" id="price-date-help">{appText("useACompletedTradingDayForTheInstrument")}</p>
 {eligible.length ? <>
 <div className="form-actions flush-actions"><button disabled={busy} type="button" onClick={()=>setIds(eligible.map(i=>i.id))}>{appText("selectAll")}</button><button disabled={busy || !ids.length} type="button" onClick={()=>setIds([])}>{appText("deselectAll")}</button><span className="field-help">{appText("lengthOfValue2Selected", { length: (ids.filter(id=>eligible.some(i=>i.id===id)).length ?? ""), value2: (eligible.length ?? "") })}</span></div>
 <ul className="selection-list">{eligible.map(i=><li key={i.id}><label className="checkbox"><input disabled={busy} type="checkbox" checked={ids.includes(i.id)} onChange={()=>toggle(i.id,ids,setIds)} /> <span>{i.name} <small>{i.eodhdTicker}.{i.eodhdExchange}</small></span></label></li>)}</ul>
 <div className="form-actions flush-actions"><button className="primary" disabled={readOnly || busy || checking || !configured || !ids.some(id=>eligible.some(i=>i.id===id)) || !date} onClick={()=>void fetchSelected()}>{appText("fetchPrices")}</button><button type="button" disabled={busy || !ids.some(id=>eligible.some(i=>i.id===id)) || !date} onClick={()=>void reviewCached()}>{appText("reviewCachedQuotes")}</button><button type="button" disabled={busy} onClick={onConfigure}>{appText("configureInstruments")}</button></div>
 </> : <div className="empty"><strong>{appText("noInstrumentsAreReadyForAutomaticPricing")}</strong><p>{appText("addAnEodhdTickerAndExchangeUnderThe")}</p><button type="button" onClick={onConfigure}>{appText("configureInstruments")}</button></div>}
 {busy && <p role="status" className="loading">{operation === "save" ? appText("checkingAndSavingSelectedPrices") : operation === "review" ? appText("readingCachedQuotes") : appText("fetchingAndCheckingClosingPrices")}</p>}
 {results.length > 0 && <><h2>{appText("preview")}</h2><p className="field-help">{appText("reviewTheSourceDateAndPriceForEach")}</p><DataTable aria-label={appText("preview")}><thead><tr><th>{appText("instrument")}</th><th>{appText("result")}</th><th>{appText("sourceDate")}</th><th className="numeric">{appText("existingPrice")}</th><th className="numeric">{appText("fetchedPrice")}</th><th>{appText("save")}</th></tr></thead><tbody>{results.map(r=>{const row=review?.rows.find(x=>x.instrumentId===r.instrumentId);const instrument=instruments.find(i=>i.id===r.instrumentId);return <tr key={r.instrumentId}><td>{instrument?.name}<small>{instrument?.eodhdTicker}.{instrument?.eodhdExchange}</small></td><td><span className={r.status === "success" || r.status === "reused" ? "complete" : "incomplete"}>{r.message ? errorText(language, appText, { ...r, message: r.message }) : appText(r.status === "reused" ? "priceFetchReused" : "priceFetchSuccess")}</span></td><td>{row ? displayDate(row.date) : appText("unavailable")}</td><td className="numeric">{row?.existing ?? "—"}</td><td className="numeric">{row?.quote ?? "—"}</td><td>{row && row.action !== "skip" && <label className="checkbox"><input disabled={readOnly || busy} type="checkbox" checked={selected.includes(row.instrumentId)} onChange={()=>toggle(row.instrumentId,selected,setSelected)} /> {row.action === "replace" ? appText("replaceExistingPrice") : appText("savePrice")}</label>}</td></tr>;})}</tbody></DataTable><div className="form-actions flush-actions"><button className="primary" disabled={readOnly || busy || !selected.length} onClick={()=>void save()}>{appText("saveSelectedPrices")}</button></div></>}
 {message && <p role={messageState === "error" ? "alert" : "status"} className={messageState === "error" ? "error-list" : messageState === "warning" ? "notice" : "success"}>{message}{messageState === "error" && appText("yourSelectionIsKeptCheckTheMessageAbove")}</p>}</section>;
}
