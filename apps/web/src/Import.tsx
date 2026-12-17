import { appLabel, errorText } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { useEffect, useRef, useState } from "react";
import { csvTemplate, importFormats } from "@financial-life/domain/imports";
import type { ImportKind, ImportChoices, ImportPreview, ImportCommitRequest, ImportResult } from "@financial-life/domain/imports";
import type { Account, Instrument } from "@financial-life/domain/contracts";
import { BrokerImport, type BrokerImportDestination, type BrokerImportReceipt } from "./BrokerImport.tsx";
import { displayDate } from "@financial-life/domain/input";
import { RequestError, write, displayField as formatPreviewField } from "./api.ts";

type SaveProps = { onSaved: () => void; onPendingChange?: (pending: boolean) => void };

export function Import({ active, broker, onModeChange, ...brokerProps }: SaveProps & {
  active: boolean;
  broker: boolean;
  onModeChange: (broker: boolean) => void;
  accounts: Account[];
  instruments: Instrument[];
  onOpen: (destination: BrokerImportDestination) => void;
  onNewImport: () => void;
  newBrokerAccountId: string;
  onCreateBroker: () => void;
  onCheckValue: (receipt: BrokerImportReceipt) => void;
}) {
  const { t } = useAppLanguage();
  const [visitedBroker, setVisitedBroker] = useState(false);
  useEffect(() => { if (broker) setVisitedBroker(true); }, [broker]);
  return <section>
    <h1>{t("import")}</h1>
    <div className="form-actions flush-actions csv-import-mode">
      <button type="button" aria-pressed={!broker} onClick={() => onModeChange(false)}>{t("vaultCsvTemplates")}</button>
      <button type="button" aria-pressed={broker} onClick={() => onModeChange(true)}>{t("brokerCsv")}</button>
    </div>
    <div hidden={broker}><TemplateImport onSaved={brokerProps.onSaved} onPendingChange={brokerProps.onPendingChange} /></div>
    {(broker || visitedBroker) && <BrokerImport active={active && broker} {...brokerProps} />}
  </section>;
}

