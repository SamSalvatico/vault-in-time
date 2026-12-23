import { appLabel, formatDecimal, formatExactDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Account, EntryKind, HoldingsReport, PortfolioOverview, WealthPoint } from "@financial-life/domain/contracts";
import { allocationGroups } from "@financial-life/domain/allocation";
import { displayDate, parseDate } from "@financial-life/domain/input";
import { valuationUpdateGroups } from "@financial-life/domain/valuation-updates";
import { samplePortfolio } from "@financial-life/domain/sample-portfolio";
import { request } from "./api.ts";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { DateInput } from "./DateInput.tsx";
import { BrokerImportSummary, type BrokerImportReceipt } from "./BrokerImport.tsx";
import { reportRange } from "./report-data.ts";
import "./overview-redesign.css";
import { PensionSummary, usePensions } from "./Pensions.tsx";

const HistoryChart = lazy(() => import("./ReportCharts.tsx").then(module => ({ default: module.HistoryChart })));
const today = () => reportRange("month", new Date()).to;
const assetPreviewLimit = 5;

export type OverviewEntry = {
  kind: EntryKind;
  date: string;
  accountId?: string;
  instrumentId?: string;
};

export function Overview({
  active, revision, accounts, samplePortfolioEnabled, setupAccountId, onSelectAccount, onCreateAccount,
  date, onDateChange, importReceipt, onImport, onDismissImport,
  onEntry, onRestoreBackup, onConnectDevice, onOpen, onUpdateValues, draftEntries,
}: {
  active: boolean;
  revision: number;
  accounts: Account[];
  samplePortfolioEnabled: boolean;
  setupAccountId: string;
  draftEntries: OverviewEntry[];
  date: string;
  onDateChange: (date: string) => void;
  importReceipt?: BrokerImportReceipt;
  onImport: () => void;
  onDismissImport: () => void;
  onSelectAccount: (id: string) => void;
  onCreateAccount: () => void;
  onUpdateValues: (report: PortfolioOverview["report"]) => void;
  onEntry: (entry: OverviewEntry) => void;
  onRestoreBackup: () => void;
  onConnectDevice: () => void;
  onOpen: (view: EntryKind | "reports" | "pensions") => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const [draftDate, setDraftDate] = useState(() => displayDate(date));
  const [result, setResult] = useState<PortfolioOverview>();
  const [dateError, setDateError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const pension = usePensions(revision);
  const included = pension.preferences?.overview ?? false;
  const [setupOpen, setSetupOpen] = useState(false);
  const [showAllCash, setShowAllCash] = useState(false);
  const [showAllInvestments, setShowAllInvestments] = useState(false);
  const readOnly = useFinancialReadOnly();
  const setupAccount = accounts.find(account => account.id === setupAccountId)
    ?? (accounts.length === 1 ? accounts[0] : undefined);
  const accountTracked = setupAccount &&
    (!setupAccount.trackingStart || setupAccount.trackingStart <= date) &&
    (!setupAccount.trackingEnd || setupAccount.trackingEnd >= date);
  const [sampleOpen, setSampleOpen] = useState(false);
  const sampleTrigger = useRef<HTMLButtonElement>(null);
  const setupTrigger = useRef<HTMLButtonElement>(null);
  const setupHeading = useRef<HTMLHeadingElement>(null);
  const overviewHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!samplePortfolioEnabled) setSampleOpen(false);
  }, [samplePortfolioEnabled]);

  useEffect(() => {
    setDraftDate(displayDate(date));
    setDateError("");
    setShowAllCash(false);
    setShowAllInvestments(false);
  }, [date]);

  useEffect(() => {
    setResult(undefined);
    setLoadError("");
    if (!active) {
      setSampleOpen(false);
      return;
    }
    const controller = new AbortController();
    const query = new URLSearchParams({ date, includePensions: String(included) });
    request<PortfolioOverview>("/api/reports/overview?" + query, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult(value); })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); });
    return () => controller.abort();
  }, [active, date, revision, retry, included]);

  function applyDate(value: string) {
    if (value !== date) {
      setResult(undefined);
      setLoadError("");
      onDateChange(value);
    }
    setDraftDate(displayDate(value));
    setDateError("");
  }

  if (!active) return null;
  if (samplePortfolioEnabled && sampleOpen) return <SamplePortfolio onExit={() => {
    setSampleOpen(false);
    requestAnimationFrame(() => sampleTrigger.current?.focus());
  }} />;

  const { state, firstRecordedDate, canStartWithCash, report } = result?.report.date === date ? result : {};
  const latest = today();
  const welcome = state === "setup" && !setupOpen;
  const incomplete = state === "incomplete";
  const hasValuation = report && (state === "complete" || incomplete);
  const holdings = report?.holdings.filter(holding => holding.quantity !== "0") ?? [];
  const usesEarlierInputs = report?.sources.some(source => source.date && source.date < date);
  const sampleAction = samplePortfolioEnabled && <button ref={sampleTrigger} type="button" onClick={() => setSampleOpen(true)}>{appText("trySamplePortfolio")}</button>;

  return <div className="overview-page">
    <header className={hasValuation ? "overview-header overview-header-valuation" : "overview-header"}>
      <h1 ref={overviewHeading} tabIndex={-1}>{appText(state === "setup" ? "welcome" : "overview")}</h1>
      {welcome && <div className="overview-valuation overview-welcome">
        <p>{appText("startWithOneBankOrBrokerOrOpen")}</p>
        <div className="report-shortcuts">
          <button type="button" className="primary" disabled={readOnly} onClick={onImport}>{appText("brokerImportFile")}</button>
          <button ref={setupTrigger} type="button" disabled={readOnly} onClick={() => {
            setSetupOpen(true);
            requestAnimationFrame(() => setupHeading.current?.focus());
          }}>{appText("startWithMyData")}</button>
          {sampleAction}
        </div>
        <div className="report-shortcuts overview-welcome-recovery">
          <button type="button" onClick={onRestoreBackup}>{appText("restoreABackup")}</button>
          <button type="button" onClick={onConnectDevice}>{appText("connectAnotherDevice")}</button>
        </div>
      </div>}
      <form className="overview-date" onSubmit={event => {
        event.preventDefault();
        try { applyDate(parseDate(draftDate)); }
        catch (error) { setDateError((error as Error).message); }
      }}>
        <label className="field">{appText("valuationDate")}<DateInput label={appText("valuationDate")} value={draftDate} onChange={setDraftDate}
            aria-invalid={!!dateError} aria-describedby={dateError ? "overview-date-error" : undefined} />
        </label>
        <button type="submit">{appText("updateValuation")}</button>
        {report && (hasValuation || pension.funds.some(f => !f.closedOn)) && <button type="button" className="primary" onClick={() => onUpdateValues(report)}>{appText("updateValues")}</button>}
      </form>
    </header>
    {importReceipt && <section className="overview-panel overview-import-result" aria-labelledby="overview-import-result">
      <h2 id="overview-import-result">{appText("brokerImportResult")}</h2>
      <BrokerImportSummary {...importReceipt} />
      <div className="report-shortcuts">
        <button type="button" onClick={onImport}>{appText("brokerViewImportResult")}</button>
        <button type="button" onClick={() => {
          onDismissImport();
          overviewHeading.current?.focus();
        }}>{appText("brokerDismissResult")}</button>
      </div>
    </section>}
    {dateError && <p id="overview-date-error" role="alert" className="error-list">{dateError}</p>}
    {loadError ? <>
      <p role="alert" className="error-list">{loadError}</p>
      <button type="button" onClick={() => setRetry(previous => previous + 1)}>{appText("retryValuation")}</button>
    </> : !report ? <p role="status" className="loading">{appText("loadingValuation")}</p>
      : state === "setup" ? setupOpen && <section className="overview-valuation">
        <h2 ref={setupHeading} tabIndex={-1}>{appText("setUpYourPortfolio")}</h2>
        {accounts.length > 0 && <label className="field overview-setup-account">{appText("setupAccount")}<select value={setupAccount?.id ?? ""} onChange={event => onSelectAccount(event.target.value)}>
            <option value="" disabled>{appText("selectABankOrBroker")}</option>
            {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
          </select>
        </label>}
        {setupAccount && !accountTracked && <p className="field-help">{appText("chooseAValuationDateWithinThisAccountS")}</p>}
        <div className="report-shortcuts">
          {accountTracked && setupAccount.holdsCash && <button type="button" className="primary" disabled={readOnly}
            onClick={() => onEntry({ kind: "cash", accountId: setupAccount.id, date })}>{appText("recordCashBalance")}</button>}
          {accountTracked && <button type="button" className={setupAccount.holdsCash ? undefined : "primary"} disabled={readOnly}
            onClick={() => onEntry({ kind: "transactions", accountId: setupAccount.id, date })}>{appText("recordInvestmentPurchase")}</button>}
          <button type="button" className={accounts.length ? undefined : "primary"} disabled={readOnly} onClick={onCreateAccount}>{appText("createAccount")}</button>
        </div>
        <p><button type="button" onClick={() => {
          setSetupOpen(false);
          requestAnimationFrame(() => setupTrigger.current?.focus());
        }}>{appText("backToStartOptions")}</button></p>
      </section> : state === "before-history" && firstRecordedDate ? <section className="overview-valuation">
        <h2>{appText("noRecordsForThisDate")}</h2>
        <p>{appText("theSelectedValuationDateIsValue1YourValuation", { value1: displayDate(report.date), value2: displayDate(firstRecordedDate) })}</p>
        <button type="button" onClick={() => applyDate(latest < firstRecordedDate ? firstRecordedDate : latest)}>
          {latest < firstRecordedDate ? appText("useFirstValuationDate") : appText("returnToLatestValuation")}
        </button>
      </section> : <section className="overview-result" aria-labelledby="overview-value">
        <div className="overview-panels">
          <div className="overview-panel overview-summary">
            <div className="overview-value-heading">
              <h2 id="overview-value">{appText("trackedFinancialAssets")}</h2>
              <p>{appText("asOf")} <time dateTime={report.date}>{displayDate(report.date)}</time></p>
            </div>
            <dl className="overview-amount">
              <dt>{incomplete ? appText("knownSubtotal") : appText("totalValue")}</dt>
              <dd>{money(incomplete ? report.knownSubtotal : report.total)}</dd>
            </dl>
            <div className="overview-status">
              {incomplete && <p className="overview-incomplete">{appText("valuationIncomplete")}</p>}
              <p>{appText("updateMissingCount", { count: valuationUpdateGroups(report).missingCount })}</p>
              {usesEarlierInputs && <p className="overview-incomplete">{appText("overviewEarlierInputs")}</p>}
            </div>
            <OverviewHistory included={included} key={report.date + "/" + revision} date={report.date} firstRecordedDate={firstRecordedDate} />
          </div>
          <OverviewAllocation report={report} />
        </div>
        <div className="overview-panel overview-breakdown">
          <section aria-labelledby="overview-cash">
            <div className="overview-record-heading">
              <h2 id="overview-cash">{appText("cash")}</h2>
              <p className="overview-component-value">{money(report.cashValue)}</p>
            </div>
            {report.cash.length > 0 && <ul id="overview-cash-accounts">
              {(showAllCash ? report.cash : report.cash.slice(0, assetPreviewLimit)).map(account => <li key={account.accountId}>
                <div className="overview-asset-row">
                  <div>
                    <strong>{account.accountName}</strong>
                    <span>{account.sourceDate ? <>{appText("snapshot")} <time dateTime={account.sourceDate}>{displayDate(account.sourceDate)}</time></> : appText("missingCashSnapshot")}</span>
                    {account.calculated && account.snapshotBalance !== undefined && <span>{appText("overviewRecordedBalance", { balance: money(account.snapshotBalance) })}</span>}
                  </div>
                  {account.value !== null && <strong className="overview-component-value">{money(account.value)}</strong>}
                </div>
                {(!account.sourceDate || account.sourceDate < date) && <button className="overview-correct-input" type="button" disabled={readOnly}
                  aria-label={appText("overviewBalanceFor", { account: account.accountName })}
                  onClick={() => onEntry({ kind: "cash", date, accountId: account.accountId })}>{appText("updateAddBalance")}</button>}
              </li>)}
            </ul>}
            <div className="overview-asset-actions">
              {report.cash.length > assetPreviewLimit && <button type="button" aria-expanded={showAllCash} aria-controls="overview-cash-accounts" aria-describedby="overview-cash"
                onClick={() => setShowAllCash(open => !open)}>
                {showAllCash ? appText("showFewer") : appText("showValue1More", { value1: report.cash.length - assetPreviewLimit })}
              </button>}
              <button type="button" onClick={() => onOpen("cash")}>{appText("openCashSnapshots")}</button>
            </div>
          </section>
          <section aria-labelledby="overview-investments">
            <div className="overview-record-heading">
              <h2 id="overview-investments">{appText("investments")}</h2>
              <p className="overview-component-value">{money(report.investmentValue)}</p>
            </div>
            {holdings.length > 0 && <ul id="overview-investment-holdings">
              {(showAllInvestments ? holdings : holdings.slice(0, assetPreviewLimit)).map(holding => <li key={holding.accountId + "/" + holding.instrumentId}>
                <div className="overview-asset-row">
                  <div>
                    <strong>{holding.instrumentName} · {holding.accountName}</strong>
                    <span>{appText(holding.quotation === "percentage" ? "overviewNominal" : "overviewUnits", {
                      quantity: formatExactDecimal(appLanguage, holding.quantity),
                    })}</span>
                    {holding.quote !== null && <span>
                      {formatExactDecimal(appLanguage, holding.quote)} {appText(holding.quotation === "percentage" ? "ofNominal" : "eurPerUnit")}
                    </span>}
                    <span>{holding.priceDate ? <>{appText("price")} <time dateTime={holding.priceDate}>{displayDate(holding.priceDate)}</time></> : appText("missingPrice")}</span>
                  </div>
                  {holding.value !== null && <strong className="overview-component-value">{money(holding.value)}</strong>}
                </div>
                {(!holding.priceDate || holding.priceDate < date) && <button className="overview-correct-input" type="button" disabled={readOnly}
                  aria-label={appText("overviewPriceFor", { instrument: holding.instrumentName, account: holding.accountName })}
                  onClick={() => onEntry({ kind: "prices", date, instrumentId: holding.instrumentId })}>{appText("mobileAddPrice")}</button>}
              </li>)}
            </ul>}
            <div className="overview-asset-actions">
              {holdings.length > assetPreviewLimit && <button type="button" aria-expanded={showAllInvestments} aria-controls="overview-investment-holdings" aria-describedby="overview-investments"
                onClick={() => setShowAllInvestments(open => !open)}>
                {showAllInvestments ? appText("showFewer") : appText("showValue1More", { value1: holdings.length - assetPreviewLimit })}
              </button>}
              <div className="overview-ledger-links">
                <button type="button" onClick={() => onOpen("transactions")}>{appText("openTransactions")}</button>
                <button type="button" onClick={() => onOpen("prices")}>{appText("openPriceHistory")}</button>
              </div>
            </div>
          </section>
        </div>
      </section>}
    {pension.error}
    {!!pension.funds.length && <section className="pension-panel">
      <PensionSummary funds={pension.funds} date={date} included={included}/>
      <div className="report-shortcuts">{pension.toggle("overview")}
        <button type="button" onClick={()=>onOpen("pensions")}>{appText("pensionFunds")}</button>
      </div>
    </section>}
    {draftEntries.length > 0 && <div className="report-shortcuts overview-actions">
      {draftEntries.map(entry => {
        const label = entry.kind === "transactions" ? "transaction" : entry.kind === "cash" ? "cash snapshot" : "price";
        const accountName = accounts.find(account => account.id === entry.accountId)?.name;
        return <button key={JSON.stringify(entry)} type="button" onClick={() => onEntry(entry)}>{appText("resumeGuidedDraft", { record: appLabel(appText, label), account: accountName ? accountName + " · " : "", date: displayDate(entry.date) })}
        </button>;
      })}
    </div>}
    <div className="report-shortcuts overview-actions">
      {welcome && canStartWithCash && <button type="button" onClick={() => onOpen("cash")}>{appText("openCashSnapshots")}</button>}
      {welcome && <button type="button" onClick={() => onOpen("transactions")}>{appText("openTransactions")}</button>}
      {state !== "setup" && sampleAction}
      <button type="button" onClick={() => onOpen("reports")}>{appText("openDetailedReports")}</button>
    </div>
  </div>;
}

