import { useEffect, useRef, useState } from "react";
import { errorText, formatDate, formatExactDecimal } from "@financial-life/i18n";
import { DomainError, type CashSnapshot, type EntryRow, type Instrument, type PortfolioOverview, type Price, type RowError } from "@financial-life/domain/contracts";
import { parseDate, parseDecimal } from "@financial-life/domain/input";
import {
  observationAmount, observationDraft, rememberObservations, valuationUpdateGroups,
  type ValuationInput, type ValueKind,
} from "@financial-life/domain/valuation-updates";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DateInput } from "./DateInput.tsx";
import { DataTable } from "./DataTable.tsx";
import { Eodhd } from "./Eodhd.tsx";
import { RequestError, request, write } from "./api.ts";
import { useFinancialReadOnly } from "./financial-access.tsx";
import "./update-values.css";
import { Pensions } from "./Pensions.tsx";

type Observation = CashSnapshot | Price;
type Draft = { date: string; amount: string };

export function UpdateValues({ initial, instruments, revision, onExit, onTransaction, onChanged, onPendingChange }: {
  initial: PortfolioOverview["report"];
  instruments: Instrument[];
  revision: number;
  onExit: () => void;
  onTransaction: () => void;
  onChanged: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const { language, t } = useAppLanguage();
  const readOnly = useFinancialReadOnly();
  const [report, setReport] = useState(initial);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pricing, setPricing] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<Map<string, EntryRow>>(new Map());
  const [batch, setBatch] = useState<{ kind: ValueKind; focus: string; items: ValuationInput[] }>();
  const [quotes, setQuotes] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const load = () => {
      request<PortfolioOverview>("/api/reports/overview?" + new URLSearchParams({ date: initial.date }), options)
        .then(value => { if (!controller.signal.aborted) { setReport(value.report); setLoadError(""); } })
        .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); });
      request<{ configured: boolean }>("/api/eodhd/status", options)
        .then(value => { if (!controller.signal.aborted) setPricing(value.configured); })
        .catch(() => { if (!controller.signal.aborted) setPricing(false); });
    };
    load();
    return () => controller.abort();
  }, [initial.date, revision, retry]);
  useEffect(() => { if (!batch && !quotes) heading.current?.focus(); }, [batch, quotes]);

  const groups = valuationUpdateGroups(report, skipped, saved);
  const activeItems = [...groups.missing, ...groups.cash, ...groups.prices];
  const priceIds = activeItems.filter(item => item.kind === "prices").map(item => item.id);
  const priceFetch = pricing && priceIds.length > 0;
  function skip(item: ValuationInput, value: boolean) {
    setSkipped(previous => {
      const next = new Set(previous);
      if (value) next.add(item.key);
      else next.delete(item.key);
      return next;
    });
  }
  function recordSaved(records: Observation[]) {
    setSaved(previous => rememberObservations(previous, records));
    onChanged();
  }
  if (quotes) return <Eodhd active mode="fetch" instruments={instruments.filter(item => priceIds.includes(item.id))}
    fromValuation={initial.date} onBack={() => setQuotes(false)} onPendingChange={onPendingChange}
    onSaved={records => { recordSaved(records); setQuotes(false); }} />;
  if (batch) return <ValueBatch {...batch} date={initial.date} revision={revision}
    onBack={() => setBatch(undefined)} onPendingChange={onPendingChange}
    onSaved={(rows, done) => { recordSaved(rows); if (done) setBatch(undefined); }} />;

  const sections = [
    { key: "updateMissing", items: groups.missing },
    { key: "updateCashBalances", items: groups.cash },
    { key: "prices", items: groups.prices, fetch: priceFetch },
    { key: "updateSavedThisVisit", items: groups.saved },
    { key: "updateSkippedThisVisit", items: groups.skipped },
  ] as const;
  return <section className="update-values">
    <div className="section-heading">
      <h1 ref={heading} tabIndex={-1}>{t("updateValuesFor", { date: formatDate(language, report.date) })}</h1>
      <button type="button" onClick={onExit}>{t("backToOverview")}</button>
    </div>
    <p role="status">{t("updateMissingCount", { count: groups.missingCount })}</p>
    {loadError && <p role="alert" className="error-list">{loadError} <button type="button" onClick={() => setRetry(value => value + 1)}>{t("retryValuation")}</button></p>}
    <Pensions revision={revision} onChanged={onChanged} onPendingChange={onPendingChange} updateDate={initial.date}/>
    {!sections.some(section => section.items.length) && <p>{t("updateAllCurrent")}</p>}
    {sections.map(section => (section.items.length > 0 || ("fetch" in section && section.fetch)) &&
      <section key={section.key} className="update-value-group">
        <div className="section-heading">
          <h2>{t(section.key)}</h2>
          {"fetch" in section && section.fetch && <button type="button" onClick={() => setQuotes(true)}>{t("fetchQuotes")}</button>}
        </div>
        {section.items.length > 0 && <ul>
          {section.items.map(item => {
            const recorded = saved.get(item.key);
            const actionable = section.key !== "updateSavedThisVisit" && section.key !== "updateSkippedThisVisit";
            const add = t(item.kind === "cash" ? "updateAddBalance" : "mobileAddPrice");
            return <li key={item.key} className="update-value-row">
              <div><strong>{item.name}</strong><ValueReference item={item} />
                {actionable && recorded && <p className="field-help">{t("updateSavedNotUsed", { date: formatDate(language, recorded.date) })}</p>}
              </div>
              {section.key === "updateSkippedThisVisit" && <button type="button" onClick={() => skip(item, false)}>{t("updateReopen")}</button>}
              {actionable && <div className="report-shortcuts">
                <button type="button" className="primary" disabled={readOnly} aria-label={`${add} · ${item.name}`}
                  onClick={() => setBatch({ kind: item.kind, focus: item.key, items: activeItems.filter(value => value.kind === item.kind) })}>{add}</button>
                <button type="button" aria-label={`${t("updateSkip")} · ${item.name}`} onClick={() => skip(item, true)}>{t("updateSkip")}</button>
              </div>}
            </li>;
          })}
        </ul>}
      </section>
    )}
    <div className="report-shortcuts"><button type="button" disabled={readOnly} onClick={onTransaction}>{t("addTransaction")}</button></div>
  </section>;
}

