import { useEffect, useRef, useState } from "react";
import type { Account, Instrument, OpeningPosition } from "@financial-life/domain/contracts";
import { displayDate, parseDate, parseDecimal } from "@financial-life/domain/input";
import { errorText, formatExactDecimal } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { DateInput } from "./DateInput.tsx";
import { RecordSection } from "./RecordSection.tsx";
import { RequestError, request, write } from "./api.ts";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { useRecordEditor } from "./useRecordEditor.ts";

const positionsPath = "/api/opening-positions";

type Props = {
  active: boolean;
  revision: number;
  accounts: Account[];
  instruments: Instrument[];
  onSaved: () => void;
  onPendingChange: (pending: boolean) => void;
  onImport: () => void;
};

export function OpeningPositions({ active, revision, accounts, instruments, onSaved, onPendingChange, onImport }: Props) {
  const { language, t } = useAppLanguage();
  const readOnly = useFinancialReadOnly();
  const editor = useRecordEditor({ ready: active, empty: false });
  const [positions, setPositions] = useState<OpeningPosition[]>([]);
  const [draft, setDraft] = useState<OpeningPosition>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [editError, setEditError] = useState("");
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const errorSummary = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    request<OpeningPosition[]>(positionsPath, { signal: controller.signal }).then(rows => {
      if (!controller.signal.aborted) setPositions(rows);
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError((error as Error).message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [active, revision, retry]);

  useEffect(() => {
    if (editError) errorSummary.current?.focus();
  }, [editError]);

  const accountNames = new Map(accounts.map(account => [account.id, account.name]));
  const instrumentNames = new Map(instruments.map(instrument => [instrument.id, instrument.name]));

  function closeEditor() {
    editor.close();
    setDraft(undefined);
    setEditError("");
  }

  async function change(position: OpeningPosition, method: "PATCH" | "DELETE") {
    if (readOnly || saving.current) return;
    saving.current = true;
    onPendingChange(true);
    setStatus("");
    setEditError("");
    try {
      const body = method === "DELETE" ? undefined : {
        date: parseDate(position.date, true),
        quantity: parseDecimal(position.quantity),
        remainingCost: parseDecimal(position.remainingCost),
        sourceReference: position.sourceReference.trim(),
      };
      const path = [positionsPath, encodeURIComponent(position.accountId), encodeURIComponent(position.instrumentId)].join("/");
      await write(path, body, method);
      closeEditor();
      setStatus(t(method === "PATCH" ? "openingPositionSaved" : "openingPositionDeleted"));
      onSaved();
    } catch (error) {
      setEditError(error instanceof RequestError
        ? error.errors.map(issue => errorText(language, t, issue)).join(" ")
        : (error as Error).message);
    } finally {
      saving.current = false;
      onPendingChange(false);
    }
  }

  return <section>
    <h1>{t("openingPositions")}</h1>
    <p>{t("openingPositionsHelp")}</p>
    <RecordSection heading={<h2>{t("openingSavedPositions")}</h2>}
      actions={<button ref={editor.toggleRef} type="button" onClick={onImport}>{t("csvImport")}</button>}
      messages={<>
        {status && <p className="success" role="status">{status}</p>}
        {loadError && <p className="error-list" role="alert">{loadError} <button type="button" onClick={() => setRetry(value => value + 1)}>{t("retry")}</button></p>}
        {editError && <p ref={errorSummary} className="error-list" role="alert" tabIndex={-1}>{editError}</p>}
      </>}
      editor={<div ref={editor.panelRef} id="opening-position-editor" hidden={!editor.isOpen || !draft} className="record-editor record-editor-panel">
        {draft && <>
          <h3>{t("openingEditPosition")}</h3>
          <p>{instrumentNames.get(draft.instrumentId) ?? draft.instrumentId} ({accountNames.get(draft.accountId) ?? draft.accountId})</p>
          <form className="stack-form" onKeyDown={event => {
            if (event.key === "Escape") closeEditor();
          }} onSubmit={event => { event.preventDefault(); void change(draft, "PATCH"); }}>
            <label>{t("brokerOpeningDate")}
              <DateInput label={t("brokerOpeningDate")} name="date" required allowISO value={draft.date}
                onChange={date => setDraft({ ...draft, date })} />
            </label>
            <label>{t("brokerQuantity")}
              <input inputMode="decimal" required value={draft.quantity} onChange={event => setDraft({ ...draft, quantity: event.target.value })} />
            </label>
            <label>{t("brokerRemainingCostEur")}
              <input inputMode="decimal" required value={draft.remainingCost} onChange={event => setDraft({ ...draft, remainingCost: event.target.value })} />
            </label>
            <label>{t("openingSourceReference")}
              <input required maxLength={500} value={draft.sourceReference}
                onChange={event => setDraft({ ...draft, sourceReference: event.target.value })} />
            </label>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={readOnly}>{t("openingSavePosition")}</button>
              <button type="button" onClick={closeEditor}>{t("cancel")}</button>
            </div>
          </form>
        </>}
      </div>}>
      {loading ? <p role="status">{t("loadingSavedData")}</p> : loadError ? null : positions.length === 0
        ? <p className="empty">{t("openingPositionsEmpty")}</p>
        : <DataTable cards aria-label={t("openingPositions")}>
          <thead><tr>
            <th scope="col">{t("instrument")}</th>
            <th scope="col">{t("account")}</th>
            <th scope="col">{t("brokerOpeningDate")}</th>
            <th scope="col" className="numeric">{t("brokerQuantity")}</th>
            <th scope="col" className="numeric">{t("brokerRemainingCostEur")}</th>
            <th scope="col">{t("openingSourceReference")}</th>
            <th scope="col">{t("actions")}</th>
          </tr></thead>
          <tbody>{positions.map(position => {
            const instrument = instrumentNames.get(position.instrumentId) ?? position.instrumentId;
            const account = accountNames.get(position.accountId) ?? position.accountId;
            const selected = draft?.accountId === position.accountId && draft.instrumentId === position.instrumentId;
            return <tr key={JSON.stringify([position.accountId, position.instrumentId])} className={selected ? "selected-record" : undefined}>
              <th scope="row" data-label={t("instrument")}>{instrument}</th>
              <td data-label={t("account")}>{account}</td>
              <td data-label={t("brokerOpeningDate")}><time dateTime={position.date}>{displayDate(position.date)}</time></td>
              <td className="numeric" data-label={t("brokerQuantity")}>{formatExactDecimal(language, position.quantity)}</td>
              <td className="numeric" data-label={t("brokerRemainingCostEur")}>{formatExactDecimal(language, position.remainingCost, 2)}</td>
              <td data-label={t("openingSourceReference")}>{position.sourceReference}</td>
              <td className="row-action-cell"><div className="row-actions">
                <button type="button" disabled={readOnly} aria-controls="opening-position-editor" aria-expanded={selected}
                  onClick={event => {
                    setDraft({ ...position, date: displayDate(position.date) });
                    setEditError("");
                    setStatus("");
                    editor.show(event.currentTarget, "date");
                  }}>{t("openingEditPosition")}</button>
                <button type="button" disabled={readOnly} className="danger-action" onClick={() => {
                  if (confirm(t("openingDeleteQuestion", { instrument, account }))) void change(position, "DELETE");
                }}>{t("openingDeletePosition")}</button>
              </div></td>
            </tr>;
          })}</tbody>
        </DataTable>}
    </RecordSection>
  </section>;
}