function SamplePortfolio({ onExit }: { onExit: () => void }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const { date, accountName, total, cash, investment } = samplePortfolio;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return <div className="overview-page">
    <h1 ref={heading} tabIndex={-1}>{appText("samplePortfolio")}</h1>
    <p className="report-intro">{appText("thisValuationUsesFictionalRecords")}</p>
    <p><button type="button" onClick={onExit}>{appText("exitSample")}</button></p>
    <section className="overview-valuation" aria-labelledby="sample-valuation">
      <h2 id="sample-valuation">{appText("sampleValuation")}</h2>
      <p>{appText("valuationDate")} <time dateTime={date}>{displayDate(date)}</time></p>
      <p className="report-intro"><strong>{appLabel(appText, accountName)}</strong></p>
      <dl className="overview-amount">
        <dt>{appText("totalValue")}</dt>
        <dd>{money(total)}</dd>
      </dl>
      <div className="overview-breakdown">
        <section aria-labelledby="sample-cash">
          <h3 id="sample-cash">{appText("cash")}</h3>
          <p className="overview-component-value">{money(cash.balance)}</p>
          <p>{appText("snapshot")} <time dateTime={cash.date}>{displayDate(cash.date)}</time></p>
        </section>
        <section aria-labelledby="sample-investments">
          <h3 id="sample-investments">{appText("investments")}</h3>
          <p className="overview-component-value">{money(investment.value)}</p>
          <p>{appText("nameQuantityUnitsAtValue3Each", { name: appLabel(appText, investment.name), quantity: investment.quantity, value3: money(investment.quote) })}</p>
          <p>{appText("price")} <time dateTime={investment.priceDate}>{displayDate(investment.priceDate)}</time></p>
        </section>
      </div>
    </section>
  </div>;
}

