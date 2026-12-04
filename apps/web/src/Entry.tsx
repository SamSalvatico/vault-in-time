import { useFinancialReadOnly } from "./financial-access.tsx";
import { DateInput } from "./DateInput.tsx";
import { useEffect, useRef, useState } from "react";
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
import { request, write, RequestError, formatNumber, formatExactNumber, money } from "./api.ts";
import { useRecordEditor } from "./useRecordEditor.ts";
import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";
import { entryTable, effectiveSettlement } from "./entry-table.ts";
import { queryRows } from "./table-query.ts";
import { appUnlock } from './app-unlock.ts';
import { SaleTaxEstimate } from "./SaleTaxEstimate.tsx";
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
  accounts,
  instruments,
  revision,
  onSaved,
  onPaste,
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
}) {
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
  const editor = useRecordEditor({ ready: loaded, empty: !records.length, initialOpen: prefill ? true : initialState?.editorOpen });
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
    date: "Date",
    accountId: "Account",
    instrumentId: "Instrument",
    action: "Action",
    quantity: "Quantity or nominal amount",
    quote: "Quote",
    fee: "Fee",
    actualTotal: draft.action === "buy" ? "Total paid" : "Total received",
    grossDisposalProceeds: "Proceeds before withholding",
    transactionRef: "Transaction reference",
    note: "Note",
    balance: "Balance",
    cashAdjustment: "Cash adjustment",
  };
  useEffect(() => {
    let live = true;
    request<Saved[]>("/api/" + kind)
      .then((rows) => {
        if (live) {
          setRecords(rows);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (live) setErrors(e.errors ?? [{ message: e.message }]);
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
        aria-label="Action"
        value={draft.action}
        onChange={(e) =>
          setDraft((d) => ({ ...d, action: e.target.value }))
        }
      >
        <option value="buy">Buy</option>
        <option value="sell">Sell</option>
        <option value="redemption">Redemption</option>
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
        placeholder={["actualTotal", "grossDisposalProceeds"].includes(field) ? "Optional" : undefined}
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
  return (
    <section className={"record-workspace " + (kind === "transactions" ? "transaction-workspace " : "") + (editor.isOpen ? "editor-open " : "") + (moreColumns ? "expanded-columns" : "compact-columns")}>
      <div className="section-heading">
        <div>
          <h1>
            {kind === "cash"
              ? "Cash snapshots"
              : kind === "prices"
                ? "Price history"
                : "Transactions"}
          </h1>
          <p>
            {kind === "transactions"
              ? "Your investment purchases and disposals. Saved quotes fill missing prices on the transaction date."
              : kind === "prices"
                ? "Record or edit dated prices. New transactions fill missing prices using their quotes; existing prices are preserved."
                : "Record bank and broker balances independently of investment transactions."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onPaste?.(draft)}
          disabled={readOnly || !onPaste}
        >
          Paste rows
        </button>
      </div>
      {metadataLoaded && (needsAccount || needsInstrument) && (
        <div className="notice">
          <p>{needsAccount && needsInstrument ? "Add an account and an instrument to begin."
            : needsAccount ? "Add an account to begin." : "Add an instrument to begin."}</p>
          <div className="form-actions flush-actions">
            {needsAccount && <button type="button" onClick={() => onOpenSetup("accounts")}>Open Accounts</button>}
            {needsInstrument && !onCreateInstrument && <button type="button" onClick={() => onOpenSetup("instruments")}>Open Instruments</button>}
          </div>
        </div>
      )}
      <div className="records-surface">
      <div className="record-heading">
        <h2>Saved {kind === "cash" ? "cash snapshots" : kind}</h2>
        <div className="record-heading-actions">
        {(pausedTransactionEdit || (editedTransaction && !editor.isOpen)) && (
          <button type="button" disabled={readOnly || busy} aria-controls={kind + "-editor"} onClick={() => resumeTransactionEdit()}>
            Resume edit
          </button>
        )}
        <button className="primary" disabled={readOnly}
          ref={editor.toggleRef}
          type="button"
          aria-expanded={editor.isOpen}
          aria-controls={kind + "-editor"}
          onClick={(e) => editor.isOpen ? editor.close() : openAdd(e.currentTarget)}
        >
          {editor.isOpen ? "Hide " + singular + " form" : "Add " + singular}
        </button>
        </div>
      </div>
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
                {e.field ? labels[e.field] + ": " : ""}{e.message}
              </button>
            </p>
          ))}
        </div>
      )}
      <div className="records-body">
      <div ref={editor.panelRef} id={kind + "-editor"} hidden={!editor.isOpen} className="entry-panel">
        <div className="toolbar">
          <h2>{editing ? "Edit " + singular : "New " + singular}</h2>
          {editedTransaction && <p className="field-help">
            {instruments.find(instrument => instrument.id === editedTransaction.instrumentId)?.name} · {displayDate(editedTransaction.date)} · {accounts.find(account => account.id === editedTransaction.accountId)?.name}
          </p>}
          <span>Tab / Shift+Tab to navigate · Alt+Down for calendar · Enter to save</span>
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
                <button type="button" disabled={readOnly || busy} onClick={onCreateInstrument}>Create instrument</button>
              </div>}
              {fieldGroup("Amounts", draft.action === "buy" ? fields.slice(4, 8) : [...fields.slice(4, 8), "grossDisposalProceeds"], "entry-amounts")}
              {draft.action !== "buy" && <p className="field-help" id="disposal-proceeds-help">
                Enter the amount before fees and withholding to estimate disposal tax when you enter the total received. For a combined redemption, enter the principal proceeds.
              </p>}
            </> : fieldGroup("Observation", fields, "entry-observation")}
          {draft.instrumentId && kind !== "cash" && (
            <p className="field-help" id={kind + "-amount-help"}>
              {instruments.find((i) => i.id === draft.instrumentId)
                ?.quotation === "percentage"
                ? "Quantity is nominal amount. Quote is a percentage of nominal."
                : "Quote is EUR per unit."}
              {kind === "transactions"
                ? " Total paid or received is optional. Enter the actual settlement including the fee to override the calculated total."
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
                  onChange={event => setDraft(d => ({ ...d, cashAdjustment: String(event.target.checked) }))} />
                Adjust broker cash
              </label>
              <p className="field-help">{!eligibleCash
                ? retainedAdjustment ? "Cash tracking is disabled. Keep this saved adjustment for corrections, or remove it. Reports hide this account’s cash until tracking is enabled."
                  : "Select a broker with cash tracking enabled. Disable the adjustment before moving to an ineligible account."
                : "Optional for this transaction. Cash snapshots remain unchanged. The estimate can omit deposits, withdrawals, income, and unchecked transactions."}</p>
              {adjustsCash && <div role="status" aria-label="Cash adjustment preview" aria-live="polite" className={cashPreview?.value?.startsWith("-") ? "notice" : "field-help"}>
                {previewState && <p>{previewState}</p>}
                {cashPreview && <>
                  <p>Cash change on {displayDate(cashPreview.effectiveDate)}: {cashPreview.change.startsWith("-") ? "" : "+"}{money(cashPreview.change)}.</p>
                  <p>Starting snapshot: {cashPreview.sourceDate ? displayDate(cashPreview.sourceDate) : "Unknown"}. Calculated balance on {displayDate(cashPreview.effectiveDate)}: {cashPreview.value === null ? "Unknown" : money(cashPreview.value)}.</p>
                  {cashPreview.value === null && <p>No starting snapshot exists on or before this date. Saving retains the adjustment; cash stays unknown.</p>}
                  {cashPreview.covered && <p>The end-of-day snapshot already covers this adjustment. Its balance is unchanged.</p>}
                  {cashPreview.value?.startsWith("-") && <p>Negative calculated cash. A deposit may be missing or the snapshot may be outdated. You can still save.</p>}
                  <p>A later snapshot can keep later reported cash unchanged.</p>
                </>}
              </div>}
            </div>
          )}
            {kind === "transactions" && <details className="entry-optional" open={optionalOpen} onToggle={event => setOptionalOpen(event.currentTarget.open)}>
              <summary>Reference and note (optional)</summary>
              {fieldGroup("Record details", fields.slice(8))}
              {editing && <p className="field-help">Record ID: <code>{keyFor(editing)}</code></p>}
            </details>}
          </div>
          </div>
          <div className="form-actions">
            <button className="primary" disabled={readOnly || busy} type="submit">
              {busy ? "Saving…" : editing ? "Save changes" : "Save " + singular}
            </button>
            <button disabled={readOnly || busy} type="submit" value="another">Save and add another</button>
            <button type="button" onClick={cancel}>
              {editing ? "Cancel edit · Esc" : "Cancel"}
            </button>
            <button disabled={readOnly} type="button" onClick={() => newRow()}>
              New row · Alt+N
            </button>
          </div>
        </form>
      </div>
      <div className="records-ledger">
      <p className="field-help">
        {kind === "transactions"
          ? "Same-day records follow their explicit order. Use Move earlier / later to correct it."
          : "Edit an observation to correct its date or value; existing dates are never overwritten implicitly."}
      </p>
      {kind === "transactions" && <div className="record-sort-controls"><label className="field">Sort records<select aria-label="Sort transactions" value={tableView.state.sort?.field ?? ""} onChange={event => event.target.value ? tableView.toggleSort(event.target.value) : tableView.resetSort()}><option value="">Default order</option>{definition.fields.filter(field => field.sortable !== false).map(field => <option key={field.id} value={field.id}>{field.label}</option>)}</select></label>{tableView.state.sort && <button type="button" onClick={() => tableView.toggleSort(tableView.state.sort!.field)}>Order: {tableView.state.sort.direction === "asc" ? "ascending" : "descending"}</button>}</div>}
      {kind === "transactions" && <button type="button" className="column-toggle" aria-pressed={moreColumns} onClick={() => setMoreColumns(!moreColumns)}>{moreColumns ? "Fewer columns" : "More columns"}</button>}
      {loaded && <TableControls definition={definition} view={tableView} />}
      {kind === "transactions" && tableView.active && <p className="field-help">Reset filters and restore default order to change transaction sequence.</p>}
      {records.length ? (
        <div className="table-scroll">
          <table className={"saved-table saved-" + kind} aria-label={"Saved " + kind}>
            <thead>
              <tr>
                <SortHeader field={definition.fields.find(field => field.id === "date")!} view={tableView}>Date</SortHeader>
                {kind !== "prices" && <SortHeader field={definition.fields.find(field => field.id === "accountId")!} view={tableView}>Account</SortHeader>}
                {kind !== "cash" && <SortHeader field={definition.fields.find(field => field.id === "instrumentId")!} view={tableView}>Instrument</SortHeader>}
                {kind === "transactions" && (
                  <>
                    <SortHeader field={definition.fields.find(field => field.id === "withinDayOrder")!} view={tableView}>Order</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "action")!} view={tableView}>Action</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "quantity")!} view={tableView}>Quantity / nominal</SortHeader>
                  </>
                )}
                <SortHeader field={definition.fields.find(field => field.id === (kind === "cash" ? "balance" : "quote"))!} view={tableView}>{kind === "cash" ? "Balance" : "Quote"}</SortHeader>
                {kind === "transactions" && (
                  <>
                    <SortHeader field={definition.fields.find(field => field.id === "fee")!} view={tableView}>Fee</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "actualTotal")!} view={tableView}>Amount</SortHeader>
                    <SortHeader field={definition.fields.find(field => field.id === "transactionRef")!} view={tableView}>Transaction reference</SortHeader>
                  </>
                )}
                {kind === "transactions" && <th>Cash adjustment</th>}
                <th className="row-action-cell">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tableView.rows.map((row) => (
                <tr key={keyFor(row)} className={editing && keyFor(editing) === keyFor(row) ? "selected-record" : undefined}>
                  <td data-label="Date">{displayDate(row.date)}</td>
                  {"accountId" in row && (
                    <td className="record-name" data-label="Account">
                      {accounts.find((a) => a.id === row.accountId)?.name}
                    </td>
                  )}
                  {"instrumentId" in row && (
                    <td className="record-name" data-label="Instrument">
                      <strong>{instruments.find((i) => i.id === row.instrumentId)?.name}</strong>
                      {"accountId" in row && <small className="transaction-context">{displayDate(row.date)} · {accounts.find(a => a.id === row.accountId)?.name}</small>}
                    </td>
                  )}
                  {"action" in row && (
                    <>
                      <td className="desktop-numeric" data-label="Order">{row.withinDayOrder}</td>
                      <td data-label="Action"><span className={"trade-kind trade-" + row.action}>{row.action}</span></td>
                      <td className="numeric" data-label="Quantity / nominal">{formatExactNumber(row.quantity)}</td>
                    </>
                  )}
                  <td className="numeric" data-label={kind === "cash" ? "Balance" : "Quote"}>
                    {"action" in row ? formatExactNumber(row.quote) : formatNumber("balance" in row ? row.balance : row.quote)}
                  </td>
                  {"fee" in row && (
                    <>
                      <td className="numeric" data-label="Fee">{formatNumber(row.fee)}</td>
                      <td className="numeric transaction-amount" data-label="Amount">
                        <span>{formatNumber(effectiveSettlement(row, instruments))}</span>
                        <small>{row.actualTotal == null ? "Trade value before fees" : "Actual settlement total"}</small>
                      </td>
                      <td data-label="Reference">{row.transactionRef ?? ""}</td>
                    </>
                  )}
                  {"action" in row && <td data-label="Cash adjustment">{row.cashAdjustment ? "Enabled" : "None"}</td>}
                  <td className="row-action-cell">
                    <div className="row-actions">
                      <button disabled={readOnly} onClick={(e) => edit(row, e.currentTarget)}>Edit</button>
                      {readOnly && "action" in row && row.action !== "buy" &&
                        <button type="button" onClick={() => viewEstimate(row)}>View estimate</button>}
                      {kind === "transactions" ? <details className="row-more"><summary>More<span className="sr-only"> record actions</span></summary><div className="row-more-actions">
                      {!readOnly && "action" in row && row.action !== "buy" &&
                        <button type="button" onClick={() => viewEstimate(row)}>View estimate</button>}
                      <button className="danger-action" disabled={readOnly} onClick={() => void remove(row)}>Delete</button>
                      {"action" in row && (
                        <>
                          <button
                            onClick={() => void move(row, -1)}
                            disabled={readOnly || tableView.active}
                            aria-label="Move earlier"
                          >
                            Earlier
                          </button>
                          <button
                            onClick={() => void move(row, 1)}
                            disabled={readOnly || tableView.active}
                            aria-label="Move later"
                          >
                            Later
                          </button>
                        </>
                      )}
                      </div></details> : <button className="danger-action" disabled={readOnly} onClick={() => void remove(row)}>Delete</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">
          No {kind === "cash" ? "cash snapshots" : kind} recorded yet. Enter
          your first historical row above.
        </p>
      )}
      </div></div></div>
    </section>
  );
}
