import { useFinancialReadOnly } from "./financial-access.tsx";
import { useDesktop } from "./useDesktop.ts";
import { DateInput } from "./DateInput.tsx";
import { useEffect, useRef, useState } from "react";
import { assetTypes, exposureLabels, exposuresByAssetType } from "@financial-life/domain/contracts";
import type { Account, Instrument, AssetType, Exposure, Price, CashSnapshot, Transaction } from "@financial-life/domain/contracts";
import { displayDate, parseDate } from "@financial-life/domain/input";
import { InstrumentTaxFields, taxDraft, taxSetting } from "./InstrumentTaxFields.tsx";
import { fullySoldInstruments, isStale, latestDates, staleAfterDays } from "@financial-life/domain/freshness";
import { request, write } from "./api.ts";
import { useRecordEditor } from "./useRecordEditor.ts";
import { accountTable, instrumentTable } from "./metadata-tables.ts";
import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";
import { queryRows } from "./table-query.ts";
const staleDays = staleAfterDays(import.meta.env.VITE_STALE_AFTER_DAYS);

type PageProps = {
  accounts: Account[];
  onSaved: () => void;
  onPendingChange?: (pending: boolean) => void;
  onCancelCreate?: () => void;
  revision: number;
  active: boolean;
  loaded: boolean;
};

function useMetadataDraft<T>(initial: T | (() => T), guided: boolean) {
  const ordinaryDraft = useState(initial);
  const guidedDraft = useState(initial);
  return guided ? guidedDraft : ordinaryDraft;
}

type ObservationDates = {
  byId: Record<string, string>;
  fullySold?: Set<string>;
};

async function loadSnapshotDates(): Promise<ObservationDates> {
  const snapshots = await request<CashSnapshot[]>("/api/cash");
  return { byId: latestDates(snapshots, row => row.accountId) };
}

async function loadPriceDates(today: string): Promise<ObservationDates> {
  const [prices, transactions] = await Promise.all([
    request<Price[]>("/api/prices"),
    request<Transaction[]>("/api/transactions?to=" + today),
  ]);
  return {
    byId: latestDates(prices, row => row.instrumentId),
    fullySold: fullySoldInstruments(transactions, today),
  };
}

function useObservationDates(active: boolean, revision: number, today: string, load: (today: string) => Promise<ObservationDates>) {
  const [dates, setDates] = useState<ObservationDates | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setDates(null);
    setFailed(false);
    load(today).then(result => {
      if (live) setDates(result);
    }).catch(() => {
      if (live) setFailed(true);
    });
    return () => { live = false; };
  }, [active, revision, today, load]);
  return { dates, loading: !dates, failed };
}

function observationDate(observations: ReturnType<typeof useObservationDates>, id: string, missing: string, showStale: boolean) {
  if (observations.failed) return "Unavailable";
  if (!observations.dates) return "Loading…";
  const date = observations.dates.byId[id];
  if (!date) return missing;
  return <div className="observation-date">
    <time dateTime={date}>{displayDate(date)}</time>
    {showStale && isStale(date, staleDays) && <span className="stale-badge">Stale</span>}
  </div>;
}

function RecordMessages({ error, status, observationError }: { error: string; status: string; observationError: boolean }) {
  return <>
    {error && <p role="alert" className="error-list">{error}</p>}
    <p role="status" className="success">{status}</p>
    <p className="field-help">Observations are stale when older than {staleDays} calendar days.</p>
    {observationError && <p role="alert" className="error-list">Could not load latest observation dates. Reopen this page to retry.</p>}
  </>;
}

