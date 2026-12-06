import { appLabel } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { DateInput } from "./DateInput.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  Account,
  Instrument,
  EntryKind,
  EntryRow,
  BatchPreview,
  RowError,
  SavedBatch,
  Transaction,
} from "@financial-life/domain/contracts";
import { parsePaste, resolvePaste, pasteFields } from "@financial-life/domain/paste";
import type { RawPasteRow } from "@financial-life/domain/paste";
import { Picker } from "./Picker.tsx";
import { write, RequestError, displayField as formatPreviewField } from "./api.ts";
export function Paste({
  kind,
  context,
  accounts,
  instruments,
  onSaved,
  onPendingChange,
  onClose,
}: {
  kind: EntryKind;
  context: Record<string, string>;
  accounts: Account[];
  instruments: Instrument[];
  onSaved: () => void;
  onPendingChange?: (pending: boolean) => void;
  onClose: () => void;
}) {
 const { language: appLanguage, t: appText } = useAppLanguage();
 const displayField = (field: string, value: string | boolean | null | undefined) => formatPreviewField(field, value, appLanguage);
 const readOnly=useFinancialReadOnly();
  const [text, setText] = useState(""),
    [raw, setRaw] = useState<RawPasteRow[]>([]),
    [preview, setPreview] = useState<BatchPreview | null>(null),
    [serverErrors, setServerErrors] = useState<RowError[]>([]),
    [ack, setAck] = useState<string[]>([]),
    [reviewed, setReviewed] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [reset, setReset] = useState(0);
  const panel = useRef<HTMLElement>(null),
    textarea = useRef<HTMLTextAreaElement>(null),
    saving = useRef(false),
    version = useRef(0);
  useEffect(() => {
    textarea.current?.focus();
  }, []);
  const resolutionContext = {
    accounts,
    instruments,
    selectedAccountId: context.accountId,
    selectedInstrumentId: context.instrumentId,
  };
  const resolved = resolvePaste(raw, resolutionContext),
    errors = [...resolved.errors, ...serverErrors];
  const rows = resolved.rows
      .map((r) => r.value)
      .filter((r): r is EntryRow => r !== null),
    fingerprint = JSON.stringify(rows);
  const duplicates = preview?.duplicates ?? [];
  const canSave =
    raw.length > 0 &&
    !errors.length &&
    reviewed === fingerprint &&
    duplicates.every((d) => ack.includes(d.key));
  const labels: Record<string, string> = {
    date: "Date",
    accountId: "Account",
    instrumentId: "Instrument",
    action: "Action",
    quantity: "Quantity or nominal amount",
    quote: "Quote",
    fee: "Fee",
    actualTotal: "Actual total",
    note: "Note",
    balance: "Balance",
  };
  function invalidate() {
    version.current++;
    setPreview(null);
    setReviewed("");
    setAck([]);
    setServerErrors([]);
    setStatus("");
  }
  function editCell(index: number, field: string, value: string) {
    invalidate();
    setRaw((rows) =>
      rows.map((row, i) =>
        i === index ? { ...row, cells: { ...row.cells, [field]: value } } : row,
      ),
    );
  }
  const [focusTarget, setFocusTarget] = useState<RowError | null>(null);
  const focusError = (error: RowError) => setFocusTarget({ ...error });
  useLayoutEffect(() => {
    if (!focusTarget) return;
    const row = panel.current?.querySelector<HTMLElement>(
      `[data-paste-row="${focusTarget.row}"]`,
    );
    const cell = Array.from(row?.querySelectorAll<HTMLElement>("[data-paste-field]") ?? [])
      .find(element => element.dataset.pasteField === focusTarget.field);
    const field = cell?.querySelector<HTMLElement>("input,select");
    (
      field ??
      row?.querySelector<HTMLElement>("input,select") ??
      textarea.current
    )?.focus();
  }, [focusTarget]);
  async function review(next = raw) {
    if (saving.current) return;
    const result = resolvePaste(next, resolutionContext);
    setServerErrors([]);
    setAck([]);
    setPreview(null);
    setReviewed("");
    if (result.errors.length) {
      focusError(result.errors[0]);
      return;
    }
    if (!next.length) {
      setServerErrors([{ message: "Paste at least one row." }]);
      return;
    }
    const currentVersion = version.current;
    const values = result.rows.map((r) => r.value!);
    saving.current = true;
    setBusy(true);
    try {
      const response = await write<BatchPreview>("/api/batches/preview", {
        kind,
        rows: values,
      });
      if (currentVersion === version.current) {
        setPreview(response);
        setServerErrors(response.errors);
        setReviewed(JSON.stringify(values));
        if (response.errors.length) focusError(response.errors[0]);
      }
    } catch (e) {
      if (currentVersion === version.current)
        setServerErrors(
          e instanceof RequestError
            ? e.errors
            : [{ message: (e as Error).message }],
        );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function parse() {
    if (saving.current) return;
    invalidate();
    const rows = parsePaste(kind, text);
    setRaw(rows);
    setReset((n) => n + 1);
    void review(rows);
  }
  async function save() {
    if (saving.current || !canSave) return;
    saving.current = true;
    setBusy(true);
    setStatus("");
    onPendingChange?.(true);
    try {
      const response = await write<SavedBatch>("/api/batches", {
        kind,
        rows,
        acknowledgedDuplicateKeys: ack,
      });
      setRaw([]);
      setText("");
      setPreview(null);
      setServerErrors([]);
      setReviewed("");
      setAck([]);
      setStatus(
        `Saved ${response.records.length} records. Ready for another batch.`,
      );
      version.current++;
      onSaved();
      focusError({ message: "" });
    } catch (e) {
      const errors =
        e instanceof RequestError
          ? e.errors
          : [{ message: (e as Error).message }];
      setServerErrors(errors);
      setReviewed("");
      setAck([]);
      if (errors.length) focusError(errors[0]);
    } finally {
      saving.current = false;
      setBusy(false);
      onPendingChange?.(false);
    }
  }
  return (
    <section ref={panel} className="paste-panel" aria-label={appText("spreadsheetPaste")}>
      <div className="section-heading">
        <div>
          <h2>{appText("paste")} {kind === "cash" ? appText("cashSnapshots_9a40ec4") : kind}</h2>
          <p>{appText("reviewEveryNormalizedRowBeforeSavingOneInvalid")}</p>
        </div>
        <button
          onClick={() => {
            if (
              (!text && !raw.length) ||
              confirm("Discard this unsaved paste draft?")
            )
              onClose();
          }}
          disabled={busy}
        >{appText("closePastePreview")}</button>
      </div>
      <label className="paste-source">{appText("spreadsheetRows")}<textarea
          ref={textarea}
          rows={4}
          value={text}
          placeholder={appText("pasteTabSeparatedRowsFromYourSpreadsheet")}
          onChange={(e) => {
            setText(e.target.value);
            setRaw([]);
            invalidate();
          }}
        />
      </label>
      <p className="field-help">{appText("columnsValue1DatesAcceptDdMmYyyyOr", { value1: pasteFields[kind].map((field) => appLabel(appText, labels[field])).join(" · ") })}</p>
      <button onClick={parse} disabled={readOnly || busy}>{appText("previewRows")}</button>
      {raw.length > 0 && (
        <>
          <p className="field-help">{appText("correctCellsBelowThenReviewChangesForA")}</p>
          <div className="table-scroll">
            <table aria-label={appText("pastePreview")}>
              <thead>
                <tr>
                  <th>{appText("row")}</th>
                  {pasteFields[kind].map((field) => (
                    <th key={field}>{appLabel(appText, labels[field])}</th>
                  ))}
                  <th>{appText("normalizedValuesOrder")}</th>
                </tr>
              </thead>
              <tbody>
                {raw.map((row, index) => (
                  <tr key={row.row} data-paste-row={row.row}>
                    <td>{row.row}</td>
                    {pasteFields[kind].map((field) => (
                      <td key={field} data-paste-field={field}>
                        {field === "accountId" || field === "instrumentId" ? (
                          <Picker
                            key={reset + "-" + field}
                            label={appText("rowRowField", { row: row.row, field: appLabel(appText, labels[field]) })}
                            destination={field === "accountId" ? "Accounts" : "Instruments"}
                            initialText={row.cells[field]}
                            valueId={resolved.rows[index]?.draft[field] ?? ""}
                            options={
                              field === "accountId"
                                ? accounts.map((a) => ({
                                    ...a,
                                    detail: a.institution,
                                  }))
                                : instruments.map((i) => ({
                                    ...i,
                                    detail: i.assetType,
                                  }))
                            }
                            onQueryChange={(value) =>
                              editCell(index, field, value)
                            }
                            onChange={(id) => {
                              if (id) editCell(index, field, id);
                            }}
                            invalid={errors.some(
                              (e) => e.row === row.row && e.field === field,
                            )}
                          />
                        ) : field === "date" ? (
                          <DateInput label={appText("rowRowDate", { row: row.row })} value={row.cells.date} allowISO
                            aria-invalid={errors.some(error => error.row === row.row && error.field === "date")}
                            onChange={value => editCell(index, "date", value)}
                            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void review(); } }} />
                        ) : (
                          <input
                            aria-label={appText("rowRowField", { row: row.row, field: appLabel(appText, labels[field]) })}
                            aria-invalid={errors.some(
                              (e) => e.row === row.row && e.field === field,
                            )}
                            value={row.cells[field]}
                            onChange={(e) =>
                              editCell(index, field, e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void review();
                              }
                            }}
                          />
                        )}
                      </td>
                    ))}
                    <td className="normalized">
                      {resolved.rows[index]?.value ? (
                        <>
                          {Object.entries(resolved.rows[index].value!)
                            .filter(
                              ([key]) =>
                                !["accountId", "instrumentId", "note"].includes(
                                  key,
                                ),
                            )
                            .map(([key, value]) => (
                              <small key={key}>
                                {appLabel(appText, labels[key] ?? key)}: {displayField(key, value) ?? "—"}
                              </small>
                            ))}
                          {kind === "transactions" && preview && (
                            <small>{appText("withinDayOrder")}{" "}
                              {
                                (preview.rows[index] as Transaction)
                                  ?.withinDayOrder
                              }
                            </small>
                          )}
                        </>
                      ) : (
                        <small>{appText("resolveTheHighlightedRowErrors")}</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {duplicates.length > 0 && (
            <div className="duplicate-review">
              <h3>{appText("potentialDuplicateTransactions")}</h3>
              <p>{appText("retainEachLegitimateDuplicateExplicitlyChangingARow")}</p>
              {duplicates.map((d) => (
                <label className="checkbox" key={d.key}>
                  <input
                    type="checkbox"
                    checked={ack.includes(d.key)}
                    onChange={(e) =>
                      setAck((keys) =>
                        e.target.checked
                          ? [...keys, d.key]
                          : keys.filter((key) => key !== d.key),
                      )
                    }
                  />{appText("keepDuplicateInvolvingRows")}{d.rows.join(", ")}
                  {d.existingIds.length
                    ? " and existing records " + d.existingIds.join(", ")
                    : ""}
                </label>
              ))}
            </div>
          )}
          <div className="form-actions">
            <button onClick={() => void review()} disabled={readOnly || busy}>{appText("reviewChanges")}</button>
            <button
              className="primary"
              onClick={() => void save()}
              disabled={readOnly || busy || !canSave}
            >
              {busy ? appText("working") : appText("saveBatch")}
            </button>
            <span>
              {reviewed === fingerprint && !errors.length
                ? appText("validatedAgainstCurrentRecordsSavingRevalidatesAgain")
                : appText("reviewRequiredBeforeSaving")}
            </span>
          </div>
        </>
      )}
      {errors.length > 0 && (
        <div className="error-list" role="alert" data-testid="paste-errors">
          {errors.map((error, index) => (
            <p key={index}>
              <button className="text-button" onClick={() => focusError(error)}>
                {error.row ? "Row " + error.row + " · " : ""}
                {error.field ? appLabel(appText, labels[error.field] ?? error.field) + ": " : ""}
                {error.message}
              </button>
            </p>
          ))}
        </div>
      )}
      <p role="status" className="success" data-testid="paste-status">
        {status}
      </p>
    </section>
  );
}