function OverviewAllocation({ report }: { report: HoldingsReport }) {
  const { language, t: appText } = useAppLanguage();
  const groups = allocationGroups(report, "exposure");
  const showBar = groups.length > 0 && groups.every(group => group.percentage !== null);

  return <section className="overview-panel overview-allocation" aria-labelledby="overview-allocation">
    <h2 id="overview-allocation">{appText("allocationByExposure")}</h2>
    {showBar && <div className="overview-allocation-bar" aria-hidden="true">
      {groups.filter(group => Number(group.percentage) > 0).map(group =>
        <span key={group.id} data-exposure={group.id} style={{ flexGrow: Number(group.percentage) }} />)}
    </div>}
    {groups.length > 0 ? <>
      {!showBar && <p className="field-help">{appText("allocationPercentagesAreUnavailable")}</p>}
      <ul className="overview-allocation-list">
        {groups.map(group => <li key={group.id}>
          <span className="overview-allocation-label"><span className="overview-allocation-swatch" data-exposure={group.id} aria-hidden="true" />
            {appLabel(appText, group.label)}
          </span>
          <span className="exact-value">{group.value === null
            ? appText("knownSubtotalValue1", { value1: formatMoney(language, group.knownSubtotal) })
            : formatMoney(language, group.value)}</span>
          {group.percentage !== null && <span className="overview-allocation-share exact-value">{formatDecimal(language, group.percentage, 1)}%</span>}
        </li>)}
      </ul>
    </> : <p className="empty">{appText("noAssetsInThisSelection")}</p>}
  </section>;
}