function useMetadataActions<T>(record: "account" | "instrument", onSaved: () => void, onPendingChange?: (pending: boolean) => void, guided = false) {
  const [error, setError] = useMetadataDraft("", guided);
  const [status, setStatus] = useMetadataDraft("", guided);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const endpoint = "/api/" + record + "s";

  async function saveRecord(id: string, payload: () => object, onSuccess: (saved: T) => boolean) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    onPendingChange?.(true);
    setError("");
    setStatus("");
    try {
      const saved = await write<T>(endpoint + (id ? "/" + id : ""), payload(), id ? "PATCH" : "POST");
      const hidden = onSuccess(saved);
      setStatus(hidden ? "Saved. This record is hidden by the table filters." : "Saved " + record);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
      onPendingChange?.(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this " + record + "? Referenced records must be handled first.")) return;
    try {
      await request(endpoint + "/" + id, { method: "DELETE" });
      onSaved();
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return { error, setError, status, busy, saveRecord, remove };
}

const accountBlank = {
  name: "",
  institution: "",
  kind: "broker",
  trackingStart: "",
  trackingEnd: "",
  holdsCash: true,
};

export function Accounts({ accounts, onSaved, onPendingChange, revision, active, loaded, onCreated, onCancelCreate }: PageProps & {
  onCreated?: (account: Account) => void;
}) {
  const guided = Boolean(onCreated);
  const readOnly = useFinancialReadOnly();
  const today = new Date().toLocaleDateString("en-CA");
  const observations = useObservationDates(active && !guided, revision, today, loadSnapshotDates);
  const accountDefinition = accountTable(accounts, { ...observations, snapshots: observations.dates?.byId ?? {}, prices: {} });
  const accountView = useTableView(accountDefinition, accounts);
  const [account, setAccount] = useMetadataDraft(accountBlank, guided);
  const [accountId, setAccountId] = useMetadataDraft("", guided);
  const accountEditor = useRecordEditor({ ready: active && loaded && !guided, empty: !accounts.length });
  const { error, setError, status, busy, saveRecord, remove } = useMetadataActions<Account>("account", onSaved, onPendingChange, guided);

  function reset() {
    setAccount(accountBlank);
    setAccountId("");
  }

  function cancel() {
    if (busy) return;
    reset();
    if (guided) onCancelCreate?.();
    else accountEditor.close();
    setError("");
  }

  function save(addAnother: boolean) {
    return saveRecord(accountId, () => ({
      ...account,
      trackingStart: account.trackingStart ? parseDate(account.trackingStart) : null,
      trackingEnd: account.trackingEnd ? parseDate(account.trackingEnd) : null,
    }), saved => {
      reset();
      if (onCreated) {
        onCreated(saved);
        return false;
      }
      const hidden = !queryRows([saved], accountDefinition, accountView.state).length;
      if (addAnother) accountEditor.show();
      else accountEditor.close(hidden);
      return hidden;
    });
  }

  return (
    <section>
      <h1>Accounts</h1>
      <p>Use a unique name for each bank or broker account.</p>
      <RecordMessages error={error} status={status} observationError={observations.failed} />
      <section aria-label="Accounts">
        {!guided && <div className="record-heading">
          <h2>Saved accounts</h2>
          <button disabled={readOnly} ref={accountEditor.toggleRef} type="button" aria-expanded={accountEditor.isOpen} aria-controls="account-editor"
            onClick={(e) => accountEditor.isOpen ? accountEditor.close() : accountEditor.show(e.currentTarget)}>
            {accountEditor.isOpen ? "Hide account form" : "Add account"}
          </button>
        </div>}
        <div ref={accountEditor.panelRef} id="account-editor" hidden={!guided && !accountEditor.isOpen} className="record-editor">
          <h3>{accountId ? "Edit account" : "New account"}</h3>
          <form
            aria-label="Account form"
            aria-busy={busy}
            onKeyDown={(e) => { if (e.key === "Escape") cancel(); }}
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "another");
            }}
          >
            <label>
              Account name
              <input
                required
                value={account.name}
                onChange={(e) =>
                  setAccount({ ...account, name: e.target.value })
                }
              />
            </label>
            <label>
              Institution
              <input
                required
                value={account.institution}
                onChange={(e) =>
                  setAccount({ ...account, institution: e.target.value })
                }
              />
            </label>
            <label>
              Account kind
              <select
                value={account.kind}
                onChange={(e) =>
                  setAccount({ ...account, kind: e.target.value })
                }
              >
                <option value="broker">Broker</option>
                <option value="bank">Bank</option>
              </select>
            </label>
            <label className="checkbox">
              <input
                aria-describedby="cash-tracking-help"
                type="checkbox"
                checked={account.holdsCash}
                onChange={(e) =>
                  setAccount({ ...account, holdsCash: e.target.checked })
                }
              />
              This account holds cash
            </label>
            <p className="field-help" id="cash-tracking-help">
              Turn off for accounts funded directly from another account. Reports
              exclude their cash balance; recorded snapshots are kept.
            </p>
            <label className="field-date">
              Tracking start
              <DateInput label="Tracking start" value={account.trackingStart} placeholder="Optional"
                onChange={value => setAccount({ ...account, trackingStart: value })} />
            </label>
            <label className="field-date">
              Tracking end
              <DateInput label="Tracking end" value={account.trackingEnd} placeholder="Optional"
                onChange={value => setAccount({ ...account, trackingEnd: value })} />
            </label>
            <div className="form-actions">
              <button className="primary" disabled={readOnly || busy}>
                Save account
              </button>
              {!guided && <button disabled={readOnly || busy} type="submit" value="another">Save and add another account</button>}
              <button type="button" onClick={() => cancel()}>
                {accountId ? "Cancel account edit" : "Cancel account"}
              </button>
            </div>
          </form>
        </div>
      {!guided && <>
      {loaded && <TableControls definition={accountDefinition} view={accountView} />}
      {accounts.length ? (
        <div className="table-scroll">
          <table aria-label="Accounts">
            <thead>
              <tr>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "name")!} view={accountView}>Name</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "institution")!} view={accountView}>Institution</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "kind")!} view={accountView}>Kind</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "holdsCash")!} view={accountView}>Holds cash</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "trackingStart")!} view={accountView}>Tracking dates</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "latestSnapshot")!} view={accountView}>Latest snapshot</SortHeader>
                <th className="row-action-cell">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accountView.rows.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.name}
                    <details className="record-details"><summary>CSV ID</summary><code>{a.id}</code></details>
                  </td>
                  <td>{a.institution}</td>
                  <td>{a.kind}</td>
                  <td>{a.holdsCash ? "Yes" : "No"}</td>
                  <td>
                    {a.trackingStart
                      ? displayDate(a.trackingStart)
                      : "Open start"}{" "}
                    – {a.trackingEnd ? displayDate(a.trackingEnd) : "Open end"}
                  </td>
                  <td>{a.holdsCash ? observationDate(observations, a.id, "No snapshot", !a.trackingEnd || a.trackingEnd > today) : "Not applicable"}</td>
                  <td className="row-action-cell">
                    <div className="row-actions">
                      <button
                        onClick={(e) => {
                          accountEditor.show(e.currentTarget);
                          const { id, ...fields } = a;
                          setAccountId(id);
                          setAccount({
                            ...fields,
                            trackingStart: a.trackingStart
                              ? displayDate(a.trackingStart)
                              : "",
                            trackingEnd: a.trackingEnd
                              ? displayDate(a.trackingEnd)
                              : "",
                          });
                        }}
                      >
                        Edit account
                      </button>
                      <button disabled={readOnly} onClick={() => void remove(a.id)}>
                        Delete account
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">No accounts recorded.</p>
      )}
      </>}
      </section>
    </section>
  );
}

