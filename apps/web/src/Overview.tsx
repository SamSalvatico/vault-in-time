import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Account, EntryKind, PortfolioOverview, WealthPoint } from "@financial-life/domain/contracts";
import { displayDate, parseDate } from "@financial-life/domain/input";
import { samplePortfolio } from "@financial-life/domain/sample-portfolio";
import { money, request } from "./api.ts";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { DateInput } from "./DateInput.tsx";
import { reportRange } from "./report-data.ts";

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
  onEntry, onRestoreBackup, onConnectDevice, onOpen, draftEntries,
}: {
  active: boolean;
  revision: number;
  accounts: Account[];
  samplePortfolioEnabled: boolean;
  setupAccountId: string;
  draftEntries: OverviewEntry[];
  onSelectAccount: (id: string) => void;
  onCreateAccount: () => void;
  onEntry: (entry: OverviewEntry) => void;
  onRestoreBackup: () => void;
  onConnectDevice: () => void;
  onOpen: (view: EntryKind | "reports") => void;
}) {
  const [date, setDate] = useState(today);
  const [draftDate, setDraftDate] = useState(() => displayDate(date));
  const [result, setResult] = useState<PortfolioOverview>();
  const [dateError, setDateError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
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

  useEffect(() => {
    if (!samplePortfolioEnabled) setSampleOpen(false);
  }, [samplePortfolioEnabled]);

  useEffect(() => {
    setResult(undefined);
    setLoadError("");
    if (!active) {
      setSampleOpen(false);
      setShowAllCash(false);
      setShowAllInvestments(false);
      return;
    }
    const controller = new AbortController();
    const query = new URLSearchParams({ date });
    request<PortfolioOverview>("/api/reports/overview?" + query, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult(value); })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); });
    return () => controller.abort();
  }, [active, date, revision, retry]);

  function applyDate(value: string) {
    if (value !== date) {
      setResult(undefined);
      setLoadError("");
      setShowAllCash(false);
      setShowAllInvestments(false);
      setDate(value);
    }
    setDraftDate(displayDate(value));
    setDateError("");
  }

  if (!active) return null;
  if (samplePortfolioEnabled && sampleOpen) return <SamplePortfolio onExit={() => {
    setSampleOpen(false);
    requestAnimationFrame(() => sampleTrigger.current?.focus());
  }} />;

  const { state, firstRecordedDate, canStartWithCash, report } = result ?? {};
  const latest = today();
  const incomplete = state === "incomplete";
  const holdings = report?.holdings.filter(holding => holding.quantity !== "0") ?? [];
  const sampleAction = samplePortfolioEnabled && <button ref={sampleTrigger} type="button" onClick={() => setSampleOpen(true)}>Try sample portfolio</button>;

  return <>
    <h1>Overview</h1>
    <form className="overview-date" onSubmit={event => {
      event.preventDefault();
      try { applyDate(parseDate(draftDate)); }
      catch (error) { setDateError((error as Error).message); }
    }}>
      <label className="field">
        Valuation date
        <DateInput label="Valuation date" value={draftDate} onChange={setDraftDate}
          aria-invalid={!!dateError} aria-describedby={dateError ? "overview-date-error" : undefined} />
      </label>
      <button type="submit">Update valuation</button>
    </form>
    {dateError && <p id="overview-date-error" role="alert" className="error-list">{dateError}</p>}
    {loadError ? <>
      <p role="alert" className="error-list">{loadError}</p>
      <button type="button" onClick={() => setRetry(previous => previous + 1)}>Retry valuation</button>
    </> : !report ? <p role="status" className="loading">Loading valuation…</p>
      : state === "setup" ? <section className="overview-valuation">
        {setupOpen
          ? <h2 ref={setupHeading} tabIndex={-1}>Set up your portfolio</h2>
          : <h2>No portfolio records yet</h2>}
        {setupOpen ? <>
          {accounts.length > 0 && <label className="field overview-setup-account">
            Setup account
            <select value={setupAccount?.id ?? ""} onChange={event => onSelectAccount(event.target.value)}>
              <option value="" disabled>Select a bank or broker</option>
              {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </label>}
          {setupAccount && !accountTracked && <p className="field-help">Choose a valuation date within this account’s tracking period.</p>}
          <div className="report-shortcuts">
            {accountTracked && setupAccount.holdsCash && <button type="button" className="primary" disabled={readOnly}
              onClick={() => onEntry({ kind: "cash", accountId: setupAccount.id, date })}>Record cash balance</button>}
            {accountTracked && <button type="button" className={setupAccount.holdsCash ? undefined : "primary"} disabled={readOnly}
              onClick={() => onEntry({ kind: "transactions", accountId: setupAccount.id, date })}>Record investment purchase</button>}
            <button type="button" className={accounts.length ? undefined : "primary"} disabled={readOnly} onClick={onCreateAccount}>Create account</button>
          </div>
          <p><button type="button" onClick={() => {
            setSetupOpen(false);
            requestAnimationFrame(() => setupTrigger.current?.focus());
          }}>Back to start options</button></p>
        </> : <>
          <p>Start with one bank or broker, or open a portfolio you already have.</p>
          <div className="report-shortcuts">
            <button ref={setupTrigger} type="button" className="primary" disabled={readOnly} onClick={() => {
              setSetupOpen(true);
              requestAnimationFrame(() => setupHeading.current?.focus());
            }}>Start with my data</button>
            {sampleAction}
            <button type="button" onClick={onRestoreBackup}>Restore a backup</button>
            <button type="button" onClick={onConnectDevice}>Connect another device</button>
          </div>
          <div className="report-shortcuts overview-actions">
            {canStartWithCash && <button type="button" onClick={() => onOpen("cash")}>Open Cash snapshots</button>}
            <button type="button" onClick={() => onOpen("transactions")}>Open Transactions</button>
          </div>
        </>}
      </section> : state === "before-history" && firstRecordedDate ? <section className="overview-valuation">
        <h2>No records for this date</h2>
        <p>The selected valuation date is {displayDate(report.date)}. Your valuation history starts on {displayDate(firstRecordedDate)}.</p>
        <button type="button" onClick={() => applyDate(latest < firstRecordedDate ? firstRecordedDate : latest)}>
          {latest < firstRecordedDate ? "Use first valuation date" : "Return to latest valuation"}
        </button>
      </section> : <section className="overview-valuation" aria-labelledby="overview-value">
        <h2 id="overview-value">Tracked financial assets</h2>
        <p className="report-intro">As of <time dateTime={report.date}>{displayDate(report.date)}</time></p>
        {incomplete && <p className="overview-incomplete">Valuation incomplete</p>}
        <dl className="overview-amount">
          <dt>{incomplete ? "Known subtotal" : "Total value"}</dt>
          <dd>{money(incomplete ? report.knownSubtotal : report.total)}</dd>
        </dl>
        <div className="overview-breakdown">
          <section aria-labelledby="overview-cash">
            <h3 id="overview-cash">Cash</h3>
            <p className="overview-component-value">{money(report.cashValue)}</p>
            {report.cash.length > 0 && <ul id="overview-cash-accounts">
              {(showAllCash ? report.cash : report.cash.slice(0, assetPreviewLimit)).map(account => <li key={account.accountId}>
                <strong>{account.accountName}</strong>
                <span>{account.sourceDate ? "Snapshot " + displayDate(account.sourceDate) : "Missing cash snapshot"}</span>
                {account.value === null && <button type="button" disabled={readOnly}
                  aria-label={`Add cash snapshot for ${account.accountName}`}
                  onClick={() => onEntry({ kind: "cash", accountId: account.accountId, date: report.date })}>Add cash snapshot</button>}
              </li>)}
            </ul>}
            {report.cash.length > assetPreviewLimit && <p>
              <button type="button" aria-expanded={showAllCash} aria-controls="overview-cash-accounts" aria-describedby="overview-cash"
                onClick={() => setShowAllCash(open => !open)}>
                {showAllCash ? "Show fewer" : `Show ${report.cash.length - assetPreviewLimit} more`}
              </button>
            </p>}
            <button type="button" onClick={() => onOpen("cash")}>Open Cash snapshots</button>
          </section>
          <section aria-labelledby="overview-investments">
            <h3 id="overview-investments">Investments</h3>
            <p className="overview-component-value">{money(report.investmentValue)}</p>
            {holdings.length > 0 && <ul id="overview-investment-holdings">
              {(showAllInvestments ? holdings : holdings.slice(0, assetPreviewLimit)).map(holding => <li key={holding.accountId + "/" + holding.instrumentId}>
                <strong>{holding.instrumentName} · {holding.accountName}</strong>
                <span>{holding.priceDate ? "Price " + displayDate(holding.priceDate) : "Missing price"}</span>
                {holding.value === null && <button type="button" disabled={readOnly}
                  aria-label={`Add price for ${holding.instrumentName} in ${holding.accountName}`}
                  onClick={() => onEntry({ kind: "prices", instrumentId: holding.instrumentId, date: report.date })}>Add price observation</button>}
              </li>)}
            </ul>}
            {holdings.length > assetPreviewLimit && <p>
              <button type="button" aria-expanded={showAllInvestments} aria-controls="overview-investment-holdings" aria-describedby="overview-investments"
                onClick={() => setShowAllInvestments(open => !open)}>
                {showAllInvestments ? "Show fewer" : `Show ${holdings.length - assetPreviewLimit} more`}
              </button>
            </p>}
            <button type="button" onClick={() => onOpen("prices")}>Open Price history</button>
          </section>
        </div>
      </section>}
    {draftEntries.length > 0 && <div className="report-shortcuts overview-actions">
      {draftEntries.map(entry => {
        const label = entry.kind === "transactions" ? "transaction" : entry.kind === "cash" ? "cash snapshot" : "price";
        const accountName = accounts.find(account => account.id === entry.accountId)?.name;
        return <button key={JSON.stringify(entry)} type="button" onClick={() => onEntry(entry)}>
          Resume {label} draft · {accountName && accountName + " · "}{displayDate(entry.date)}
        </button>;
      })}
    </div>}
    <div className="report-shortcuts overview-actions">
      {state !== "setup" && sampleAction}
      <button type="button" onClick={() => onOpen("reports")}>Open detailed reports</button>
    </div>
    {firstRecordedDate && report && state !== "before-history" && firstRecordedDate < report.date &&
      <OverviewHistory key={report.date + "/" + revision} date={report.date} firstRecordedDate={firstRecordedDate} />}
  </>;
}

