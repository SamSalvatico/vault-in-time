import { DataTable } from "./DataTable.tsx";
import { RecordSection } from "./RecordSection.tsx";
import { type Translator, appLabel } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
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
  loadFailed: boolean;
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

function observationDate(observations: ReturnType<typeof useObservationDates>, id: string, missing: string, showStale: boolean, appText: Translator) {
  if (observations.failed) return "Unavailable";
  if (!observations.dates) return "Loading…";
  const date = observations.dates.byId[id];
  if (!date) return missing;
  return <div className="observation-date">
    <time dateTime={date}>{displayDate(date)}</time>
    {showStale && isStale(date, staleDays) && <span className="stale-badge">{appText("stale")}</span>}
  </div>;
}

function RecordMessages({ error, status, observationError, showObservationNotes = true }: {
  error: string; status: string; observationError: boolean; showObservationNotes?: boolean;
}) {
  const { t: appText } = useAppLanguage();
  return <>
    {error && <p role="alert" className="error-list">{error}</p>}
    <p role="status" className="success">{status}</p>
    {showObservationNotes && <p className="field-help">{appText("observationsAreStaleWhenOlderThanStaledaysCalendar", { staleDays: staleDays })}</p>}
    {observationError && <p role="alert" className="error-list">{appText("couldNotLoadLatestObservationDatesReopenThis")}</p>}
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

export function Accounts({ accounts, onSaved, onPendingChange, revision, active, loaded, loadFailed, onCreated, onCancelCreate, brokerOnly = false }: PageProps & {
  onCreated?: (account: Account) => void;
  brokerOnly?: boolean;
}) {
  const { t: appText } = useAppLanguage();
  const guided = Boolean(onCreated);
  const readOnly = useFinancialReadOnly();
  const today = new Date().toLocaleDateString("en-CA");
  const observations = useObservationDates(active && !guided, revision, today, loadSnapshotDates);
  const accountDefinition = accountTable(accounts, { ...observations, snapshots: observations.dates?.byId ?? {}, prices: {} });
  const accountView = useTableView(accountDefinition, accounts);
  const [account, setAccount] = useMetadataDraft(accountBlank, guided);
  const [accountId, setAccountId] = useMetadataDraft("", guided);
  const accountEditor = useRecordEditor();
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
      kind: brokerOnly ? "broker" : account.kind,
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

  const editorPanel = (
        <div ref={accountEditor.panelRef} id="account-editor" hidden={!guided && !accountEditor.isOpen} className={guided ? "record-editor" : "record-editor record-editor-panel"}>
          {!brokerOnly && <h3>{accountId ? appText("editAccount") : appText("newAccount")}</h3>}
          <form
            aria-label={appText("accountForm")}
            aria-busy={busy}
            onKeyDown={(e) => { if (e.key === "Escape") cancel(); }}
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "another");
            }}
          >
            <label>{appText("accountName")}<input
                required
                value={account.name}
                onChange={(e) =>
                  setAccount({ ...account, name: e.target.value })
                }
              />
            </label>
            <label>{appText("institution")}<input
                required
                value={account.institution}
                onChange={(e) =>
                  setAccount({ ...account, institution: e.target.value })
                }
              />
            </label>
            {!brokerOnly && <label>{appText("accountKind")}<select
                value={account.kind}
                onChange={(e) =>
                  setAccount({ ...account, kind: e.target.value })
                }
              >
                <option value="broker">{appText("broker")}</option>
                <option value="bank">{appText("bank")}</option>
              </select>
            </label>}
            <label className="checkbox">
              <input
                aria-describedby="cash-tracking-help"
                type="checkbox"
                checked={account.holdsCash}
                onChange={(e) =>
                  setAccount({ ...account, holdsCash: e.target.checked })
                }
              />{appText("thisAccountHoldsCash")}</label>
            <p className="field-help" id="cash-tracking-help">{appText("turnOffForAccountsFundedDirectlyFromAnother")}</p>
            <label className="field-date">{appText("trackingStart")}<DateInput label={appText("trackingStart")} value={account.trackingStart} placeholder={appText("optional")}
                onChange={value => setAccount({ ...account, trackingStart: value })} />
            </label>
            <label className="field-date">{appText("trackingEnd")}<DateInput label={appText("trackingEnd")} value={account.trackingEnd} placeholder={appText("optional")}
                onChange={value => setAccount({ ...account, trackingEnd: value })} />
            </label>
            <div className="form-actions">
              <button className="primary" disabled={readOnly || busy}>{appText("saveAccount")}</button>
              {!guided && <button disabled={readOnly || busy} type="submit" value="another">{appText("saveAndAddAnotherAccount")}</button>}
              <button type="button" onClick={() => cancel()}>
                {accountId ? appText("cancelAccountEdit") : appText("cancelAccount")}
              </button>
            </div>
          </form>
        </div>
  );

  return (
    <section>
      <h1>{appText(brokerOnly ? "brokerAddAccount" : "accounts")}</h1>
      <p>{appText("useAUniqueNameForEachBankOr")}</p>
      <RecordMessages error={error} status={status} observationError={observations.failed} showObservationNotes={!brokerOnly} />
      {guided ? editorPanel : (
        <RecordSection heading={<h2>{appText("savedAccounts")}</h2>} actions={
          <button className="primary" disabled={readOnly} ref={accountEditor.toggleRef} type="button" aria-expanded={accountEditor.isOpen} aria-controls="account-editor"
            onClick={(e) => accountEditor.isOpen ? accountEditor.close() : accountEditor.show(e.currentTarget)}>
            {accountEditor.isOpen ? appText("hideAccountForm") : appText("addAccount")}
          </button>
        } editor={editorPanel}>
      {loaded && <TableControls definition={accountDefinition} view={accountView} cardSortLabel={appText("sortRecords")} />}
      {!loaded ? (
        !loadFailed && <p role="status">{appText("loadingSavedData")}</p>
      ) : accounts.length ? (
          <DataTable cards className="accounts-table" aria-label={appText("accounts")}>
            <thead>
              <tr>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "name")!} view={accountView}>{appText("name")}</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "institution")!} view={accountView}>{appText("institution")}</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "kind")!} view={accountView}>{appText("kind")}</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "holdsCash")!} view={accountView}>{appText("holdsCash")}</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "trackingStart")!} view={accountView}>{appText("trackingDates")}</SortHeader>
                <SortHeader field={accountDefinition.fields.find(field => field.id === "latestSnapshot")!} view={accountView}>{appText("latestSnapshot")}</SortHeader>
                <th className="row-action-cell" scope="col">{appText("actions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {accountView.rows.map((a) => (
                <tr role="row" key={a.id} className={accountId === a.id ? "selected-record" : undefined}>
                  <td role="cell" className="record-identity" data-label={appText("name")}>
                    <strong id={"account-row-" + a.id}>{a.name}</strong>
                    <details className="record-details"><summary>{appText("csvId")}</summary><code>{a.id}</code></details>
                  </td>
                  <td role="cell" data-label={appText("institution")}>{a.institution}</td>
                  <td role="cell" data-label={appText("kind")}>{a.kind}</td>
                  <td role="cell" data-label={appText("holdsCash")}>{a.holdsCash ? appText("yes") : appText("no")}</td>
                  <td role="cell" data-label={appText("trackingDates")}>
                    {a.trackingStart
                      ? displayDate(a.trackingStart)
                      : appText("openStart")}{" "}
                    – {a.trackingEnd ? displayDate(a.trackingEnd) : appText("openEnd")}
                  </td>
                  <td role="cell" data-label={appText("latestSnapshot")}>{a.holdsCash ? observationDate(observations, a.id, "No snapshot", !a.trackingEnd || a.trackingEnd > today, appText) : appText("notApplicable")}</td>
                  <td role="cell" className="row-action-cell">
                    <div className="row-actions">
                      <button aria-describedby={"account-row-" + a.id}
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
                      >{appText("editAccount")}</button>
                      <button className="danger-action" disabled={readOnly} aria-describedby={"account-row-" + a.id} onClick={() => void remove(a.id)}>{appText("deleteAccount")}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
      ) : (
        <p className="empty">{appText("noAccountsRecorded")}</p>
      )}
        </RecordSection>
      )}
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
  accounts, instruments, onSaved, onPendingChange, revision, active, loaded, loadFailed, onOpenGuide, onOpenTaxRules, onCreated, onCancelCreate,
}: PageProps & {
  instruments: Instrument[];
  onCreated?: (instrument: Instrument) => void;
  onOpenGuide: () => void;
  onOpenTaxRules: () => void;
}) {
  const { t: appText } = useAppLanguage();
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
  const instrumentEditor = useRecordEditor();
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

  const editorPanel = (
        <div ref={instrumentEditor.panelRef} id="instrument-editor" hidden={!guided && !instrumentEditor.isOpen} className={guided ? "record-editor" : "record-editor record-editor-panel"}>
          <h3>{instrumentId ? appText("editInstrument") : appText("newInstrument")}</h3>
          <form
            aria-label={appText("instrumentForm")}
            aria-busy={busy}
            onKeyDown={(e) => { if (e.key === "Escape") cancel(); }}
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "another");
            }}
          >
            <fieldset className="form-group"><legend>{appText("instrumentIdentity")}</legend>
            <label>{appText("instrumentName_fd42cce")}<input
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
                placeholder={appText("optional")}
                onChange={(e) =>
                  setInstrument({ ...instrument, isin: e.target.value })
                }
              />
            </label>
            <label>{appText("market")}<input value={instrument.market} placeholder={appText("optional")} onChange={e => setInstrument({ ...instrument, market: e.target.value })} /></label>
            </fieldset>
            <fieldset className="form-group"><legend>{appText("brokerDefaults")}</legend>
            <label>{appText("defaultBroker")}<select
                aria-describedby="broker-default-help"
                value={instrument.defaultBrokerId}
                onChange={(e) => setInstrument({ ...instrument, defaultBrokerId: e.target.value })}
              >
                <option value="">{appText("notAssigned")}</option>
                {accounts.filter((a) => a.kind === "broker").map((a) => (
                  <option value={a.id} key={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <p className="field-help" id="broker-default-help">{appText("selectingThisInstrumentForANewTransactionPreselects")}</p>
            </fieldset>
            <fieldset className="form-group"><legend>{appText("classification")}</legend>
            <label>{appText("assetType")}<select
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
            <div><button id="instrument-guide-link" type="button" className="text-button guide-link" onClick={onOpenGuide}>{appText("instrumentGuide")}</button></div>
            <label>{appText("exposure")}<select
                aria-describedby="exposure-help"
                value={instrument.exposure}
                onChange={(e) => setInstrument({ ...instrument, exposure: e.target.value as Exposure })}
              >
                {exposuresByAssetType[instrument.assetType].map((value) => (
                  <option value={value} key={value}>{exposureLabels[value]}</option>
                ))}
              </select>
            </label>
            <p className="field-help" id="exposure-help">{appText("exposureDescribesWhatDrivesTheInstrumentSValue")}</p>
            </fieldset>
            <InstrumentTaxFields assetType={instrument.assetType} draft={tax} history={taxHistory} onOpenTaxRules={onOpenTaxRules} onChange={draft => {
              setTax(draft);
              setTaxChanged(true);
            }} />
            <fieldset className="form-group"><legend>{appText("quotation")}</legend>
            <label>{appText("quotationConvention")}<select
                aria-describedby="quotation-help"
                value={instrument.quotation}
                onChange={(e) =>
                  setInstrument({ ...instrument, quotation: e.target.value, eodhdQuotationConfirmed: false })
                }
              >
                <option value="per-unit">{appText("eurPerUnit")}</option>
                <option value="percentage">{appText("percentageOfNominal")}</option>
              </select>
            </label>
            <p className="field-help" id="quotation-help">{appText("quotationConventionIsFixedOnceTransactionsOrPrices")}</p>
            </fieldset>
            <details className="form-disclosure">
              <summary>{appText("eodhdProvider")} {instrument.eodhdTicker && instrument.eodhdExchange ? appText("eodhdtickerEodhdexchange", { eodhdTicker: instrument.eodhdTicker, eodhdExchange: instrument.eodhdExchange }) : appText("optionalAutomaticPricing")}</summary>
              <div className="form-group">
                <p className="field-help" id="provider-help">{appText("setTheTickerAndExchangeForAutomaticClosing")}</p>
                {([ ["eodhdTicker", "EODHD ticker"], ["eodhdExchange", "EODHD exchange"] ] as const).map(([field, label]) => (
                  <label key={field}>{label}<input aria-describedby="provider-help" value={instrument[field]} onChange={e => setInstrument({ ...instrument, [field]: e.target.value, eodhdQuotationConfirmed: false })} /></label>
                ))}
                <label className="checkbox"><input type="checkbox" checked={instrument.eodhdQuotationConfirmed} onChange={e => setInstrument({ ...instrument, eodhdQuotationConfirmed: e.target.checked })} /> {appText("iConfirmTheEodhdListingUsesThisInstrument")}</label>
              </div>
            </details>
            <div className="form-actions">
              <button className="primary" disabled={readOnly || busy}>{appText("saveInstrument")}</button>
              {!guided && <button disabled={readOnly || busy} type="submit" value="another">{appText("saveAndAddAnotherInstrument")}</button>}
              <button type="button" onClick={() => cancel()}>
                {instrumentId ? appText("cancelInstrumentEdit") : appText("cancelInstrument")}
              </button>
            </div>
          </form>
        </div>
  );

  return (
    <section>
      <h1>{appText("instruments")}</h1>
      <p>{appText("useOneInstrumentForEachInvestmentEvenIf")}</p>
      <RecordMessages error={error} status={status} observationError={observations.failed} />
      {guided ? editorPanel : (
        <RecordSection heading={<h2 id="instrument-settings" tabIndex={-1} onFocus={() => instrumentEditor.reveal()}>{appText("savedInstruments")}</h2>} actions={
          <button className="primary" disabled={readOnly} ref={instrumentEditor.toggleRef} type="button" aria-expanded={instrumentEditor.isOpen} aria-controls="instrument-editor"
            onClick={(e) => instrumentEditor.isOpen ? instrumentEditor.close() : instrumentEditor.show(e.currentTarget)}>
            {instrumentEditor.isOpen ? appText("hideInstrumentForm") : appText("addInstrument")}
          </button>
        } editor={editorPanel}>
      {loaded && <TableControls definition={instrumentDefinition} view={instrumentView} cardSortLabel={appText("sortRecords")} />}
      {!loaded ? (
        !loadFailed && <p role="status">{appText("loadingSavedData")}</p>
      ) : instruments.length ? (
          <DataTable cards className="instruments-table" aria-label={appText("instruments")}>
            <thead>
              <tr>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "name")!} view={instrumentView}>{appText("nameIsin")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "eodhdTicker")!} view={instrumentView}>{appText("ticker")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "eodhdExchange")!} view={instrumentView}>{appText("exchange")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "assetType")!} view={instrumentView}>{appText("type")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "exposure")!} view={instrumentView}>{appText("exposure")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "defaultBrokerId")!} view={instrumentView}>{appText("defaultBroker")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "quotation")!} view={instrumentView}>{appText("quotation")}</SortHeader>
                <SortHeader field={instrumentDefinition.fields.find(field => field.id === "latestPrice")!} view={instrumentView}>{appText("latestPrice")}</SortHeader>
                <th className="row-action-cell" scope="col">{appText("actions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {instrumentView.rows.map((i) => (
                <tr role="row" key={i.id} className={instrumentId === i.id ? "selected-record" : undefined}>
                  <td role="cell" className="record-identity" data-label={appText("nameIsin")}>
                    <strong>{i.name}</strong>
                    <span hidden id={"instrument-row-" + i.id}>{i.name} · {i.isin || i.id}</span>
                    <small>{i.isin || appText("noIsin")}</small>
                    <details className="record-details"><summary>{appText("csvId")}</summary><code>{i.id}</code></details>
                  </td>
                  <td role="cell" data-label={appText("ticker")}>{i.eodhdTicker || appText("notSet")}</td>
                  <td role="cell" data-label={appText("exchange")}>{i.eodhdExchange || appText("notSet")}</td>
                  <td role="cell" data-label={appText("type")}>{i.assetType}</td>
                  <td role="cell" data-label={appText("exposure")}>{exposureLabels[i.exposure]}</td>
                  <td role="cell" data-label={appText("defaultBroker")}>{accounts.find((a) => a.id === i.defaultBrokerId)?.name ?? appText("notAssigned")}</td>
                  <td role="cell" data-label={appText("quotation")}>{i.quotation === "percentage" ? appText("percentageOfNominal") : appText("eurPerUnit")}</td>
                  <td role="cell" data-label={appText("latestPrice")}>{observationDate(observations, i.id, "No price", !observations.dates?.fullySold?.has(i.id), appText)}</td>
                  <td role="cell" className="row-action-cell">
                    <div className="row-actions">
                      <button disabled={readOnly} aria-describedby={"instrument-row-" + i.id} aria-label={appText("editInstrument")}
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
                        {desktop ? appText("edit") : appText("editInstrument")}
                      </button>
                      <button className="danger-action" disabled={readOnly} aria-describedby={"instrument-row-" + i.id} aria-label={appText("deleteInstrument")} onClick={() => void remove(i.id)}>
                        {desktop ? appText("delete") : appText("deleteInstrument")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
      ) : (
        <p className="empty">{appText("noInstrumentsRecorded")}</p>
      )}
        </RecordSection>
      )}
    </section>
  );
}