const instrumentBlank = {
  name: "",
  isin: "",
  assetType: "etf" as AssetType,
  exposure: "unspecified" as Exposure,
  quotation: "per-unit",
  defaultBrokerId: "",
  market: "",
  eodhdTicker: "",
  eodhdExchange: "",
  eodhdQuotationConfirmed: false,
};

export function Instruments({
  accounts, instruments, onSaved, onPendingChange, revision, active, loaded, onOpenGuide, onOpenTaxRules, onCreated, onCancelCreate,
}: PageProps & {
  instruments: Instrument[];
  onCreated?: (instrument: Instrument) => void;
  onOpenGuide: () => void;
  onOpenTaxRules: () => void;
}) {
  const guided = Boolean(onCreated);
  const readOnly = useFinancialReadOnly();
  const desktop = useDesktop();
  const today = new Date().toLocaleDateString("en-CA");
  const observations = useObservationDates(active && !guided, revision, today, loadPriceDates);
  const instrumentDefinition = instrumentTable(instruments, accounts, { ...observations, snapshots: {}, prices: observations.dates?.byId ?? {} });
  const instrumentView = useTableView(instrumentDefinition, instruments);
  const [instrument, setInstrument] = useMetadataDraft(instrumentBlank, guided);
  const [instrumentId, setInstrumentId] = useMetadataDraft("", guided);
  const [tax, setTax] = useMetadataDraft(() => taxDraft(today), guided);
  const [taxChanged, setTaxChanged] = useMetadataDraft(false, guided);
  const taxHistory = instruments.find(row => row.id === instrumentId)?.taxHistory ?? [];
  const instrumentEditor = useRecordEditor({ ready: active && loaded && !guided, empty: !instruments.length });
  const { error, setError, status, busy, saveRecord, remove } = useMetadataActions<Instrument>("instrument", onSaved, onPendingChange, guided);

  function reset() {
    setInstrument(instrumentBlank);
    setInstrumentId("");
    setTax(taxDraft(today));
    setTaxChanged(false);
  }

  function cancel() {
    if (busy) return;
    reset();
    if (guided) onCancelCreate?.();
    else instrumentEditor.close();
    setError("");
  }

  function save(addAnother: boolean) {
    return saveRecord(instrumentId, () => ({
      ...instrument,
      isin: instrument.isin || null,
      defaultBrokerId: instrument.defaultBrokerId || null,
      market: instrument.market || null,
      eodhdTicker: instrument.eodhdTicker || null,
      eodhdExchange: instrument.eodhdExchange || null,
      ...(!instrumentId || taxChanged ? { taxSetting: taxSetting(tax, instrument.assetType) } : {}),
    }), saved => {
      reset();
      if (onCreated) {
        onCreated(saved);
        return false;
      }
      const hidden = !queryRows([saved], instrumentDefinition, instrumentView.state).length;
      if (addAnother) instrumentEditor.show();
      else instrumentEditor.close(hidden);
      return hidden;
    });
  }

  return (
    <section>
      <h1>Instruments</h1>
      <p>Use one instrument for each investment, even if you hold it in more than one account.</p>
      <RecordMessages error={error} status={status} observationError={observations.failed} />
      <section aria-label="Instruments">
        {!guided && <div className="record-heading">
          <h2 id="instrument-settings" tabIndex={-1} onFocus={() => instrumentEditor.reveal()}>Saved instruments</h2>
          <button disabled={readOnly} ref={instrumentEditor.toggleRef} type="button" aria-expanded={instrumentEditor.isOpen} aria-controls="instrument-editor"
            onClick={(e) => instrumentEditor.isOpen ? instrumentEditor.close() : instrumentEditor.show(e.currentTarget)}>
            {instrumentEditor.isOpen ? "Hide instrument form" : "Add instrument"}
          </button>
        </div>}
        <div ref={instrumentEditor.panelRef} id="instrument-editor" hidden={!guided && !instrumentEditor.isOpen} className="record-editor">
          <h3>{instrumentId ? "Edit instrument" : "New instrument"}</h3>
          <form
            aria-label="Instrument form"
            aria-busy={busy}
            onKeyDown={(e) => { if (e.key === "Escape") cancel(); }}
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "another");
            }}
          >
            <fieldset className="form-group"><legend>Instrument identity</legend>
            <label>
              Instrument name
              <input
                required
                value={instrument.name}
                onChange={(e) =>
                  setInstrument({ ...instrument, name: e.target.value })
                }
              />
            </label>
            <label>
              ISIN
              <input
                value={instrument.isin}
                placeholder="Optional"
                onChange={(e) =>
                  setInstrument({ ...instrument, isin: e.target.value })
                }
              />
            </label>
            <label>Market<input value={instrument.market} placeholder="Optional" onChange={e => setInstrument({ ...instrument, market: e.target.value })} /></label>
            </fieldset>
            <fieldset className="form-group"><legend>Broker defaults</legend>
            <label>
              Default broker
              <select
                aria-describedby="broker-default-help"
                value={instrument.defaultBrokerId}
                onChange={(e) => setInstrument({ ...instrument, defaultBrokerId: e.target.value })}
              >
                <option value="">Not assigned</option>
                {accounts.filter((a) => a.kind === "broker").map((a) => (
                  <option value={a.id} key={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <p className="field-help" id="broker-default-help">
              Selecting this instrument for a new transaction preselects its broker.
              You can choose another account for each transaction.
            </p>
            </fieldset>
            <fieldset className="form-group"><legend>Classification</legend>
            <label>
              Asset type
              <select
                value={instrument.assetType}
                onChange={(e) => {
                  const assetType = e.target.value as AssetType;
                  const allowed = exposuresByAssetType[assetType];
                  setInstrument({
                    ...instrument,
                    assetType,
                    exposure: allowed.includes(instrument.exposure) ? instrument.exposure : allowed[0],
                  });
                }}
              >
                {assetTypes.map((type) => (
                  <option value={type} key={type}>
                    {["etf", "etc", "etn"].includes(type) ? type.toUpperCase() : type[0].toUpperCase() + type.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <div><button id="instrument-guide-link" type="button" className="text-button guide-link" onClick={onOpenGuide}>Instrument guide</button></div>
            <label>
              Exposure
              <select
                aria-describedby="exposure-help"
                value={instrument.exposure}
                onChange={(e) => setInstrument({ ...instrument, exposure: e.target.value as Exposure })}
              >
                {exposuresByAssetType[instrument.assetType].map((value) => (
                  <option value={value} key={value}>{exposureLabels[value]}</option>
                ))}
              </select>
            </label>
            <p className="field-help" id="exposure-help">
              Exposure describes what drives the instrument’s value.
            </p>
            </fieldset>
            <InstrumentTaxFields assetType={instrument.assetType} draft={tax} history={taxHistory} onOpenTaxRules={onOpenTaxRules} onChange={draft => {
              setTax(draft);
              setTaxChanged(true);
            }} />
            <fieldset className="form-group"><legend>Quotation</legend>
            <label>
              Quotation convention
              <select
                aria-describedby="quotation-help"
                value={instrument.quotation}
                onChange={(e) =>
                  setInstrument({ ...instrument, quotation: e.target.value, eodhdQuotationConfirmed: false })
                }
              >
                <option value="per-unit">EUR per unit</option>
                <option value="percentage">Percentage of nominal</option>
              </select>
            </label>
            <p className="field-help" id="quotation-help">
              Quotation convention is fixed once transactions or prices depend
              on it.
            </p>
            </fieldset>
            <details className="form-disclosure">
              <summary>EODHD provider · {instrument.eodhdTicker && instrument.eodhdExchange ? `${instrument.eodhdTicker}.${instrument.eodhdExchange}` : "Optional automatic pricing"}</summary>
              <div className="form-group">
                <p className="field-help" id="provider-help">Set the ticker and exchange for automatic closing prices. Confirm the listing uses the quotation convention above.</p>
                {([ ["eodhdTicker", "EODHD ticker"], ["eodhdExchange", "EODHD exchange"] ] as const).map(([field, label]) => (
                  <label key={field}>{label}<input aria-describedby="provider-help" value={instrument[field]} onChange={e => setInstrument({ ...instrument, [field]: e.target.value, eodhdQuotationConfirmed: false })} /></label>
                ))}
                <label className="checkbox"><input type="checkbox" checked={instrument.eodhdQuotationConfirmed} onChange={e => setInstrument({ ...instrument, eodhdQuotationConfirmed: e.target.checked })} /> I confirm the EODHD listing uses this instrument’s quotation convention</label>
              </div>
            </details>
            <div className="form-actions">
              <button className="primary" disabled={readOnly || busy}>
                Save instrument
              </button>
              {!guided && <button disabled={readOnly || busy} type="submit" value="another">Save and add another instrument</button>}
              <button type="button" onClick={() => cancel()}>
                {instrumentId ? "Cancel instrument edit" : "Cancel instrument"}
              </button>
            </div>
          </form>
        </div>
      {!guided && <>
      {loaded && <TableControls definition={instrumentDefinition} view={instrumentView} />}
      {instruments.length ? (
        <div className="table-scroll">
          <table aria-label="Instruments">
            <thead>
              <tr>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "name")!} view={instrumentView}>Name / ISIN</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "eodhdTicker")!} view={instrumentView}>Ticker</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "eodhdExchange")!} view={instrumentView}>Exchange</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "assetType")!} view={instrumentView}>Type</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "exposure")!} view={instrumentView}>Exposure</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "defaultBrokerId")!} view={instrumentView}>Default broker</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "quotation")!} view={instrumentView}>Quotation</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "latestPrice")!} view={instrumentView}>Latest price</SortHeader>
                <th className="row-action-cell">Actions</th>
              </tr>
            </thead>
            <tbody>
              {instrumentView.rows.map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.name}
                    <small>{i.isin || "No ISIN"}</small>
                    <details className="record-details"><summary>CSV ID</summary><code>{i.id}</code></details>
                  </td>
                  <td>{i.eodhdTicker || "Not set"}</td>
                  <td>{i.eodhdExchange || "Not set"}</td>
                  <td>{i.assetType}</td>
                  <td>{exposureLabels[i.exposure]}</td>
                  <td>{accounts.find((a) => a.id === i.defaultBrokerId)?.name ?? "Not assigned"}</td>
                  <td>{i.quotation === "percentage" ? "Percentage of nominal" : "EUR per unit"}</td>
                  <td>{observationDate(observations, i.id, "No price", !observations.dates?.fullySold?.has(i.id))}</td>
                  <td className="row-action-cell">
                    <div className="row-actions">
                      <button disabled={readOnly} aria-label="Edit instrument"
                        onClick={(e) => {
                          instrumentEditor.show(e.currentTarget);
                          setInstrumentId(i.id);
                          setTax(taxDraft(today, i.taxHistory?.findLast(setting => setting.effectiveDate <= today)));
                          setTaxChanged(false);
                          setInstrument({
                            name: i.name, assetType: i.assetType, exposure: i.exposure, quotation: i.quotation,
                            isin: i.isin ?? "", defaultBrokerId: i.defaultBrokerId ?? "", market: i.market ?? "",
                            eodhdTicker: i.eodhdTicker ?? "", eodhdExchange: i.eodhdExchange ?? "", eodhdQuotationConfirmed: i.eodhdQuotationConfirmed,
                          });
                        }}
                      >
                        {desktop ? "Edit" : "Edit instrument"}
                      </button>
                      <button disabled={readOnly} aria-label="Delete instrument" onClick={() => void remove(i.id)}>
                        {desktop ? "Delete" : "Delete instrument"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">No instruments recorded.</p>
      )}
      </>}
      </section>
    </section>
  );
}