function SamplePortfolio({ onExit }: { onExit: () => void }) {
  const { date, accountName, total, cash, investment } = samplePortfolio;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return <>
    <h1 ref={heading} tabIndex={-1}>Sample portfolio</h1>
    <p className="report-intro">This valuation uses fictional records.</p>
    <p><button type="button" onClick={onExit}>Exit sample</button></p>
    <section className="overview-valuation" aria-labelledby="sample-valuation">
      <h2 id="sample-valuation">Sample valuation</h2>
      <p>Valuation date <time dateTime={date}>{displayDate(date)}</time></p>
      <p className="report-intro"><strong>{accountName}</strong></p>
      <dl className="overview-amount">
        <dt>Total value</dt>
        <dd>{money(total)}</dd>
      </dl>
      <div className="overview-breakdown">
        <section aria-labelledby="sample-cash">
          <h3 id="sample-cash">Cash</h3>
          <p className="overview-component-value">{money(cash.balance)}</p>
          <p>Snapshot <time dateTime={cash.date}>{displayDate(cash.date)}</time></p>
        </section>
        <section aria-labelledby="sample-investments">
          <h3 id="sample-investments">Investments</h3>
          <p className="overview-component-value">{money(investment.value)}</p>
          <p>{investment.name} · {investment.quantity} units at {money(investment.quote)} each</p>
          <p>Price <time dateTime={investment.priceDate}>{displayDate(investment.priceDate)}</time></p>
        </section>
      </div>
    </section>
  </>;
}

function OverviewHistory({ date, firstRecordedDate }: { date: string; firstRecordedDate: string }) {
  const [series, setSeries] = useState<WealthPoint[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const recent = new Date(date + "T00:00:00Z");
    recent.setUTCDate(recent.getUTCDate() - 90);
    const cutoff = recent.toISOString().slice(0, 10);
    const from = cutoff > firstRecordedDate ? cutoff : firstRecordedDate;
    const query = new URLSearchParams({ from, to: date });
    request<WealthPoint[]>("/api/reports/wealth?" + query, { signal: controller.signal })
      .then(points => { if (!controller.signal.aborted) setSeries(points); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [date, firstRecordedDate]);

  return <section aria-labelledby="overview-history">
    <h2 id="overview-history">Assets over time</h2>
    {error ? <p role="alert" className="error-list">{error}</p>
      : series ? <Suspense fallback={<p role="status">Loading asset history…</p>}>
        <HistoryChart series={series} />
      </Suspense> : <p role="status">Loading asset history…</p>}
  </section>;
}