function TemplateImport({ onSaved, onPendingChange }: SaveProps) {
 const { language: appLanguage, t: appText } = useAppLanguage();
 const displayField = (field: string, value: string | boolean | null | undefined) => formatPreviewField(field, value, appLanguage);
 const readOnly=useFinancialReadOnly();
 const [kind, setKind] = useState<ImportKind>("accounts"), [csv, setCsv] = useState(""), [loaded, setLoaded] = useState(false), [fileName, setFileName] = useState(""), [preview, setPreview] = useState<ImportPreview | null>(null), [choices, setChoices] = useState<ImportChoices>({}), [busy, setBusy] = useState(false), [error, setError] = useState(""), [status, setStatus] = useState("");
 const [instrumentTaxMode, setInstrumentTaxMode] = useState<"default" | "manual">("default");
 const source = { kind, csv, ...(kind === "instruments" ? { instrumentTaxMode } : {}) };
 const generation = useRef(0), saving = useRef(false), frozen = useRef<ImportCommitRequest | null>(null), identity = useRef(crypto.randomUUID()), fileInput = useRef<HTMLInputElement>(null);
 const alertRef = useRef<HTMLDivElement>(null);
 useEffect(() => { if (error || preview?.errors.length) alertRef.current?.focus(); }, [error, preview]);
 const format = importFormats[kind];
 function reset() { generation.current++; setBusy(false); setLoaded(false); setCsv(""); setFileName(""); setPreview(null); setChoices({}); setError(""); setStatus(""); frozen.current = null; identity.current = crypto.randomUUID(); if (fileInput.current) fileInput.current.value = ""; }
 async function upload(file?: File) {
  reset(); if (!file) return; const current = generation.current; setFileName(file.name);
  try { const text = await file.text(); if (generation.current === current) { setCsv(text); setLoaded(true); } }
  catch { if (generation.current === current) setError("Could not read this file. Select it again."); }
 }
 async function review(nextChoices = choices, refresh = false) {
  const current = ++generation.current; setBusy(true); setPreview(null); setError(""); setStatus("");
  try {
   let applicable = nextChoices;
   if (refresh && Object.keys(nextChoices).length) {
    const fresh = await write<ImportPreview>("/api/imports/preview", source);
    if (generation.current !== current) return;
    const keys = new Set(fresh.rows.map(row => row.duplicateKey).filter(Boolean));
    applicable = Object.fromEntries(Object.entries(nextChoices).filter(([key]) => keys.has(key))) as ImportChoices;
   }
   const result = await write<ImportPreview>("/api/imports/preview", { ...source, choices: applicable });
   if (generation.current !== current) return;
   setChoices(applicable); setPreview(result); frozen.current = null;
  } catch (e) { if (generation.current === current) setError((e as Error).message); }
  finally { if (generation.current === current) setBusy(false); }
 }
 async function save() {
  if (saving.current || (!frozen.current && !preview?.canSave)) return;
  const request = frozen.current ?? { ...source, choices, reviewToken: preview!.reviewToken, importId: identity.current };
  frozen.current = request; saving.current = true; setBusy(true); setError(""); onPendingChange?.(true);
  try {
   const result = await write<ImportResult>("/api/imports", request);
   reset(); setStatus(`Created ${result.created}, ${result.updated ? `updated ${result.updated}, ` : ""}skipped ${result.skipped}.`); onSaved();
  } catch (e) {
   if (e instanceof RequestError && e.code === "review_required") { frozen.current = null; setPreview(null); setError("The data changed. Preview again before saving."); }
   else setError((e as Error).message + " Retry save to safely repeat this request.");
  } finally { saving.current = false; setBusy(false); onPendingChange?.(false); }
 }
 function download() { const url = URL.createObjectURL(new Blob([csvTemplate(kind)], { type: "text/csv;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = `${kind}-template.csv`; a.click(); URL.revokeObjectURL(url); }
 return <section>
  <p>{appText("importAccountsAndInstrumentsFirstThenTransactionsInvestment")}</p>
  <div className="import-options">
   <label className="field field-short">{appText("csvType")} <select aria-label={appText("csvType")} value={kind} onChange={e => { reset(); setKind(e.target.value as ImportKind); setInstrumentTaxMode("default"); }}>{(Object.keys(importFormats) as ImportKind[]).map(k => <option key={k} value={k}>{appLabel(appText, importFormats[k].label)}</option>)}</select></label>
   {kind === "instruments" && <label className="field field-short">{appText("taxTreatmentForNewInstruments")}<select value={instrumentTaxMode} disabled={readOnly || busy || !!frozen.current} onChange={event => {
       setInstrumentTaxMode(event.target.value === "manual" ? "manual" : "default");
       setPreview(null); setError(""); setStatus("");
     }}>
       <option value="default">{appText("useSharedTaxDefaults")}</option>
       <option value="manual">{appText("setTaxManuallyWithABlankRate")}</option>
     </select>
   </label>}
  </div>
  <div className="import-source">
   <label className="field field-short">{appText("csvFile")} <input aria-describedby="csv-file-help" ref={fileInput} type="file" accept=".csv,text/csv" onChange={e => void upload(e.target.files?.[0])} /></label>
   <div className="form-actions">
    <button type="button" onClick={download}>{appText("downloadTemplate")}</button>
    <button className={preview?.canSave ? undefined : "primary"} type="button" disabled={readOnly || !loaded || busy || !!frozen.current} onClick={() => void review(choices, true)}>{appText("preview")}</button>
   </div>
  </div>
  <p className="field-help" id="csv-file-help">{appText("chooseACsvFilePreviewItsRowsThen")}</p>
  <details className="column-guide">
   <summary>{appText("labelCsvColumnGuideAndFormats", { label: appLabel(appText, format.label) })}</summary>
   <p>{appText("useExactHeadersDatesUseYyyyMmDd")}</p>
   {format.help.map(text => <p className="field-help" key={text}>{appLabel(appText, text)}</p>)}
   <DataTable aria-label={appText("csvColumnGuide")}><thead><tr><th>{appText("column")}</th><th>{appText("meaning")}</th><th>{appText("required")}</th><th>{appText("format")}</th><th>{appText("whenBlank")}</th><th>{appText("example")}</th></tr></thead><tbody>{format.columns.map(column => <tr key={column.header}><td><code>{column.header}</code></td><td>{appLabel(appText, column.description)}</td><td>{column.required ? appText("required") : appText("optional")}</td><td>{appLabel(appText, column.format)}</td><td>{appLabel(appText, column.blank)}</td><td>{column.example}</td></tr>)}</tbody></DataTable>
  </details>
  <p role="status" className={busy ? "loading" : "success"}>{busy ? (saving.current ? appText("savingTheReviewedImport") : appText("preparingTheImportPreview")) : status}</p>
  {fileName && <p className="field-help">{appText("selectedFilename", { fileName: fileName })}</p>}
  {error && <div ref={alertRef} role="alert" className="error-list" tabIndex={-1}>{error}</div>}
  {preview && <><h2>{appText("reviewImport")}</h2><p>{preview.created} {appText("toCreate")} {preview.updated ? appText("updatedToUpdate", { updated: preview.updated }) : ""}{preview.skipped} {appText("toSkip")}</p>
   {preview.created > 0 && preview.instrumentTaxEffectiveDate && <p className="field-help">{appText(preview.instrumentTaxMode === "manual" ? "importManualTaxFrom" : "importDefaultTaxFrom", { date: displayDate(preview.instrumentTaxEffectiveDate) })}
   </p>}
   {preview.errors.length > 0 && <div ref={alertRef} role="alert" className="error-list" tabIndex={-1}>{preview.errors.map((e, i) => <p key={i}>{e.row ? appText("rowRow", { row: e.row }) : ""}{e.field ? appText("field", { field: e.field }) : ""}{errorText(appLanguage, appText, e)}</p>)}</div>}
   <DataTable aria-label={appText("importPreview")}><thead><tr><th>{appText("row")}</th><th>{appText("values")}</th><th>{appText("result")}</th><th>{appText("duplicateDecision")}</th></tr></thead><tbody>{preview.rows.map(row => <tr key={row.row}><td>{row.row}</td><td>{Object.entries(row.values).map(([key, value]) => <div key={key}><strong>{key}:</strong> {displayField(key, value) ?? ""}</div>)}</td><td>{appLanguage === "en" ? row.disposition : appText(({create:"importCreate",update:"importUpdate",skip:"importSkip",error:"importError",duplicate:"importDuplicate"} as const)[row.disposition])}{row.resolved?.account && <div>{preview.kind === "instruments" ? appText("defaultBroker") : appText("account")}: {row.resolved.account.name}</div>}{row.resolved?.instrument && <div>{appText("instrumentName", { name: row.resolved.instrument.name })}</div>}</td><td>{row.duplicateKey && <label className="field">{appText("row")} {row.row} {appText("decision")} <select value={choices[row.duplicateKey] ?? ""} disabled={busy || !!frozen.current} onChange={e => { const next = { ...choices }; if (e.target.value) next[row.duplicateKey!] = e.target.value as "keep" | "skip"; else delete next[row.duplicateKey!]; setChoices(next); void review(next); }}><option value="">{appText("choose")}</option><option value="keep">{appText("keep")}</option><option value="skip">{appText("skip")}</option></select></label>}</td></tr>)}</tbody></DataTable>
  </>}
  <div className="import-save"><button className={frozen.current || preview?.canSave ? "primary" : undefined} type="button" disabled={readOnly || busy || (!frozen.current && !preview?.canSave)} onClick={() => void save()}>{frozen.current ? appText("retrySave") : appText("saveImport")}</button></div>
 </section>;
}