function OverviewHistory({ date, firstRecordedDate, included }: { included: boolean; date: string; firstRecordedDate?: string | null }) {
  const { t: appText } = useAppLanguage();
  const [series, setSeries] = useState<WealthPoint[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!firstRecordedDate || firstRecordedDate > date) return;
    const controller = new AbortController();
    const recent = new Date(date + "T00:00:00Z");
    recent.setUTCDate(recent.getUTCDate() - 90);
    const cutoff = recent.toISOString().slice(0, 10);
    const from = cutoff > firstRecordedDate ? cutoff : firstRecordedDate;
    const query = new URLSearchParams({ from, to: date, includePensions: String(included) });
    request<WealthPoint[]>("/api/reports/wealth?" + query, { signal: controller.signal })
      .then(points => { if (!controller.signal.aborted) setSeries(points); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [date, firstRecordedDate, included]);

  const from = series?.[0]?.date;
  const to = series?.at(-1)?.date;
  return <section className="overview-history" aria-labelledby="overview-history">
    <div className="overview-history-heading">
      <h2 id="overview-history">{appText("assetsOverTime")}</h2>
      {from && to && <p className="exact-value">
        <time dateTime={from}>{displayDate(from)}</time>{from !== to && <> – <time dateTime={to}>{displayDate(to)}</time></>}
      </p>}
    </div>
    {error ? <p role="alert" className="error-list">{error}</p>
      : !firstRecordedDate || firstRecordedDate > date || series?.length === 0
        ? <p className="empty">{appText("noRecordedHistoryOnOrBeforeThisValuation")}</p>
      : series ? <Suspense fallback={<p role="status">{appText("loadingAssetHistory")}</p>}>
        <HistoryChart series={series} />
        <p className="overview-history-note">{appText("eurChangesIncludeDepositsAndWithdrawals")}</p>
        {series.some(point => !point.complete) && <p className="overview-history-note">{appText("gapsMarkUnknownValuesSavedObservationsCarryForward")}</p>}
      </Suspense> : <p role="status">{appText("loadingAssetHistory")}</p>}
  </section>;
}
