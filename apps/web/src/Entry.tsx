import { appLabel, errorText } from "@financial-life/i18n";
import { formatDecimal, formatExactDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { DateInput } from "./DateInput.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  Account,
  Instrument,
  EntryKind,
  Transaction,
  Price,
  CashSnapshot,
  CashPreview,
  RowError,
} from "@financial-life/domain/contracts";
import { displayDate, draftToRow } from "@financial-life/domain/input";
import { Picker } from "./Picker.tsx";
import { request, write, RequestError } from "./api.ts";
import { useRecordEditor } from "./useRecordEditor.ts";
import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";
import { entryTable, effectiveSettlement } from "./entry-table.ts";
import { queryRows } from "./table-query.ts";
import { appUnlock } from './app-unlock.ts';
import { SaleTaxEstimate } from "./SaleTaxEstimate.tsx";
import { DataTable } from "./DataTable.tsx";
import { RecordSection } from "./RecordSection.tsx";
type Saved = Transaction | Price | CashSnapshot;
type PausedTransactionEdit = {
  row: Transaction;
  draft: Record<string, string>;
  errors: RowError[];
  optionalOpen: boolean;
};
export type EntryState = {
  draft: Record<string, string>;
  editing: Saved | null;
  errors: RowError[];
  priorDraft: Record<string, string>;
  editorOpen?: boolean;
  hasChanges?: boolean;
  saveAttempt?: { signature: string; id: string };
  optionalOpen?: boolean;
  pausedTransactionEdit?: PausedTransactionEdit | null;
};
const today = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
};
const blank = (context: Record<string, string> = {}) => ({
  date: today(),
  accountId: "",
  instrumentId: "",
  action: "buy",
  quantity: "",
  quote: "",
  fee: "0",
  actualTotal: "",
  grossDisposalProceeds: "",
  transactionRef: "",
  note: "",
  balance: "",
  cashAdjustment: "false",
  ...context,
});
export function Entry({
  kind,
  sectionNavigation,
  accounts,
  instruments,
  revision,
  onSaved,
  onPaste,
  onOpenQuotes,
  initialState,
  prefill,
  onFinish,
  onCreateInstrument,
  onStateChange,
  onPendingChange,
  onOpenTaxResidence,
  metadataLoaded,
  onOpenSetup,
  locked = false,
}: {
  kind: EntryKind;
  sectionNavigation?: ReactNode;
  accounts: Account[];
  instruments: Instrument[];
  revision: number;
  onSaved: () => void;
  onPendingChange?: (pending: boolean) => void;
  onOpenTaxResidence: () => void;
  metadataLoaded: boolean;
  onOpenSetup: (destination: "accounts" | "instruments") => void;
  locked?: boolean;
  initialState?: EntryState;
  prefill?: Record<string, string>;
  onFinish?: () => void;
  onCreateInstrument?: () => void;
  onStateChange?: (state: EntryState) => void;
  onPaste?: (context: Record<string, string>) => void;
  onOpenQuotes?: (mode: "fetch" | "cached") => void;
}) {
 const { language: appLanguage, t: appText } = useAppLanguage();
 const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
 const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
 const formatExactNumber = (value: string) => formatExactDecimal(appLanguage, value, 2);
 const readOnly=useFinancialReadOnly();
  const [draft, setDraft] = useState<Record<string, string>>(
      () => initialState?.draft ?? blank(prefill),
    ),
    [records, setRecords] = useState<Saved[]>([]),
    [editing, setEditing] = useState<Saved | null>(
      initialState?.editing ?? null,
    ),
    [errors, setErrors] = useState<RowError[]>(initialState?.errors ?? []),
    [status, setStatus] = useState(""),
    [savedSale, setSavedSale] = useState<Transaction | null>(null),
    [busy, setBusy] = useState(false),
    [reset, setReset] = useState(0),
    [accountReset, setAccountReset] = useState(0);
  const saveAttempt = useRef(initialState?.saveAttempt);
  const saleEstimatePanel = useRef<HTMLDivElement>(null);
  const [cashPreview, setCashPreview] = useState<CashPreview | null>(null);
  const [previewState, setPreviewState] = useState("");
  const adjustsCash = draft.cashAdjustment === "true";
  const account = accounts.find(a => a.id === draft.accountId);
  const eligibleCash = account?.kind === "broker" && account.holdsCash;
  const retainedAdjustment = editing && "cashAdjustment" in editing && editing.cashAdjustment && "accountId" in editing && editing.accountId === draft.accountId;
  const [optionalOpen, setOptionalOpen] = useState(initialState?.optionalOpen ?? !!(draft.transactionRef || draft.note));
  const [pausedTransactionEdit, setPausedTransactionEdit] = useState(initialState?.pausedTransactionEdit ?? null);
  const editedTransaction = editing && "action" in editing ? editing : null;
  const [moreColumns, setMoreColumns] = useState(false);
  const definition = entryTable(kind, accounts, instruments);
  const tableView = useTableView(definition, records);
  const [loaded, setLoaded] = useState(false);
  const [loadErrors, setLoadErrors] = useState<RowError[]>([]);
  const editor = useRecordEditor({ ready: loaded, empty: kind !== "prices" && !records.length, initialOpen: prefill ? true : initialState?.editorOpen });
  const saving = useRef(false),
    priorDraft = useRef(initialState?.priorDraft ?? draft);
  function entryState(): EntryState {
    return {
      draft, editing, errors, priorDraft: priorDraft.current, editorOpen: editor.isOpen,
      optionalOpen, pausedTransactionEdit, saveAttempt: saveAttempt.current,
      hasChanges: !!prefill && (!!editing || !!pausedTransactionEdit || JSON.stringify(draft) !== JSON.stringify(blank(prefill))),
    };
  }
  useEffect(() => {
    onStateChange?.(entryState());
  }, [draft, editing, errors, editor.isOpen, optionalOpen, pausedTransactionEdit]);
  const singular =
    kind === "transactions"
      ? "transaction"
      : kind === "prices"
        ? "price"
        : "cash snapshot";
  const entryMessages = {
    transactions: { add: "entryAddTransaction", hide: "entryHideTransaction", save: "entrySaveTransaction", edit: "entryEditTransaction", create: "entryNewTransaction", saved: "entrySavedTransactions" },
    prices: { add: "entryAddPrice", hide: "entryHidePrice", save: "entrySavePrice", edit: "entryEditPrice", create: "entryNewPrice", saved: "entrySavedPrices" },
    cash: { add: "entryAddCash", hide: "entryHideCash", save: "entrySaveCash", edit: "entryEditCash", create: "entryNewCash", saved: "entrySavedCash" },
  } as const;
  const entryMessagesForKind = entryMessages[kind];
  const fields =
    kind === "transactions"
      ? [
          "date",
          "accountId",
          "instrumentId",
          "action",
          "quantity",
          "quote",
          "fee",
          "actualTotal",
          "transactionRef",
          "note",
        ]
      : kind === "prices"
        ? ["date", "instrumentId", "quote"]
        : ["date", "accountId", "balance"];
  const labels: Record<string, string> = {
    date: appLabel(appText, "Date"),
    accountId: appLabel(appText, "Account"),
    instrumentId: appLabel(appText, "Instrument"),
    action: appLabel(appText, "Action"),
    quantity: appLabel(appText, "Quantity or nominal amount"),
    quote: appLabel(appText, "Quote"),
    fee: appLabel(appText, "Fee"),
    actualTotal: draft.action === "buy" ? appLabel(appText, "Total paid") : appLabel(appText, "Total received"),
    grossDisposalProceeds: appLabel(appText, "Proceeds before withholding"),
    transactionRef: appLabel(appText, "Transaction reference"),
    note: appLabel(appText, "Note"),
    balance: appLabel(appText, "Balance"),
    cashAdjustment: appLabel(appText, "Cash adjustment"),
  };
  useEffect(() => {
    let live = true;
    request<Saved[]>("/api/" + kind)
      .then((rows) => {
        if (live) {
          setRecords(rows);
          setLoaded(true);
          setLoadErrors([]);
        }
      })
      .catch((e) => {
        if (live) setLoadErrors(e.errors?.length ? e.errors : [{ message: e.message }]);
      });
    return () => {
      live = false;
    };
  }, [kind, revision]);
  useEffect(() => {
    setCashPreview(null);
    if (kind !== "transactions" || !adjustsCash) { setPreviewState(""); return; }
    const parsed = draftToRow(kind, draft);
    if (!parsed.row) { setPreviewState("Complete the transaction fields to preview broker cash."); return; }
    let live = true;
    setPreviewState("Calculating cash preview…");
    const timer = setTimeout(() => {
      write<CashPreview>("/api/transactions/cash-preview", { ...parsed.row, ...(editing && "id" in editing ? { transactionId: editing.id } : {}) })
        .then(preview => { if (live) { setCashPreview(preview); setPreviewState(""); } })
        .catch(error => { if (live) setPreviewState("Cash preview unavailable. " + error.message); });
    }, 150);
    return () => { live = false; clearTimeout(timer); };
  }, [kind, draft, editing, revision]);
  const focus = (field = "date") => {
    if (["transactionRef", "note"].includes(field)) setOptionalOpen(true);
    editor.show(undefined, field);
  };
  const showError = (next: RowError[]) => {
    setErrors(next);
    const first = fields.find((field) => next.some((e) => e.field === field));
    if (first) focus(first);
  };
  const keyFor = (row: Saved) =>
    "id" in row
      ? row.id
      : ("instrumentId" in row ? row.instrumentId : row.accountId) +
        "/" +
        row.date;
  function newRow(force = false, focusNext = true) {
    if ((saving.current || locked) && !force) return;
    setEditing(null);
    saveAttempt.current = undefined;
    setDraft(
      blank({
        date: draft.date,
        accountId: draft.accountId,
        instrumentId: draft.instrumentId,
        action: draft.action,
      }),
    );
    setReset((n) => n + 1);
    setErrors([]);
    if (focusNext) focus();
  }
  function cancel() {
    if (saving.current || locked) return;
    if (editing) {
      restoreAddDraft();
    } else {
      newRow(false, false);
    }
    editor.close();
  }
  function restoreAddDraft() {
    const previous = priorDraft.current;
    setEditing(null);
    setDraft(previous);
    setReset((n) => n + 1);
    setErrors([]);
    if (kind === "transactions") setOptionalOpen(!!(previous.transactionRef || previous.note));
  }
  function openAdd(trigger: HTMLElement) {
    if (saving.current || locked) return;
    if (editedTransaction) {
      setPausedTransactionEdit({ row: editedTransaction, draft, errors, optionalOpen });
      restoreAddDraft();
    }
    editor.show(trigger, "date");
  }
  function resumeTransactionEdit(trigger?: HTMLElement) {
    if (saving.current || locked) return;
    if (pausedTransactionEdit) {
      priorDraft.current = draft;
      setEditing(pausedTransactionEdit.row);
      setDraft(pausedTransactionEdit.draft);
      setErrors(pausedTransactionEdit.errors);
      setOptionalOpen(pausedTransactionEdit.optionalOpen);
      setPausedTransactionEdit(null);
      setReset((n) => n + 1);
    }
    editor.show(trigger, "date");
  }
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.altKey && event.key.toLowerCase() === "n" && appUnlock.requestEpoch() !== null) {
        event.preventDefault();
        newRow();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [draft.date, draft.accountId, draft.instrumentId, draft.action, locked]);
  async function save(addAnother = false) {
    if (saving.current || locked) return;
    setStatus("");
    const parsed = draftToRow(kind, draft);
    if (!parsed.row) {
      showError(parsed.errors);
      return;
    }
    const body = { ...parsed.row, ...(kind === "transactions" ? { cashAdjustment: adjustsCash } : {}) };
    if (kind === "transactions" && !editing) {
      const signature = JSON.stringify(body);
      if (saveAttempt.current?.signature !== signature) saveAttempt.current = { signature, id: crypto.randomUUID() };
      onStateChange?.(entryState());
    }
    saving.current = true;
    setBusy(true);
    onPendingChange?.(true);
    try {
      const saved = await write<Saved>(
        "/api/" + kind + (editing ? "/" + keyFor(editing) : ""),
        { ...body, ...(kind === "transactions" && !editing ? { saveId: saveAttempt.current!.id } : {}) },
        editing ? "PATCH" : "POST",
      );
      const hidden = !queryRows([{ ...editing, ...parsed.row } as Saved], definition, tableView.state).length;
      setStatus(hidden ? "Saved. This record is hidden by the table filters." : "Saved " + singular + (addAnother ? ". Ready for another row." : "."));
      setSavedSale(saved && "action" in saved && saved.action !== "buy" ? saved : null);
      if (editedTransaction && !addAnother) restoreAddDraft();
      else newRow(true, addAnother);
      if (!addAnother) editor.close(hidden || (!!editing && keyFor({ ...editing, ...parsed.row }) !== keyFor(editing)));
      onSaved();
      if (!editing && !addAnother) onFinish?.();
    } catch (e) {
      showError(
        e instanceof RequestError
          ? e.errors
          : [{ message: (e as Error).message }],
      );
    } finally {
      saving.current = false;
      setBusy(false);
      onPendingChange?.(false);
    }
  }
  function edit(row: Saved, trigger: HTMLElement) {
    if (saving.current || locked) return;
    if ("action" in row) {
      if (pausedTransactionEdit?.row.id === row.id || editedTransaction?.id === row.id) {
        resumeTransactionEdit(trigger);
        return;
      }
      if (pausedTransactionEdit || (editedTransaction && !editor.isOpen)) {
        if (!confirm("Discard the current transaction edit and edit this record instead?")) return;
        setPausedTransactionEdit(null);
      }
    }
    if (!editedTransaction) priorDraft.current = draft;
    setEditing(row);
    setOptionalOpen("note" in row && !!(row.note || row.transactionRef));
    setDraft({
      ...blank(),
      ...Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          value == null ? "" : String(value),
        ]),
      ),
      date: displayDate(row.date),
    });
    setReset((n) => n + 1);
    setErrors([]);
    setStatus("");
    setSavedSale(null);
    editor.show(trigger, "date");
  }
  function viewEstimate(sale: Transaction) {
    setStatus("");
    setSavedSale(sale);
    requestAnimationFrame(() => saleEstimatePanel.current?.querySelector("h3")?.focus());
  }
  async function remove(row: Saved) {
    if (!confirm(`Delete this ${singular}? This cannot be undone.`)) return;
    onPendingChange?.(true);
    try {
      await request("/api/" + kind + "/" + keyFor(row), { method: "DELETE" });
      setErrors([]);
      setStatus("Deleted " + singular);
      if (savedSale?.id === keyFor(row)) setSavedSale(null);
      if (pausedTransactionEdit?.row.id === keyFor(row)) setPausedTransactionEdit(null);
      if (editing && keyFor(editing) === keyFor(row)) newRow();
      onSaved();
    } catch (e) {
      showError(
        (e as RequestError).errors ?? [{ message: (e as Error).message }],
      );
    } finally {
      onPendingChange?.(false);
    }
  }
  async function move(t: Transaction, offset: number) {
    if (tableView.active) return;
    const day = (records as Transaction[]).filter(
      (r) =>
        r.accountId === t.accountId &&
        r.instrumentId === t.instrumentId &&
        r.date === t.date,
    );
    const i = day.findIndex((r) => r.id === t.id),
      target = i + offset;
    if (target < 0 || target >= day.length) return;
    [day[i], day[target]] = [day[target], day[i]];
    onPendingChange?.(true);
    try {
      await write(
        "/api/transactions/order",
        {
          accountId: t.accountId,
          instrumentId: t.instrumentId,
          date: t.date,
          transactionIds: day.map((r) => r.id),
        },
        "PUT",
      );
      setErrors([]);
      onSaved();
    } catch (e) {
      showError((e as RequestError).errors);
    } finally {
      onPendingChange?.(false);
    }
  }
  function renderField(field: string) {
    return (field === "accountId" || field === "instrumentId" ? (
      <Picker
        key={reset + "-" + field + (field === "accountId" ? "-" + accountReset : "")}
        label={labels[field]}
        destination={field === "accountId" ? "Accounts" : "Instruments"}
        valueId={draft[field]}
        options={
          field === "accountId"
            ? accounts.map((a) => ({
                ...a,
                detail: a.institution,
              }))
            : instruments.map((i) => ({
                ...i,
                detail: i.assetType.toUpperCase() + " · " + (i.quotation === "percentage" ? "Percentage of nominal" : "EUR per unit"),
              }))
        }
        invalid={errors.some((e) => e.field === field)}
        onChange={(id) => {
          const brokerId = kind === "transactions" && field === "instrumentId" && !editing && !prefill
            ? instruments.find((i) => i.id === id)?.defaultBrokerId
            : null;
          setDraft((d) => ({ ...d, [field]: id, ...(brokerId ? { accountId: brokerId } : {}) }));
          if (brokerId) setAccountReset((n) => n + 1);
        }}
      />
    ) : field === "action" ? (
      <select
        name="action"
        aria-label={appText("action")}
        value={draft.action}
        onChange={(e) =>
          setDraft((d) => ({ ...d, action: e.target.value }))
        }
      >
        <option value="buy">{appText("buy")}</option>
        <option value="sell">{appText("sell")}</option>
        <option value="redemption">{appText("redemption")}</option>
      </select>
    ) : field === "date" ? (
      <DateInput label={labels.date} name="date" value={draft.date}
        aria-invalid={errors.some(error => error.field === "date")}
        onChange={value => setDraft(draft => ({ ...draft, date: value }))} />
    ) : (
      <input
        name={field}
        aria-label={labels[field]}
        aria-invalid={errors.some((e) => e.field === field)}
        value={draft[field]}
        placeholder={["actualTotal", "grossDisposalProceeds"].includes(field) ? appText("optional") : undefined}
        inputMode={
          [
            "quantity",
            "quote",
            "fee",
            "actualTotal",
            "grossDisposalProceeds",
            "balance",
          ].includes(field)
            ? "decimal"
            : undefined
        }
        aria-describedby={field === "grossDisposalProceeds" ? "disposal-proceeds-help" : ["quantity", "quote", "actualTotal"].includes(field) ? kind + "-amount-help" : undefined}
        autoComplete="off"
        onChange={(e) =>
          setDraft((d) => ({ ...d, [field]: e.target.value }))
        }
      />
    ));
  }
  function fieldGroup(title: string, names: string[], className = "") {
    return <fieldset className={"form-group entry-fields " + className}>
      <legend>{title}</legend>
      {names.map(field => <label className={"field entry-field-" + field} key={field}>
        {labels[field]}{renderField(field)}
      </label>)}
    </fieldset>;
  }
  const needsAccount = kind !== "prices" && !accounts.length;
  const needsInstrument = kind !== "cash" && !instruments.length;
  const transactions = kind === "transactions";
  const pasteAction = <button type="button" onClick={() => onPaste?.(draft)} disabled={readOnly || !onPaste}>{appText("pasteRows")}</button>;
  const editorActions = <>
    {(pausedTransactionEdit || (editedTransaction && !editor.isOpen)) && (
      <button type="button" disabled={readOnly || busy} aria-controls={kind + "-editor"} onClick={() => resumeTransactionEdit()}>{appText("resumeEdit")}</button>
    )}
    <button className="primary" disabled={readOnly}
      ref={editor.toggleRef}
      type="button"
      aria-expanded={editor.isOpen}
      aria-controls={kind + "-editor"}
      onClick={(e) => editor.isOpen ? editor.close() : openAdd(e.currentTarget)}
    >
      {appText(editor.isOpen ? entryMessagesForKind.hide : entryMessagesForKind.add)}
    </button>
  </>;
  const columnToggle = transactions ? <button type="button" className="column-toggle" aria-pressed={moreColumns}
    aria-label={appText(moreColumns ? "fewerColumns" : "moreColumns")}
    onClick={() => setMoreColumns(expanded => !expanded)}>{appText("columns")}</button> : undefined;
  return (
    <section className={"record-workspace " + (transactions ? "transaction-workspace " : "") + (moreColumns ? "expanded-columns" : "compact-columns")}>
      <div className="section-heading">
        <div>
          <h1>{appText(kind === "cash" ? "cashSnapshots" : kind === "prices" ? "priceHistory" : "transactions")}</h1>
          {!transactions && <p>{appText(kind === "prices"
            ? "recordOrEditDatedPricesNewTransactionsFill"
            : "recordBankAndBrokerBalancesIndependentlyOfInvestment")}</p>}
        </div>
        {transactions && <div className="record-heading-actions">{pasteAction}{editorActions}</div>}
      </div>
      {sectionNavigation}
      {metadataLoaded && (needsAccount || needsInstrument) && (
        <div className="notice">
          <p>{needsAccount && needsInstrument ? appText("addAnAccountAndAnInstrumentToBegin")
            : needsAccount ? appText("addAnAccountToBegin") : appText("addAnInstrumentToBegin")}</p>
          <div className="form-actions flush-actions">
            {needsAccount && <button type="button" onClick={() => onOpenSetup("accounts")}>{appText("openAccounts")}</button>}
            {needsInstrument && !onCreateInstrument && <button type="button" onClick={() => onOpenSetup("instruments")}>{appText("openInstruments")}</button>}
          </div>
        </div>
      )}
      <RecordSection heading={transactions ? undefined : <h2>{appText(entryMessagesForKind.saved)}</h2>} actions={transactions ? undefined : <>
        {editorActions}
        {onOpenQuotes && <>
          <button type="button" disabled={readOnly} onClick={() => onOpenQuotes("fetch")}>{appText("fetchQuotes")}</button>
          <button type="button" onClick={() => onOpenQuotes("cached")}>{appText("reviewCachedQuotes")}</button>
        </>}
        {pasteAction}
      </>} messages={<>
      <p role="status" className="success">{status}</p>
      {savedSale && <div className="saved-sale-tax" ref={saleEstimatePanel}>
        <SaleTaxEstimate key={savedSale.id} sale={savedSale} revision={revision} onOpenTaxResidence={onOpenTaxResidence}
          instrumentName={instruments.find(i => i.id === savedSale.instrumentId)?.name} />
      </div>}
      {errors.length > 0 && (
        <div role="alert" className="error-list">
          {errors.map((e, i) => (
            <p key={i}>
              <button type="button" className="text-button" onClick={() => focus(e.field)}>
                {e.field ? labels[e.field] + ": " : ""}{errorText(appLanguage, appText, e)}
              </button>
            </p>
          ))}
        </div>
      )}
      </>} editor={
      <div ref={editor.panelRef} id={kind + "-editor"} hidden={!editor.isOpen} className="entry-panel record-editor-panel">
        <div className="toolbar">
          <h2>{appText(editing ? entryMessagesForKind.edit : entryMessagesForKind.create)}</h2>
          {editedTransaction && <p className="field-help">
            {instruments.find(instrument => instrument.id === editedTransaction.instrumentId)?.name} · {displayDate(editedTransaction.date)} · {accounts.find(account => account.id === editedTransaction.accountId)?.name}
          </p>}
          <span>{appText("tabShiftTabToNavigateAltDownFor")}</span>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "another");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
              e.preventDefault();
              void save();
            }
            if (e.key === "Escape") cancel();
          }}
        >
          <div className="editor-fields-scroll">
          <div className="entry-groups">
            {kind === "transactions" ? <>
              {fieldGroup("Trade details", fields.slice(0, 4), "entry-identity")}
              {onCreateInstrument && !editing && <div>
                <button type="button" disabled={readOnly || busy} onClick={onCreateInstrument}>{appText("createInstrument")}</button>
              </div>}
              {fieldGroup("Amounts", draft.action === "buy" ? fields.slice(4, 8) : [...fields.slice(4, 8), "grossDisposalProceeds"], "entry-amounts")}
              {draft.action !== "buy" && <p className="field-help" id="disposal-proceeds-help">{appText("enterTheAmountBeforeFeesAndWithholdingTo")}</p>}
            </> : fieldGroup("Observation", fields, "entry-observation")}
          {draft.instrumentId && kind !== "cash" && (
            <p className="field-help" id={kind + "-amount-help"}>
              {instruments.find((i) => i.id === draft.instrumentId)
                ?.quotation === "percentage"
                ? appText("quantityIsNominalAmountQuoteIsAPercentage")
                : appText("quoteIsEurPerUnit")}
              {kind === "transactions"
                ? appText("totalPaidOrReceivedIsOptionalEnterThe")
                : ""}
            </p>
          )}
          {!savedSale && editor.isOpen && editing && "action" in editing && editing.action !== "buy" &&
            <SaleTaxEstimate key={editing.id} sale={editing} revision={revision} onOpenTaxResidence={onOpenTaxResidence}
              instrumentName={instruments.find(i => i.id === editing.instrumentId)?.name} />}
          {kind === "transactions" && (
            <div>
              <label className="checkbox field-help">
                <input name="cashAdjustment" type="checkbox" checked={adjustsCash}
                  disabled={busy || (!eligibleCash && !adjustsCash && !retainedAdjustment)}
                  onChange={event => setDraft(d => ({ ...d, cashAdjustment: String(event.target.checked) }))} />{appText("adjustBrokerCash")}</label>
              <p className="field-help">{!eligibleCash
                ? retainedAdjustment ? appText("cashTrackingIsDisabledKeepThisSavedAdjustment")
                  : appText("selectABrokerWithCashTrackingEnabledDisable")
                : appText("optionalForThisTransactionCashSnapshotsRemainUnchanged")}</p>
              {adjustsCash && <div role="status" aria-label={appText("cashAdjustmentPreview")} aria-live="polite" className={cashPreview?.value?.startsWith("-") ? "notice" : "field-help"}>
                {previewState && <p>{previewState}</p>}
                {cashPreview && <>
                  <p>{appText("cashChangeOn")} {displayDate(cashPreview.effectiveDate)}: {cashPreview.change.startsWith("-") ? "" : "+"}{money(cashPreview.change)}.</p>
                  <p>{appText("startingSnapshot")} {cashPreview.sourceDate ? displayDate(cashPreview.sourceDate) : appText("unknown")}{appText("calculatedBalanceOn")} {displayDate(cashPreview.effectiveDate)}: {cashPreview.value === null ? appText("unknown") : money(cashPreview.value)}.</p>
                  {cashPreview.value === null && <p>{appText("noStartingSnapshotExistsOnOrBeforeThis")}</p>}
                  {cashPreview.covered && <p>{appText("theEndOfDaySnapshotAlreadyCoversThis")}</p>}
                  {cashPreview.value?.startsWith("-") && <p>{appText("negativeCalculatedCashADepositMayBeMissing")}</p>}
                  <p>{appText("aLaterSnapshotCanKeepLaterReportedCash")}</p>
                </>}
              </div>}
            </div>
          )}
            {kind === "transactions" && <details className="entry-optional" open={optionalOpen} onToggle={event => setOptionalOpen(event.currentTarget.open)}>
              <summary>{appText("referenceAndNoteOptional")}</summary>
              {fieldGroup("Record details", fields.slice(8))}
              {editing && <p className="field-help">{appText("recordId")} <code>{keyFor(editing)}</code></p>}
            </details>}
          </div>
          </div>
          <div className="form-actions">
            <button className="primary" disabled={readOnly || busy} type="submit">
              {busy ? appText("saving") : editing ? appText("saveChanges") : appText(entryMessagesForKind.save)}
            </button>
            <button disabled={readOnly || busy} type="submit" value="another">{appText("saveAndAddAnother")}</button>
            <button type="button" onClick={cancel}>
              {editing ? appText("cancelEditEsc") : appText("cancel")}
            </button>
            <button disabled={readOnly} type="button" onClick={() => newRow()}>{appText("newRowAltN")}</button>
          </div>
        </form>
      </div>}>
      {loaded && <TableControls definition={definition} view={tableView} columnToggle={columnToggle}
        cardSortLabel={appText(transactions ? "sortTransactions" : "sortRecords")} />}
      {kind === "transactions" && tableView.active && <p className="field-help">{appText("resetFiltersAndRestoreDefaultOrderToChange")}</p>}
      {loadErrors.length > 0 && <div role="alert" className="error-list">
        {loadErrors.map((error, index) => <p key={index}>{errorText(appLanguage, appText, error)}</p>)}
      </div>}
      {!loaded ? (
        !loadErrors.length && <p role="status">{appText("loadingSavedData")}</p>
      ) : records.length ? (
          <DataTable cards className={"saved-table saved-" + kind} aria-label={appLanguage === "en" && kind === "cash" ? "Saved cash" : appLabel(appText, definition.label)}>
            <thead>
              <tr>
                <SortHeader field={definition.fields.find(field => field.id === "date")!} view={tableView}>{appText("date")}</SortHeader>
                {kind !== "prices" && <SortHeader field={definition.fields.find(field => field.id === "accountId")!} view={tableView} className={transactions ? "transaction-extra" : undefined}>{appText("account")}</SortHeader>}
                {kind !== "cash" && <SortHeader field={definition.fields.find(field => field.id === "instrumentId")!} view={tableView}>{appText("instrument")}</SortHeader>}
                {kind === "transactions" && (
                  <>
                    <SortHeader field={definition.fields.find(field => field.id === "withinDayOrder")!} view={tableView} className="transaction-extra">{appText("order_1d75774")}</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "action")!} view={tableView}>{appText("action")}</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "quantity")!} view={tableView}>{appText("quantityNominal")}</SortHeader>
                  </>
                )}
                <SortHeader field={definition.fields.find(field => field.id === (kind === "cash" ? "balance" : "quote"))!} view={tableView}>{kind === "cash" ? appText("balance") : appText("quote")}</SortHeader>
                {kind === "transactions" && (
                  <>
                    <SortHeader field={definition.fields.find(field => field.id === "fee")!} view={tableView} className="transaction-extra">{appText("fee")}</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "actualTotal")!} view={tableView}>{appText("amount")}</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "transactionRef")!} view={tableView} className="transaction-extra">{appText("transactionReference")}</SortHeader>
                  </>
                )}
                {kind === "transactions" && <th scope="col" className="transaction-extra">{appText("cashAdjustment")}</th>}
                <th scope="col" className="row-action-cell">{appText("actions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {tableView.rows.map((row) => {
                const contextId = kind + "-record-" + encodeURIComponent(keyFor(row));
                const instrument = "instrumentId" in row ? instruments.find(i => i.id === row.instrumentId) : undefined;
                const account = "accountId" in row ? accounts.find(a => a.id === row.accountId) : undefined;
                const instrumentIdentifier = "instrumentId" in row ? instrument?.isin || row.instrumentId : undefined;
                const context = [instrument?.name, instrumentIdentifier, account?.name, displayDate(row.date), "withinDayOrder" in row ? appText("order") + " " + row.withinDayOrder : undefined].filter(Boolean).join(" · ");
                return (
                <tr role="row" key={keyFor(row)} className={editing && keyFor(editing) === keyFor(row) ? "selected-record" : undefined}>
                  <td role="cell" data-label={appLabel(appText, "Date")}>
                    {transactions ? <time dateTime={row.date}>{displayDate(row.date)}</time> : displayDate(row.date)}
                  </td>
                  {"accountId" in row && (
                    <td role="cell" className={transactions ? "record-name transaction-extra" : "record-name"} data-label={appLabel(appText, "Account")}>
                      <strong>{account?.name}</strong>
                      {kind === "cash" && <span hidden id={contextId}>{context}</span>}
                    </td>
                  )}
                  {"instrumentId" in row && (
                    <td role="cell" className="record-name" data-label={appLabel(appText, "Instrument")}>
                      <strong>{instrument?.name}</strong>
                      <span hidden id={contextId}>{context}</span>
                      {"accountId" in row && <small className="transaction-context">{account?.name}</small>}
                    </td>
                  )}
                  {"action" in row && (
                    <>
                      <td role="cell" className="desktop-numeric transaction-extra" data-label={appLabel(appText, "Order")}>{row.withinDayOrder}</td>
                      <td role="cell" data-label={appLabel(appText, "Action")}><span className={"trade-kind trade-" + row.action}>{appLanguage === "it" ? appText(({buy:"tradeBuy",sell:"tradeSell",redemption:"tradeRedemption"} as const)[row.action]) : row.action}</span></td>
                      <td role="cell" className="numeric" data-label={appLabel(appText, "Quantity / nominal")}>{formatExactNumber(row.quantity)}</td>
                    </>
                  )}
                  <td role="cell" className="numeric" data-label={appLabel(appText, kind === "cash" ? "Balance" : "Quote")}>
                    <span>{formatExactNumber("balance" in row ? row.balance : row.quote)}</span>
                    {kind === "cash" && <small>EUR</small>}
                    {instrument && <small>{appText(instrument.quotation === "percentage" ? "percentageOfNominal" : "eurPerUnit")}</small>}
                  </td>
                  {"fee" in row && (
                    <>
                      <td role="cell" className="numeric transaction-extra" data-label={appLabel(appText, "Fee")}>{formatNumber(row.fee)}</td>
                      <td role="cell" className="numeric transaction-amount" data-label={appLabel(appText, "Amount")}>
                        <span>{formatNumber(effectiveSettlement(row, instruments))}</span>
                        <small>{row.actualTotal == null ? appText("tradeValueBeforeFees") : appText("actualSettlementTotal")}</small>
                      </td>
                      <td role="cell" className="transaction-extra" data-label={appLabel(appText, "Reference")}>{row.transactionRef ?? ""}</td>
                    </>
                  )}
                  {"action" in row && <td role="cell" className="transaction-extra" data-label={appLabel(appText, "Cash adjustment")}>{row.cashAdjustment ? appText("enabled") : appText("none")}</td>}
                  <td role="cell" className="row-action-cell">
                    <div className="row-actions">
                      <button disabled={readOnly} aria-describedby={contextId} onClick={(e) => edit(row, e.currentTarget)}>{appText("edit")}</button>
                      {readOnly && "action" in row && row.action !== "buy" &&
                        <button type="button" onClick={() => viewEstimate(row)}>{appText("viewEstimate")}</button>}
                      {kind === "transactions" ? <details className="row-more"><summary>{appText("more")}<span className="sr-only">{appText("recordActions")}</span></summary><div className="row-more-actions">
                      {!readOnly && "action" in row && row.action !== "buy" &&
                        <button type="button" onClick={() => viewEstimate(row)}>{appText("viewEstimate")}</button>}
                      <button className="danger-action" disabled={readOnly} aria-describedby={contextId} onClick={() => void remove(row)}>{appText("delete")}</button>
                      {"action" in row && (
                        <>
                          <button
                            onClick={() => void move(row, -1)}
                            disabled={readOnly || tableView.active}
                            aria-label={appText("moveEarlier")}
                          >{appText("earlier")}</button>
                          <button
                            onClick={() => void move(row, 1)}
                            disabled={readOnly || tableView.active}
                            aria-label={appText("moveLater")}
                          >{appText("later")}</button>
                        </>
                      )}
                      </div></details> : <button className="danger-action" disabled={readOnly} aria-describedby={contextId} onClick={() => void remove(row)}>{appText("delete")}</button>}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </DataTable>
      ) : (
        <p className="empty">{appText(kind === "cash" ? "noSavedCashSnapshots" : kind === "prices" ? "noSavedPrices" : "noSavedTransactions")}</p>
      )}
      <p className="field-help">
        {kind === "transactions"
          ? appText("sameDayRecordsFollowTheirExplicitOrderUse")
          : appText("editAnObservationToCorrectItsDateOr")}
      </p>
      </RecordSection>
    </section>
  );
}