function useValueLabels() {
  const { language, t } = useAppLanguage();
  return {
    unit: (item: ValuationInput) => t(item.quotation === "percentage" ? "percentageOfNominal" : "eurPerUnit"),
    dated: (item: ValuationInput, date: string, amount: string) => t("updateDatedValue", {
      date: formatDate(language, date),
      amount: formatExactDecimal(language, amount, 2) + (item.kind === "cash" ? " EUR" : item.quotation === "percentage" ? "%" : ` ${t("eurPerUnit")}`),
    }),
  };
}

function ValueReference({ item }: { item: ValuationInput }) {
  const { t, language } = useAppLanguage();
  const { dated } = useValueLabels();
  const observation = item.date && item.amount !== null ? dated(item, item.date, item.amount) : null;
  return <>
    {item.accounts.length > 0 && <small>{t("updateHeldAt", { accounts: item.accounts.join(", ") })}</small>}
    <small>{observation === null ? t(item.kind === "cash" ? "missingCashSnapshot" : "missingPrice")
      : item.calculatedValue === undefined ? observation
        : t("updateCalculatedCash", { value: formatExactDecimal(language, item.calculatedValue, 2) + " EUR", observation })}</small>
  </>;
}

function ValueBatch({ kind, items, focus, date, revision, onBack, onSaved, onPendingChange }: {
  kind: ValueKind;
  items: ValuationInput[];
  focus: string;
  date: string;
  revision: number;
  onBack: () => void;
  onSaved: (records: Observation[], close: boolean) => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const { t, language } = useAppLanguage();
  const readOnly = useFinancialReadOnly();
  const { unit, dated } = useValueLabels();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [known, setKnown] = useState<Observation[]>([]);
  const [editing, setEditing] = useState<{ item: ValuationInput; record: Observation; amount: string; stale?: boolean }>();
  const [corrected, setCorrected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const focusRow = useRef<HTMLInputElement>(null);
  const editField = useRef<HTMLInputElement>(null);
  useEffect(() => { focusRow.current?.focus(); }, []);
  useEffect(() => { if (editing) editField.current?.focus(); }, [editing?.record]);
  useEffect(() => {
    const controller = new AbortController();
    request<Observation[]>(`/api/${kind}`, { signal: controller.signal }).then(rows => {
      if (!controller.signal.aborted) setKnown(rows);
    }).catch(() => {});
    return () => controller.abort();
  }, [kind, revision]);
  const draftFor = (item: ValuationInput) => drafts[item.key] ?? { date, amount: "" };
  const existingFor = (item: ValuationInput) => {
    let day: string;
    try { day = parseDate(draftFor(item).date, true); } catch { return undefined; }
    return known.find(record => record.date === day && ("balance" in record ? record.accountId : record.instrumentId) === item.id);
  };
  const changed = (item: ValuationInput, patch: Partial<Draft>) => {
    setDrafts(previous => ({ ...previous, [item.key]: { ...draftFor(item), ...patch } }));
    setErrors(previous => ({ ...previous, [item.key]: "" }));
  };
  const rows = items.filter(item => !corrected.has(item.key));
  const dirty = Object.values(drafts).some(draft => draft.amount.trim() || draft.date !== date)
    || (editing && editing.amount !== observationAmount(editing.record));
  const filled = rows.filter(item => draftFor(item).amount.trim() !== "");
  const label = (item: ValuationInput) => t(kind === "cash" ? "updateBalanceAmount" : "updateQuoteAmount", { unit: unit(item) });
  const issueText = (issue: RowError) => errorText(language, t, issue);
  const failureText = (failure: unknown) => failure instanceof DomainError || failure instanceof RequestError
    ? failure.errors.map(issueText).join(" ") : t("requestFailed");

  async function save() {
    if (busy || readOnly) return;
    setError("");
    const issues: Record<string, string> = {};
    const records = filled.flatMap(item => {
      const draft = draftFor(item);
      try {
        return [observationDraft(item, parseDate(draft.date, true), parseDecimal(draft.amount))];
      } catch (failure) {
        issues[item.key] = failureText(failure);
        return [];
      }
    });
    setErrors(issues);
    if (!records.length || Object.keys(issues).length) return;
    await pending(async () => {
      try {
        const result = await write<{ records: Observation[] }>("/api/batches", { kind, rows: records });
        onSaved(result.records, true);
      } catch (failure) {
        if (failure instanceof RequestError) {
          const returned: Record<string, string> = {};
          for (const issue of failure.errors) {
            const item = issue.row && filled[issue.row - 1];
            if (item) returned[item.key] = issueText(issue);
            else setError(issueText(issue));
          }
          setErrors(returned);
        } else setError(t("requestFailed"));
        const latest = await request<Observation[]>(`/api/${kind}`).catch(() => undefined);
        if (latest) setKnown(latest);
      }
    });
  }

  async function saveCorrection() {
    if (!editing || editing.stale || busy || readOnly) return;
    const { item, record, amount } = editing;
    setError("");
    await pending(async () => {
      try {
        const path = `/api/${kind}/${encodeURIComponent(item.id)}/${record.date}`;
        const key = kind === "cash" ? "balance" : "quote";
        const saved = await write<Observation>(path, { [key]: parseDecimal(amount), expectedAmount: observationAmount(record) }, "PATCH");
        setEditing(undefined);
        setCorrected(previous => new Set(previous).add(item.key));
        onSaved([saved], rows.length === 1);
      } catch (failure) {
        if (failure instanceof RequestError && failure.code === "observation_changed")
          setEditing({ ...editing, stale: true });
        setError(failureText(failure));
      }
    });
  }

  async function pending(action: () => Promise<void>) {
    setBusy(true);
    onPendingChange(true);
    try { await action(); }
    finally { setBusy(false); onPendingChange(false); }
  }

  return <section className="update-values">
    <div className="section-heading">
      <h1>{t(kind === "cash" ? "updateAddBalances" : "updateAddPrices")}</h1>
      <button type="button" disabled={busy} onClick={() => { if (!dirty || window.confirm(t("updateExitDraft"))) onBack(); }}>{t("updateBackToList")}</button>
    </div>
    <p>{t("updateReviewBatch")} {t("updateUseActualDate")}</p>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <DataTable aria-label={t(kind === "cash" ? "updateCashBalances" : "prices")}>
        <thead><tr><th scope="col">{t(kind === "cash" ? "account" : "instrument")}</th>
          <th scope="col">{t("updateObservationDate")}</th><th scope="col">{t(kind === "cash" ? "balance" : "price")}</th></tr></thead>
        <tbody>{rows.map(item => {
          const draft = draftFor(item);
          const existing = existingFor(item);
          return <tr key={item.key}>
            <th scope="row">{item.name}<ValueReference item={item} /></th>
            <td><DateInput iso value={draft.date} label={`${t("updateObservationDate")} · ${item.name}`}
              disabled={busy || readOnly} onChange={value => changed(item, { date: value })} /></td>
            <td>
              <input ref={item.key === focus ? focusRow : undefined} value={draft.amount} inputMode="decimal"
                aria-label={`${label(item)} · ${item.name}`} aria-invalid={Boolean(errors[item.key])}
                disabled={busy || readOnly} onChange={event => changed(item, { amount: event.target.value })} />
              <small>{kind === "cash" ? "EUR" : unit(item)}</small>
              {errors[item.key] && <small role="alert" className="error-list">{errors[item.key]}</small>}
              {existing && <div>
                <small>{t("updateExistingValue", { observation: dated(item, existing.date, observationAmount(existing)) })}</small>
                <button type="button" disabled={busy || readOnly || !!editing} onClick={() => {
                  setError("");
                  setEditing({ item, record: existing, amount: observationAmount(existing) });
                }}>{t("updateEditExisting")}</button>
              </div>}
            </td>
          </tr>;
        })}</tbody>
      </DataTable>
      <div className="form-actions"><button type="submit" className="primary" disabled={busy || readOnly || !filled.length || !!editing}>{t(kind === "cash" ? "updateSaveBalances" : "updateSavePriceRows")}</button></div>
    </form>
    {editing && <form className="update-value-correction" onSubmit={event => { event.preventDefault(); void saveCorrection(); }}>
      <h2>{t("updateEditExisting")} · {editing.item.name}</h2>
      <p>{t("updatePrevious", { observation: dated(editing.item, editing.record.date, observationAmount(editing.record)) })}</p>
      <label className="field">{label(editing.item)}
        <input ref={editField} value={editing.amount} inputMode="decimal" disabled={busy || readOnly}
          onChange={event => setEditing({ ...editing, amount: event.target.value })} />
      </label>
      <div className="form-actions">
        <button type="submit" className="primary" disabled={busy || readOnly || editing.stale}>{t("saveChanges")}</button>
        {editing.stale && <button type="button" disabled={busy || readOnly} onClick={() => void pending(async () => {
          try {
            const latest = await request<Observation[]>(`/api/${kind}`);
            setKnown(latest);
            const current = latest.find(row => row.date === editing.record.date
              && ("balance" in row ? row.accountId : row.instrumentId) === editing.item.id);
            setError("");
            if (current) setEditing({ ...editing, record: current, stale: false });
            else {
              changed(editing.item, { date: editing.record.date, amount: editing.amount });
              setEditing(undefined);
            }
          } catch (failure) { setError(failureText(failure)); }
        })}>{t("updateReviewCurrent")}</button>}
        <button type="button" disabled={busy} onClick={() => {
          if (editing.amount === observationAmount(editing.record) || window.confirm(t("updateExitDraft"))) {
            setEditing(undefined);
            setError("");
          }
        }}>{t("cancel")}</button>
      </div>
    </form>}
    {error && <p role="alert" className="error-list">{error}</p>}
  </section>;
}
