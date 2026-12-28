import { syncIssue, type SyncStatus } from "@financial-life/sync/presentation";
import { useAppLanguage } from "./AppLanguage.tsx";
import { Review } from './Review.tsx';
import { Calendar } from "./Calendar.tsx";
import { Income } from "./Income.tsx";
import { useEffect, useState, useRef, lazy, Suspense } from "react";
import type { Account, Instrument, EntryKind, HoldingsReport } from "@financial-life/domain/contracts";
import { displayDate } from "@financial-life/domain/input";
import { pauseDatasetWrites, request, setDatasetGeneration, write } from "./api.ts";
import { Entry, type EntryState } from "./Entry.tsx";
import { Accounts, Instruments } from "./Metadata.tsx";
import { Planning } from "./Planning.tsx";
import { Overview, type OverviewEntry } from "./Overview.tsx";
import { Pensions } from "./Pensions.tsx";
import { UpdateValues } from "./UpdateValues.tsx";
const Reports = lazy(() =>
  import("./Reports.tsx").then((module) => ({ default: module.Reports })),
);
import { Paste } from "./Paste.tsx";
import { Import } from "./Import.tsx";
import type { BrokerImportReceipt } from "./BrokerImport.tsx";
import { reportRange } from "./report-data.ts";
import { OpeningPositions } from "./OpeningPositions.tsx";
import { Eodhd } from "./Eodhd.tsx";
import { TableStateProvider } from "./TableControls.tsx";
import "./styles.css";
import { flushSync } from 'react-dom';
import { Sync } from "./Sync.tsx";
import { FinancialAccess } from "./financial-access.tsx";
import { Confirmation, SyncIndicator } from "./SyncFeedback.tsx";
import { scheduleAutomaticSync } from "@financial-life/sync/automatic";
import { Settings,retainedRestoreOperation } from './Settings.tsx';
import { InstrumentGuide } from "./InstrumentGuide.tsx";
import { SharedTaxRules } from "./SharedTaxRules.tsx";
import { appUnlock } from './app-unlock.ts';
type ReferenceView = "instrument-guide" | "shared-tax-rules";
type ReferenceOrigin = "instruments" | "settings";
type View = "pensions" | EntryKind | ReferenceView | 'overview' | 'review' | 'calendar' | 'income' | 'reports' | 'accounts' | 'instruments' | 'import' | 'eodhd' | 'openingPositions' | 'planning' | 'settings' | 'sync';
const navigation = [
  { view: "overview", label: "overview", icon: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM4 9h16M10 9v11" },
  { view: "reports", label: "reports", icon: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM8 16v-3m4 3v-6m4 6V7" },
  { view: "transactions", label: "records", icon: "M6 3l2 2 2-2 2 2 2-2 2 2 2-2v18l-2-2-2 2-2-2-2 2-2-2-2 2ZM9 9h6m-6 4h6m-6 4h4" },
  { view: "settings", label: "settings", icon: "M4 6h10m4 0h2m-6-2v4M4 12h3m4 0h9M7 10v4m-3 4h10m4 0h2m-6-2v4" },
] as const;
const recordSections = [
  ["transactions", "transactions"], ["cash", "cashSnapshots"], ["prices", "prices"],
  ["openingPositions", "openingPositions"], ["income", "investmentIncome"], ["accounts", "accounts"], ["instruments", "instruments"], ["pensions", "pensionFunds"],
] as const;
const reportSections = [["reports", "reportAnalysis"], ["calendar", "bondCalendar"], ["planning", "planning"], ["review", "monthlyReview"]] as const;
const settingsSections = [["settings", "settingsHome"], ["sync", "sync"]] as const;

function ShellIcon({ path }: { path: string }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

function LockVaultButton({ label, disabled }: { label: string; disabled?: boolean }) {
  return <button type="button" className="vault-lock" aria-label={label} title={label} disabled={disabled}
    onClick={() => void appUnlock.lockAll()}>
    <ShellIcon path="M8 10V7a4 4 0 0 1 8 0v3M7 10h10a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm5 5v2" />
  </button>;
}

function mainDestination(view: View) {
  if (view === "overview") return "overview";
  if (reportSections.some(([screen]) => screen === view)) return "reports";
  if (view === "eodhd" || recordSections.some(([screen]) => screen === view)) return "transactions";
  return "settings";
}
const samplePortfolioPreference = "/api/preferences/sample-portfolio";

function initialDestination(): View {
  if (retainedRestoreOperation()) return 'settings';
  const view = new URLSearchParams(location.search).get('view');
  return view === 'planning' || view === 'review' || view === 'reports' ? view : 'overview';
}

export function App(){
 const { t: appText } = useAppLanguage();
 const [activeView,setActiveView]=useState<View>(initialDestination);
 const [epoch,setEpoch]=useState<string|null>(null),[bootError,setBootError]=useState('');
 const [confirmation,setConfirmation] = useState<{ key: "syncComplete" | "syncDataLoaded" }>();
 const [replacedNotice,setReplacedNotice] = useState(false);
 const draftTouched = useRef(false);
 const deferredSync = useRef<string | null>(null);
 const [reloadGeneration, setReloadGeneration] = useState<string | null>(null);
 async function refresh() {
  try {
   const status = await request<{generation: string}>('/api/backups/status');
   setDatasetGeneration(status.generation);
   if (!deferredSync.current) setEpoch(status.generation);
   setBootError('');
  } catch (error) {
   setBootError((error as Error).message);
  }
 }
 function reloadSyncedData() {
  if (!deferredSync.current) return;
  setEpoch(deferredSync.current);
  draftTouched.current = false;
  deferredSync.current = null;
  pauseDatasetWrites(false);
  setReloadGeneration(null);
  setConfirmation({ key: "syncDataLoaded" });
 }
 useEffect(()=>{
  const resume=new AbortController();
  function applyGeneration(value: string, automatic: boolean) {
   setDatasetGeneration(value);
   const keepDraft = automatic && draftTouched.current;
   deferredSync.current = keepDraft ? value : null;
   pauseDatasetWrites(keepDraft);
   flushSync(() => {
    setReloadGeneration(deferredSync.current);
    if (!keepDraft) {
     draftTouched.current = false;
     setEpoch(value);
    }
    setReplacedNotice(!automatic);
    setConfirmation(automatic && !keepDraft ? { key: "syncDataLoaded" } : undefined);
   });
  }
  const replaced = (event: Event) => applyGeneration((event as CustomEvent<string>).detail, false);
  const synced = (event: Event) => applyGeneration((event as CustomEvent<string>).detail, true);
  const storage = (event: StorageEvent) => {
   if (!event.newValue) return;
   if (event.key === 'financial-life-dataset-generation') applyGeneration(event.newValue, false);
   if (event.key === 'financial-life-automatic-sync-generation') applyGeneration(event.newValue, true);
  };
  window.addEventListener('dataset-replaced',replaced);window.addEventListener('dataset-auto-synced',synced);window.addEventListener('storage',storage);
  const check=()=>{if(appUnlock.requestEpoch()!==null)void request('/api/backups/status').catch(()=>{});};
  window.addEventListener('focus',check);const timer=window.setInterval(check,5000);void refresh();
  window.addEventListener('app-access-resumed',()=>void refresh(),{signal:resume.signal});
  return()=>{resume.abort();window.removeEventListener('dataset-replaced',replaced);window.removeEventListener('dataset-auto-synced',synced);window.removeEventListener('storage',storage);window.removeEventListener('focus',check);clearInterval(timer);};
 },[]);
 if(!epoch)return <main><h1><img className="brand-logo" src="/brand/vault-in-time-horizontal-graphite.svg" width="176" height="25" alt="Vault In Time"/></h1>{bootError?<><p role="alert">{bootError}</p><button onClick={()=>void refresh()}>{appText("retryLoadingData")}</button></>:<p role="status">{appText("loadingSavedData")}</p>}</main>;
 return <>
  {confirmation && <Confirmation message={confirmation} dismiss={() => setConfirmation(undefined)} />}
  <Workspace
   key={epoch}
   initialView={activeView}
   onViewChange={setActiveView}
   onDraftChange={() => { draftTouched.current = true; }}
   reload={reloadGeneration ? reloadSyncedData : undefined}
   dismissReplacement={replacedNotice ? () => setReplacedNotice(false) : undefined}
   onConfirmation={key => setConfirmation(key ? { key } : undefined)}
  />
 </>;
}
function Workspace({initialView, onViewChange, onDraftChange, reload, dismissReplacement, onConfirmation}: {
  initialView: View;
  onViewChange: (v: View) => void;
  onDraftChange: () => void;
  reload?: () => void;
  dismissReplacement?: () => void;
  onConfirmation: (key?: "syncComplete" | "syncDataLoaded") => void;
}) {
  const syncPaused = !!reload;
  const { t: appText } = useAppLanguage();
  const [view, setView] = useState<View>(
      initialView,
    ),
    [revision, setRevision] = useState(0),
    [accounts, setAccounts] = useState<Account[]>([]),
    [instruments, setInstruments] = useState<Instrument[]>([]),
    [metadataLoaded, setMetadataLoaded] = useState(false),
    [error, setError] = useState("");
  const [samplePortfolioEnabled, setSamplePortfolioEnabled] = useState<boolean>();
  const [samplePortfolioLoadError, setSamplePortfolioLoadError] = useState("");
  const [samplePortfolioRetry, setSamplePortfolioRetry] = useState(0);
  const samplePortfolioRead = useRef<AbortController | null>(null);

  useEffect(() => {
    function load() {
      samplePortfolioRead.current?.abort();
      const controller = new AbortController();
      samplePortfolioRead.current = controller;
      request<{ enabled: boolean }>(samplePortfolioPreference, { signal: controller.signal })
        .then(({ enabled }) => {
          if (controller.signal.aborted) return;
          setSamplePortfolioEnabled(enabled);
          setSamplePortfolioLoadError("");
        })
        .catch(() => {
          if (!controller.signal.aborted) setSamplePortfolioLoadError("Could not load the sample portfolio preference.");
        });
    }
    load();
    window.addEventListener("app-access-resumed", load);
    return () => {
      window.removeEventListener("app-access-resumed", load);
      samplePortfolioRead.current?.abort();
    };
  }, [samplePortfolioRetry]);

  async function changeSamplePortfolio(enabled: boolean) {
    const saved = await write<{ enabled: boolean }>(samplePortfolioPreference, { enabled }, "PUT");
    samplePortfolioRead.current?.abort();
    setSamplePortfolioEnabled(saved.enabled);
    setSamplePortfolioLoadError("");
  }
  useEffect(() => {
    let live = true;
    Promise.all([
      request<Account[]>("/api/accounts"),
      request<Instrument[]>("/api/instruments"),
    ])
      .then(([a, i]) => {
        if (live) {
          setAccounts(a);
          setInstruments(i);
          setMetadataLoaded(true);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [revision]);
  useEffect(()=>onViewChange(view),[view]);
  const [exchanging, setExchanging] = useState(false);
  const [syncStatus,setSyncStatus]=useState<SyncStatus|null>(null);
  useEffect(()=>{const resumed=()=>setRevision(n=>n+1);window.addEventListener('app-access-resumed',resumed);return()=>window.removeEventListener('app-access-resumed',resumed);},[]);
  const [pastes, setPastes] = useState<
    Partial<Record<EntryKind, Record<string, string>>>
  >({});
  const [pending, setPending] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const focusDestination = useRef(false);
  const drafts = useRef<Partial<Record<EntryKind, EntryState>>>({});
  const guidedDrafts = useRef<Record<string, { entry: OverviewEntry; state: EntryState }>>({});
  const [valueVisit, setValueVisit] = useState<HoldingsReport>();
  const [guidedEntry, setGuidedEntry] = useState<OverviewEntry>();
  const [guidedMetadata, setGuidedMetadata] = useState<"accounts" | "instruments" | "broker-import">();
  const [setupAccountId, setSetupAccountId] = useState("");
  const [brokerMode, setBrokerMode] = useState(false);
  const [importAccountId, setImportAccountId] = useState("");
  const [importReceipt, setImportReceipt] = useState<BrokerImportReceipt>();
  const [valuationDate, setValuationDate] = useState(() => reportRange("month", new Date()).to);
  const draftKey = guidedEntry && JSON.stringify([guidedEntry.kind, guidedEntry.date, guidedEntry.accountId, guidedEntry.instrumentId]);
  const [referenceOrigin, setReferenceOrigin] = useState<ReferenceOrigin>("settings");
  const referenceOpen = view === "instrument-guide" || view === "shared-tax-rules";
  const [quoteMode, setQuoteMode] = useState<"fetch" | "cached">("fetch");
  const currentScreen = referenceOpen ? referenceOrigin : view;
  const currentDestination = mainDestination(currentScreen);
  const currentSection = currentScreen === "eodhd" ? "prices" : currentScreen === "import" ? "settings" : currentScreen;
  const sectionNav = currentDestination === "transactions" ? ["recordSections", recordSections] as const
    : currentDestination === "reports" ? ["reportSections", reportSections] as const
    : currentDestination === "settings" ? ["settingsSections", settingsSections] as const : null;
  const changed = () => setRevision((n) => n + 1);
  const pendingWrite = useRef(pending);
  pendingWrite.current = pending;
  const exchangeInProgress = useRef(false);
  exchangeInProgress.current = exchanging;
  const pendingReportNavigation = useRef(false);
  const openedAt = useRef(Date.now());
  useEffect(() => {
    const active = () => !syncPaused && document.visibilityState === "visible" && appUnlock.requestEpoch() !== null;
    const recordOpening = () => { openedAt.current = Date.now(); };
    window.addEventListener("app-access-resumed", recordOpening);
    window.addEventListener("focus", recordOpening);
    let mounted = true;
    async function readStatus() {
      const status = await request<SyncStatus>("/api/sync/status");
      if (mounted) setSyncStatus(status);
      return status;
    }
    if (active()) void readStatus().catch(() => {});
    const stop = scheduleAutomaticSync({
      active,
      openedAt: () => openedAt.current,
      ready: async () => {
        const status = await readStatus();
        if (pendingWrite.current || exchangeInProgress.current || (!status.canAutoSync && !status.canAutoSyncOnOpen)) return null;
        // Defer an incoming refresh while a visible form is being edited.
        const editor = main.current?.querySelectorAll("[role='dialog'], input:focus:not([type='checkbox']), textarea:focus, select:focus");
        return Array.from(editor ?? []).some((element) => element.getClientRects().length > 0) ? null : status;
      },
      exchange: async (onOpen) => {
        if (pendingWrite.current || exchangeInProgress.current) return;
        setExchanging(true);
        onConfirmation();
        try {
          const status = await write<SyncStatus>("/api/sync/automatic-exchange", { onOpen });
          if (mounted) setSyncStatus(status);
        } catch (error) {
          if (mounted && active()) await readStatus().catch(() => {});
          throw error;
        } finally {
          setExchanging(false);
        }
      },
    });
    return () => {
      mounted = false;
      stop();
      window.removeEventListener("app-access-resumed", recordOpening);
      window.removeEventListener("focus", recordOpening);
    };
  }, [syncPaused]);
  useEffect(() => {
    function openReportFromHistory() {
      const reports = new URLSearchParams(location.search).get("view") === "reports";
      pendingReportNavigation.current = reports && pendingWrite.current;
      if (reports && !pendingWrite.current) { setValueVisit(undefined); setView("reports"); }
    }
    window.addEventListener("popstate", openReportFromHistory);
    return () => window.removeEventListener("popstate", openReportFromHistory);
  }, []);
  useEffect(() => {
    if (pending || !pendingReportNavigation.current) return;
    pendingReportNavigation.current = false;
    focusDestination.current = true;
    setValueVisit(undefined);
    setView("reports");
  }, [pending]);
  function openTaxResidence() {
    setView("settings");
    requestAnimationFrame(() => document.getElementById("tax-residence")?.focus());
  }
  function openReference(page: ReferenceView, origin: ReferenceOrigin) {
    setReferenceOrigin(origin);
    setView(page);
  }
  function closeReference() {
    setView(referenceOrigin);
    const origin = referenceOrigin === "instruments" ? "instrument" : "settings";
    const link = view === "shared-tax-rules" ? "shared-tax-rules" : "guide";
    const id = `${origin}-${link}-link`;
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }
  function navigateTo(destination: View) {
    focusDestination.current = navigationOpen || view !== destination;
    setView(destination);
    setNavigationOpen(false);
  }
  function openWorkspaceView(destination: View) {
    setValueVisit(undefined);
    const query = new URLSearchParams(location.search);
    if (view === "reports" && query.get("view") === "reports" && (destination !== "reports" || query.has("instrument"))) {
      window.history.replaceState(null, "", destination === "reports" ? "?view=reports" : location.pathname);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    setGuidedEntry(undefined);
    setGuidedMetadata(undefined);
    navigateTo(destination);
  }
  function openQuotes(mode: "fetch" | "cached") {
    setQuoteMode(mode);
    openWorkspaceView("eodhd");
  }
  function openBrokerImport() {
    setBrokerMode(true);
    openWorkspaceView("import");
  }
  function returnToBrokerImport(account?: Account) {
    if (account) {
      setAccounts(previous => [...previous, account]);
      setImportAccountId(account.id);
    }
    openBrokerImport();
    requestAnimationFrame(() => document.getElementById(account ? "broker-account" : "broker-add-account")?.focus());
  }
  function openGuidedEntry(entry: OverviewEntry) {
    setGuidedEntry(entry);
    navigateTo(entry.kind);
  }
  function openGuidedMetadata(kind: "accounts" | "instruments") {
    setGuidedMetadata(kind);
    navigateTo(kind);
  }
  function returnToOverview() {
    setGuidedEntry(undefined);
    setGuidedMetadata(undefined);
    navigateTo("overview");
  }
  function returnToTransaction(instrument?: Instrument) {
    if (instrument && draftKey) {
      const current = guidedDrafts.current[draftKey];
      if (current) current.state = {
        ...current.state,
        draft: { ...current.state.draft, instrumentId: instrument.id },
        errors: current.state.errors.filter(error => error.field !== "instrumentId"),
        hasChanges: true,
      };
      setInstruments(previous => [...previous, instrument]);
    }
    setGuidedMetadata(undefined);
    navigateTo("transactions");
  }
  useEffect(() => {
    const container = main.current;
    if (!focusDestination.current || navigationOpen || !container) return;
    focusDestination.current = false;
    function focusHeading() {
      const heading = Array.from(container!.querySelectorAll('h1')).find(node => !node.closest('[hidden]'));
      if (!heading) return false;
      heading.tabIndex = -1;
      heading.focus();
      return true;
    }
    if (focusHeading()) return;
    const observer = new MutationObserver(() => {
      if (focusHeading()) observer.disconnect();
    });
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [navigationOpen, view]);
  const syncing = exchanging || syncStatus?.phase === "syncing";
  const issue = syncIssue(syncStatus);
  const indicator = view !== "sync" && (syncing || issue) && (
    <SyncIndicator syncing={syncing} onOpen={() => openWorkspaceView("sync")} />
  );
  const sectionNavigation = sectionNav && <nav className="workspace-sections" aria-label={appText(sectionNav[0])}>
    {sectionNav[1].map(([key, label]) => <button type="button" key={key} aria-current={currentSection === key ? "page" : undefined}
      onClick={() => openWorkspaceView(key)}>{appText(label)}</button>)}
  </nav>;
  return (
    <FinancialAccess.Provider value={syncStatus?.blocked??false}><TableStateProvider>
      <a className="skip-link" href="#main">{appText("skipToContent")}</a>
      <header className="app-header">
        <div className="compact-brand" role="img" aria-label="Vault In Time">
          <img className="brand-logo" src="/brand/vault-in-time-symbol-small.svg" width="32" height="32" alt=""/>
          <span aria-hidden="true">{appText("vit")}</span>
        </div>
        <span className="local-label">{appText("localRecordsEur")}</span>
        {indicator}
        <LockVaultButton label={appText("lockVault")} disabled={pending} />
        <button className="navigation-toggle" aria-expanded={navigationOpen} aria-controls="main-navigation" onClick={() => setNavigationOpen(!navigationOpen)}>{appText("menu")}</button>
      </header>
      <fieldset disabled={pending} className="app-interactions" onChangeCapture={event => {
        if ((view !== "overview" || valueVisit) && event.target instanceof Element && !event.target.closest("[data-app-language-control]")) onDraftChange();
      }}>
        <div className="app-layout">
          <aside className="app-sidebar">
            <nav id="main-navigation" aria-label={appText("mainNavigation")} className={navigationOpen ? "navigation-open" : ""}>
              <img className="nav-brand brand-logo" src="/brand/vault-in-time-horizontal-on-dark.svg" width="176" height="25" alt="Vault In Time"/>
              {navigation.map(({ view: destination, label, icon }) => <button type="button" key={destination}
                aria-current={currentDestination === destination ? "page" : undefined}
                onClick={() => destination === "transactions" && currentDestination === destination ? navigateTo(view) : openWorkspaceView(destination)}>
                <ShellIcon path={icon} />
                <span>{appText(label)}</span>
              </button>)}
            </nav>
            <div className="sidebar-footer">{indicator}<LockVaultButton label={appText("lockVault")} /></div>
          </aside>
          <main id="main" ref={main}>
            {sectionNavigation}
            {reload && <div role="alert" className="notice workspace-warning">
              {appText("syncDataPendingReload")}
              <button onClick={reload}>{appText("reloadSyncedData")}</button>
            </div>}
            {dismissReplacement && <div role="status" className="notice workspace-warning">
              <span>{appText("datasetReplacedNotice")}</span>
              <button onClick={dismissReplacement}>{appText("dismissNotification")}</button>
            </div>}
            {issue && (view !== "sync" || syncStatus?.blocked) && <div className="notice workspace-warning" role="status">
              {appText(issue)}
              {view !== "sync" && <button onClick={() => openWorkspaceView("sync")}>{appText("openSync")}</button>}
            </div>}
            {error && (
              <p role="alert" className="error-list">
                {error}
              </p>
            )}
            {(["transactions", "prices", "cash"] as const)
              .filter((kind) => pastes[kind])
              .map((kind) => (
                <div key={kind} hidden={view !== kind || !!guidedEntry}>
                  <Paste
                    kind={kind}
                    context={pastes[kind]!}
                    accounts={accounts}
                    instruments={instruments}
                    onSaved={changed}
                    onPendingChange={setPending}
                    onClose={() =>
                      setPastes((previous) => {
                        const next = { ...previous };
                        delete next[kind];
                        return next;
                      })
                    }
                  />
                </div>
              ))}
            {valueVisit && <div hidden={view !== "overview"}>
              <UpdateValues initial={valueVisit} instruments={instruments} revision={revision}
                onExit={() => setValueVisit(undefined)}
                onTransaction={() => openGuidedEntry({ kind: "transactions", date: valueVisit.date })}
                onChanged={changed} onPendingChange={setPending} />
            </div>}
            <Overview active={view === "overview" && !valueVisit} onUpdateValues={setValueVisit} revision={revision} accounts={accounts} setupAccountId={setupAccountId}
              date={valuationDate} onDateChange={setValuationDate} importReceipt={importReceipt} onImport={openBrokerImport}
              onDismissImport={() => setImportReceipt(undefined)}
              samplePortfolioEnabled={samplePortfolioEnabled === true}
              onSelectAccount={setSetupAccountId} onCreateAccount={() => openGuidedMetadata("accounts")}
              onEntry={openGuidedEntry} onOpen={navigateTo}
              draftEntries={Object.values(guidedDrafts.current)
                .filter(draft => draft.state.hasChanges || draft.state.saveAttempt).map(draft => draft.entry)}
              onRestoreBackup={() => {
                navigateTo("settings");
                requestAnimationFrame(() => document.getElementById("backup-heading")?.focus());
              }}
              onConnectDevice={() => navigateTo("sync")} />
            {view === "instruments" && guidedMetadata === "instruments"
              ? <button type="button" onClick={() => returnToTransaction()}>{appText("backToTransaction")}</button>
              : ((view === "accounts" && guidedMetadata === "accounts") || guidedEntry?.kind === view) &&
                <button type="button" onClick={returnToOverview}>{appText(valueVisit ? "updateBackToList" : "backToOverview")}</button>}
            <div hidden={view !== "accounts"}>
              <Accounts
                revision={revision}
                active={view === "accounts"}
                loaded={metadataLoaded}
                loadFailed={Boolean(error)}
                onPendingChange={setPending}
                accounts={accounts}
                brokerOnly={guidedMetadata === "broker-import"}
                onCancelCreate={guidedMetadata === "broker-import" ? () => returnToBrokerImport() : returnToOverview}
                onCreated={guidedMetadata === "broker-import" ? returnToBrokerImport : guidedMetadata === "accounts" ? account => {
                  setAccounts(previous => [...previous, account]);
                  setSetupAccountId(account.id);
                  returnToOverview();
                } : undefined}
                onSaved={changed}
              />
            </div>
            <div hidden={view !== "instruments"}>
              <Instruments
                revision={revision}
                active={view === "instruments"}
                loaded={metadataLoaded}
                loadFailed={Boolean(error)}
                onPendingChange={setPending}
                accounts={accounts}
                instruments={instruments}
                onCancelCreate={() => returnToTransaction()}
                onCreated={guidedMetadata === "instruments" ? returnToTransaction : undefined}
                onSaved={changed}
                onOpenGuide={() => openReference("instrument-guide", "instruments")}
                onOpenTaxRules={() => openReference("shared-tax-rules", "instruments")}
              />
            </div>
            <div hidden={view !== "import"}>
              <Import active={view === "import"} broker={brokerMode} onModeChange={setBrokerMode}
                accounts={accounts} instruments={instruments} onSaved={changed} onPendingChange={setPending} onOpen={openWorkspaceView}
                onNewImport={() => setImportReceipt(undefined)}
                newBrokerAccountId={importAccountId} onCreateBroker={() => {
                  setGuidedMetadata("broker-import");
                  navigateTo("accounts");
                }}
                onCheckValue={receipt => {
                  setImportReceipt(receipt);
                  setValuationDate(receipt.date);
                  openWorkspaceView("overview");
                }} />
            </div>
            <div hidden={view !== "openingPositions"}>
              <OpeningPositions active={view === "openingPositions"} revision={revision} accounts={accounts} instruments={instruments}
                onSaved={changed} onPendingChange={setPending} onImport={() => openWorkspaceView("import")} />
            </div>
            <div hidden={view !== "eodhd"}><Eodhd active={view === "eodhd"} mode={quoteMode} instruments={instruments} onSaved={changed}
              onBack={() => openWorkspaceView("prices")} onPendingChange={setPending} onPricingSettings={() => {
              setView("settings");
              requestAnimationFrame(() => document.getElementById("automatic-pricing-settings")?.focus());
            }} onConfigure={() => {
              setView("instruments");
              requestAnimationFrame(() => document.getElementById("instrument-settings")?.focus());
            }} /></div>
            <div hidden={view !== "calendar"}><Calendar active={view === "calendar"} accounts={accounts} instruments={instruments} revision={revision} onSaved={changed} onPendingChange={setPending}/></div>
            <div hidden={view !== "review"}><Review active={view === "review"} instruments={instruments} revision={revision} onSaved={changed} onPendingChange={setPending} onCorrect={navigateTo}/></div>
            <div hidden={view !== "sync"}><Sync syncing={syncing} onExchanging={setExchanging} onConfirmation={onConfirmation} onStatus={setSyncStatus} currentStatus={syncStatus} onPendingChange={setPending} active={view === "sync" && !syncPaused}/></div>
            {view === "sync" || view === "overview" ? null : view === "settings" ? <Settings onPendingChange={setPending} onSaved={changed} onOpenGuide={() => openReference("instrument-guide", "settings")} onOpenTaxRules={() => openReference("shared-tax-rules", "settings")}
              onImport={() => openWorkspaceView("import")}
              samplePortfolioEnabled={samplePortfolioEnabled} samplePortfolioLoadError={samplePortfolioLoadError}
              onSamplePortfolioChange={changeSamplePortfolio} onRetrySamplePortfolio={() => {
                setSamplePortfolioLoadError("");
                setSamplePortfolioRetry(attempt => attempt + 1);
              }} />
              : view === "instrument-guide" ? <InstrumentGuide fromForm={referenceOrigin === "instruments"} onBack={closeReference} />
              : view === "shared-tax-rules" ? <SharedTaxRules fromForm={referenceOrigin === "instruments"} onBack={closeReference} />
              : view === "pensions" ? <Pensions revision={revision} onChanged={changed} onPendingChange={setPending}/>
              : view === "review" || view === "calendar" ? null : view === "income" ? <Income accounts={accounts} instruments={instruments} revision={revision} onSaved={changed} onPendingChange={setPending}/> : view === "accounts" || view === "instruments" || view === "openingPositions" || view === "import" || view === "eodhd" ? null : view === "reports" ? (
              <Suspense fallback={<p role="status" className="loading">{appText("loadingReports")}</p>}>
                <Reports accounts={accounts} revision={revision} />
              </Suspense>
            ) : view === "planning" ? (
              <Planning accounts={accounts} revision={revision} loaded={metadataLoaded} onPendingChange={setPending} />
            ) : (
              <Entry
                key={draftKey ?? view}
                kind={view}
                onOpenQuotes={view === "prices" && !guidedEntry ? openQuotes : undefined}
                prefill={guidedEntry ? {
                  date: displayDate(guidedEntry.date),
                  accountId: guidedEntry.accountId ?? "",
                  instrumentId: guidedEntry.instrumentId ?? "",
                } : undefined}
                onFinish={draftKey ? () => {
                  delete guidedDrafts.current[draftKey];
                  returnToOverview();
                } : undefined}
                onCreateInstrument={guidedEntry?.kind === "transactions" ? () => openGuidedMetadata("instruments") : undefined}
                locked={pending}
                metadataLoaded={metadataLoaded}
                onOpenSetup={navigateTo}
                onOpenTaxResidence={openTaxResidence}
                onPendingChange={setPending}
                onPaste={guidedEntry ? undefined : (context) =>
                  setPastes((previous) =>
                    previous[view]
                      ? previous
                      : { ...previous, [view]: context },
                  )
                }
                initialState={draftKey ? guidedDrafts.current[draftKey]?.state : drafts.current[view]}
                onStateChange={(state) => {
                  if (draftKey && guidedEntry) guidedDrafts.current[draftKey] = { entry: guidedEntry, state };
                  else drafts.current[view] = state;
                }}
                accounts={accounts}
                instruments={instruments}
                revision={revision}
                onSaved={changed}
              />
            )}
          </main>
          <footer>{appText("allAmountsInEurRecordedValuesMayBe")}</footer>
        </div>
      </fieldset>
    </TableStateProvider></FinancialAccess.Provider>
  );
}
