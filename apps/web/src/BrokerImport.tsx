import { useEffect, useRef, useState } from "react";
import {
  brokerCsvDateFormats, brokerCsvDelimiters, brokerCsvFieldsByKind, brokerCsvRequiredFields,
  brokerImportKinds, brokerRowBlocksSave, normalizeBrokerCsvLabel, validateCustomBrokerFormat,
} from "@financial-life/domain/broker-import";
import type {
  BrokerCommitRequest, BrokerCsvDelimiter, BrokerCsvField, BrokerCsvInspection, BrokerFormatNotes, BrokerImportCounts,
  BrokerImportKind, BrokerImportPreview, BrokerImportRequest, BrokerInstrumentDecision, BrokerQuoteReview,
  BrokerReviewRow, CustomBrokerFormat, SavedBrokerFormat,
} from "@financial-life/domain/broker-import";
import { assetTypes } from "@financial-life/domain/contracts";
import type { Account, Action, AssetType, Instrument, Quotation, RowError } from "@financial-life/domain/contracts";
import type { ImportResult } from "@financial-life/domain/imports";
import { displayDate, parseDate, parseDecimal } from "@financial-life/domain/input";
import { appLabel, errorText, formatExactDecimal, type MessageKey } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { DateInput } from "./DateInput.tsx";
import { RequestError, request, write } from "./api.ts";
import { useFinancialReadOnly } from "./financial-access.tsx";

const formatsPath = "/api/import-formats";
const directaNotes: BrokerFormatNotes = {
  en: 'Login into Directa, "Libera" mode, go to "Wallet", then select "Total". Click on the download button (Spreadsheet icon) and select "Export as CSV"',
  it: 'Accedi a Directa, modalità "Libera", apri la sezione "Portafoglio" e seleziona "Totale". Fai click sul bottone di download (icona Excel) e seleziona "Esporta come CSV"',
};
const kinds = { instruments: "instruments", openingPositions: "openingPositions", transactions: "transactions" } as const;
const fieldLabels = {
  isin: "brokerIsin", ticker: "brokerTicker", name: "name", assetType: "assetType", quotation: "quotation",
  currency: "brokerCurrency", date: "date", quantity: "brokerQuantity", remainingCost: "brokerRemainingCost",
  quote: "quote", action: "action", fee: "fee", actualTotal: "brokerActualTotal", note: "brokerNote", transactionRef: "brokerTransactionRef",
} satisfies Record<BrokerCsvField, MessageKey>;
const delimiterLabels = { ",": "brokerDelimiterComma", ";": "brokerDelimiterSemicolon", "\t": "brokerDelimiterTab" } as const;
const actions = ["buy", "sell", "redemption"] as const;

type Dialect = Pick<CustomBrokerFormat, "delimiter" | "headerRow">;
type Decisions = Pick<BrokerImportRequest, "instruments" | "duplicates" | "quotes" | "excludedRows" | "remainingCosts">;
type Review = { request: BrokerImportRequest; preview: BrokerImportPreview };
type Source = { csv: string; name: string };
type BrokerImportResult = ImportResult & { counts: BrokerImportCounts };
export type BrokerImportDestination = "openingPositions" | "instruments" | "transactions";
export type BrokerImportReceipt = {
  date: string;
  counts: BrokerImportCounts;
  skipped: number;
  followUp: number;
};

function columnChoices(inspection: BrokerCsvInspection, mapping: CustomBrokerFormat["columns"]): CustomBrokerFormat["columns"] {
  return Object.fromEntries(Object.entries(mapping).flatMap(([field, source]) => {
    const matches = inspection.headers.filter(header => normalizeBrokerCsvLabel(header) === normalizeBrokerCsvLabel(source));
    return matches.length === 1 ? [[field, matches[0]]] : [];
  }));
}

function mappingFor(inspection: BrokerCsvInspection, existing?: CustomBrokerFormat): CustomBrokerFormat {
  return {
    ...existing,
    kind: existing?.kind ?? "instruments",
    delimiter: inspection.delimiter,
    headerRow: inspection.headerRow,
    headerSignature: inspection.headerSignature,
    dateFormat: existing?.dateFormat ?? "YYYY-MM-DD",
    decimalSeparator: existing?.decimalSeparator ?? ".",
    columns: columnChoices(inspection, existing?.columns ?? {}),
  };
}

function sameHeaders(a: string[], b: string[]) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function ImportNotesFields({ notes, onChange, disabled }: {
  notes: BrokerFormatNotes; onChange: (notes: BrokerFormatNotes) => void; disabled: boolean;
}) {
  const { t } = useAppLanguage();
  return <>
    <label className="field">{t("brokerNotesEnglish")}
      <textarea rows={3} value={notes.en} required={!!notes.it?.trim()} disabled={disabled}
        onChange={event => onChange({ ...notes, en: event.target.value })} />
    </label>
    <label className="field">{t("brokerNotesItalian")}
      <textarea rows={3} value={notes.it ?? ""} disabled={disabled}
        onChange={event => onChange({ ...notes, it: event.target.value })} />
    </label>
  </>;
}

function DialectFields({ dialect, onChange, onRead, disabled }: {
  dialect: Dialect; onChange: (dialect: Dialect) => void; onRead: () => void; disabled: boolean;
}) {
  const { t } = useAppLanguage();
  return <div className="form-actions flush-actions broker-fields">
    <label className="field">{t("brokerDelimiter")}
      <select value={dialect.delimiter} disabled={disabled}
        onChange={event => onChange({ ...dialect, delimiter: event.target.value as BrokerCsvDelimiter })}>
        {brokerCsvDelimiters.map(delimiter => <option value={delimiter} key={delimiter}>{t(delimiterLabels[delimiter])}</option>)}
      </select>
    </label>
    <label className="field field-short">{t("brokerHeaderRow")}
      <input type="number" min={1} step={1} value={dialect.headerRow || ""} disabled={disabled}
        onChange={event => onChange({ ...dialect, headerRow: Number(event.target.value) })} />
    </label>
    <button type="button" disabled={disabled || !Number.isSafeInteger(dialect.headerRow) || dialect.headerRow < 1} onClick={onRead}>{t("brokerReadColumns")}</button>
  </div>;
}

function FormatMapping({ format, inspection, onChange, disabled }: {
  format: CustomBrokerFormat; inspection: BrokerCsvInspection; onChange: (format: CustomBrokerFormat) => void; disabled: boolean;
}) {
  const { t } = useAppLanguage();
  const [extraLabel, setExtraLabel] = useState("");
  const [extraLabels, setExtraLabels] = useState<string[]>([]);

  const actionColumn = format.columns.action ? inspection.headers.indexOf(format.columns.action) : -1;
  const actionLabels = [...new Set([
    ...(actionColumn < 0 ? [] : inspection.samples.map(row => row[actionColumn] ?? "")),
    ...Object.keys(format.actionLabels ?? {}),
    ...extraLabels,
  ].map(normalizeBrokerCsvLabel).filter(Boolean))];

  function setKind(kind: BrokerImportKind) {
    const available: readonly BrokerCsvField[] = brokerCsvFieldsByKind[kind];
    const columns = Object.fromEntries(Object.entries(format.columns).filter(([field]) => available.includes(field as BrokerCsvField)));
    onChange({ ...format, kind, columns, actionLabels: kind === "transactions" ? format.actionLabels : undefined });
  }

  return <>
    <div className="form-actions flush-actions broker-fields">
      <label className="field">{t("brokerRecordType")}
        <select value={format.kind} disabled={disabled} onChange={event => setKind(event.target.value as BrokerImportKind)}>
          {brokerImportKinds.map(kind => <option key={kind} value={kind}>{t(kinds[kind])}</option>)}
        </select>
      </label>
      {format.kind !== "instruments" && <label className="field">{t("brokerDateFormat")}
        <select value={format.dateFormat} disabled={disabled}
          onChange={event => onChange({ ...format, dateFormat: event.target.value as CustomBrokerFormat["dateFormat"] })}>
          {brokerCsvDateFormats.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>}
      {format.kind !== "instruments" && <label className="field">{t("brokerDecimalSeparator")}
        <select value={format.decimalSeparator} disabled={disabled}
          onChange={event => onChange({ ...format, decimalSeparator: event.target.value as CustomBrokerFormat["decimalSeparator"] })}>
          <option value=".">1.23</option><option value=",">1,23</option>
        </select>
      </label>}
    </div>
    <h3>{t("brokerCsvMapping")}</h3>
    <p className="field-help">{t("brokerCsvMapHelp")}</p>
    <DataTable aria-label={t("brokerCsvMapping")}>
      <thead><tr><th scope="col">{t("column")}</th><th scope="col">{t("brokerSourceColumn")}</th><th scope="col">{t("brokerSamples")}</th></tr></thead>
      <tbody>{brokerCsvFieldsByKind[format.kind].map(field => {
        const label = t(fieldLabels[field]);
        const column = format.columns[field] ?? "";
        const index = inspection.headers.indexOf(column);
        const examples = index < 0 ? [] : inspection.samples.map(row => row[index]).filter(Boolean).slice(0, 3);
        return <tr key={field}>
          <th scope="row">{label} {brokerCsvRequiredFields[format.kind].includes(field) && <small className="field-help">({t("required")})</small>}</th>
          <td><select aria-label={label} value={column} disabled={disabled} onChange={event => {
            const columns = { ...format.columns };
            if (event.target.value) columns[field] = event.target.value;
            else delete columns[field];
            onChange({ ...format, columns, actionLabels: field === "action" ? undefined : format.actionLabels });
          }}>
            <option value="">{t("choose")}</option>
            {inspection.headers.map((value, index) => value && <option key={index} value={value}>{value}</option>)}
          </select></td>
          <td>{examples.join(" · ")}</td>
        </tr>;
      })}</tbody>
    </DataTable>
    {format.kind === "transactions" && <>
      {format.columns.transactionRef && <p className="field-help">{t("brokerTransactionRefHelp")}</p>}
      {actionColumn >= 0 && <>
        <h3>{t("brokerMapActionLabel")}</h3>
        <div className="form-actions flush-actions broker-fields">
          {actionLabels.map(label => <label key={label} className="field">
            {t("brokerActionLabelFor", { label })}
            <select value={Object.hasOwn(format.actionLabels ?? {}, label) ? format.actionLabels?.[label] : actions.includes(label as Action) ? label : ""} disabled={disabled}
              onChange={event => {
                const next = new Map(Object.entries(format.actionLabels ?? {}));
                if (event.target.value) next.set(label, event.target.value as Action);
                else next.delete(label);
                onChange({ ...format, actionLabels: Object.fromEntries(next) });
              }}>
              <option value="">{t("choose")}</option>
              {actions.map(action => <option value={action} key={action}>{t(action)}</option>)}
            </select>
          </label>)}
          <label className="field">{t("brokerSourceActionLabel")}
            <input value={extraLabel} disabled={disabled} onChange={event => setExtraLabel(event.target.value)} />
          </label>
          <button type="button" disabled={disabled || !extraLabel.trim()} onClick={() => {
            setExtraLabels([...extraLabels, extraLabel]);
            setExtraLabel("");
          }}>{t("add")}</button>
        </div>
      </>}
    </>}
  </>;
}

type Props = {
  active: boolean;
  accounts: Account[];
  instruments: Instrument[];
  onSaved: () => void;
  onPendingChange?: (pending: boolean) => void;
  onOpen: (destination: BrokerImportDestination) => void;
  onNewImport: () => void;
  newBrokerAccountId: string;
  onCreateBroker: () => void;
  onCheckValue: (receipt: BrokerImportReceipt) => void;
};

export function BrokerImport({
  active, accounts, instruments, onSaved, onPendingChange, onOpen, onNewImport, newBrokerAccountId, onCreateBroker, onCheckValue,
}: Props) {
  const { language, t } = useAppLanguage();
  const readOnly = useFinancialReadOnly();
  const [formats, setFormats] = useState<SavedBrokerFormat[]>([]);
  const [formatsLoading, setFormatsLoading] = useState(true);
  const [formatsError, setFormatsError] = useState("");
  const [formatNotice, setFormatNotice] = useState("");
  const [formatReload, setFormatReload] = useState(0);
  const [manageId, setManageId] = useState("");
  const [manageName, setManageName] = useState("");
  const [manageNotes, setManageNotes] = useState<BrokerFormatNotes>({ en: "" });
  const [source, setSource] = useState<Source>();
  const [fileName, setFileName] = useState("");
  const [inspection, setInspection] = useState<BrokerCsvInspection>();
  const [detectedDirecta, setDetectedDirecta] = useState<BrokerCsvInspection>();
  const [dialect, setDialect] = useState<Dialect>({ delimiter: ",", headerRow: 1 });
  const [mapping, setMapping] = useState<CustomBrokerFormat>();
  const [formatId, setFormatId] = useState("custom");
  const [accountId, setAccountId] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [quoteDate, setQuoteDate] = useState("");
  const [decisions, setDecisions] = useState<Decisions>({});
  const [reviewed, setReviewed] = useState<Review>();
  const [reviewCurrent, setReviewCurrent] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [phase, setPhase] = useState<"format" | "review" | "saved">("format");
  const [busy, setBusy] = useState<"inspect" | "review" | "save" | "format">();
  const [error, setError] = useState("");
  const [result, setResult] = useState<BrokerImportResult>();
  const [newFormatName, setNewFormatName] = useState("");
  const [newFormatNotes, setNewFormatNotes] = useState<BrokerFormatNotes>({ en: "" });
  const [formatSaved, setFormatSaved] = useState(false);
  const generation = useRef(0);
  const identity = useRef<string>(undefined);
  const saving = useRef(false);
  const frozen = useRef<BrokerCommitRequest>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const focusFileInput = useRef(false);
  const errorSummary = useRef<HTMLDivElement>(null);
  const phaseHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!active) return;
    setFormatsLoading(true);
    const controller = new AbortController();
    request<SavedBrokerFormat[]>(formatsPath, { signal: controller.signal }).then(values => {
      if (!controller.signal.aborted) {
        setFormats(values);
        setFormatsError("");
      }
    }).catch(error => {
      if (!controller.signal.aborted) setFormatsError((error as Error).message);
    }).finally(() => {
      if (!controller.signal.aborted) setFormatsLoading(false);
    });
    return () => controller.abort();
  }, [active, formatReload]);

  useEffect(() => {
    if (active && error) errorSummary.current?.focus();
  }, [active, error]);

  useEffect(() => {
    if (phase !== "format") (errorSummary.current ?? phaseHeading.current)?.focus();
  }, [phase]);

  useEffect(() => {
    const input = fileInput.current;
    if (active && focusFileInput.current && input && !input.disabled) {
      focusFileInput.current = false;
      input.focus();
    }
  }, [active, phase, formatsLoading, readOnly, busy]);

  useEffect(() => {
    if (newBrokerAccountId) {
      setAccountId(newBrokerAccountId);
      resetChoices();
    }
  }, [newBrokerAccountId]);

  const selectedKind = formatId === "directa" ? "openingPositions" : mapping?.kind;
  const selectedSaved = formats.find(format => format.id === formatId);
  const managed = formats.find(format => format.id === manageId);
  const brokerAccounts = accounts.filter(account => account.kind === "broker");
  const canEdit = !readOnly && !busy && !frozen.current;
  const dialectChanged = inspection && (dialect.headerRow !== inspection.headerRow || dialect.delimiter !== inspection.delimiter);
  const primaryFormatLabel = formatId === "directa" ? t("brokerDirecta") : selectedSaved?.name ?? t("brokerNewFormat");
  const importNotes = [
    { id: "directa", name: t("brokerDirecta"), notes: directaNotes },
    ...formats.flatMap(({ id, name, notes }) => notes ? [{ id, name, notes }] : []),
  ];

  function describeError(cause: unknown) {
    if (cause instanceof RequestError) return cause.errors.map(issue => errorText(language, t, issue)).join(" ");
    return (cause as Error).message;
  }

  function resetChoices() {
    setDecisions({});
    setReviewed(undefined);
    setReviewCurrent(false);
    setError("");
  }

  function reset() {
    onNewImport();
    generation.current++;
    identity.current = undefined;
    frozen.current = null;
    setSource(undefined);
    setFileName("");
    setInspection(undefined);
    setDetectedDirecta(undefined);
    setMapping(undefined);
    setDialect({ delimiter: ",", headerRow: 1 });
    setFormatId("custom");
    setAccountId("");
    setOpeningDate("");
    setQuoteDate("");
    setPhase("format");
    setBusy(undefined);
    setResult(undefined);
    setNewFormatName("");
    setNewFormatNotes({ en: "" });
    setFormatSaved(false);
    setFormatNotice("");
    resetChoices();
    if (fileInput.current) fileInput.current.value = "";
  }

  async function inspect(uploaded: Source, options?: Dialect, template?: CustomBrokerFormat) {
    const current = ++generation.current;
    setBusy("inspect");
    setInspection(undefined);
    setError("");
    try {
      const first = await write<BrokerCsvInspection>("/api/imports/inspect", { csv: uploaded.csv, ...options });
      if (current !== generation.current) return;
      let selected = first;
      let format = template;
      if (!options) {
        let preset = "custom";
        setDetectedDirecta(first.directa ? first : undefined);
        const alternatives = new Map<string, Dialect>();
        for (const { format } of formats) {
          if (format.delimiter === first.delimiter && format.headerRow === first.headerRow) continue;
          alternatives.set(JSON.stringify([format.delimiter, format.headerRow]), { delimiter: format.delimiter, headerRow: format.headerRow });
        }
        const checked = await Promise.all([...alternatives.entries()].map(async ([key, dialect]) => {
          try {
            const result = await write<BrokerCsvInspection>("/api/imports/inspect", { csv: uploaded.csv, ...dialect });
            return [key, result] as const;
          } catch { return [key, undefined] as const; }
        }));
        if (current !== generation.current) return;
        const byDialect = new Map(checked);
        byDialect.set(JSON.stringify([first.delimiter, first.headerRow]), first);
        const matches = formats.flatMap(record => {
          const candidate = byDialect.get(JSON.stringify([record.format.delimiter, record.format.headerRow]));
          return candidate && sameHeaders(candidate.headerSignature, record.format.headerSignature) ? [{ record, candidate }] : [];
        });
        if (matches.length + Number(first.directa) > 1) preset = "";
        else if (first.directa) preset = "directa";
        else if (matches.length === 1) {
          preset = matches[0].record.id;
          format = matches[0].record.format;
          selected = matches[0].candidate;
        }
        setFormatId(preset);
        if (preset === "directa" && first.suggestedOpeningDate) setOpeningDate(displayDate(first.suggestedOpeningDate));
      }
      setInspection(selected);
      setDialect({ delimiter: selected.delimiter, headerRow: selected.headerRow });
      setMapping(mappingFor(selected, format));
    } catch (cause) {
      if (current === generation.current) setError(describeError(cause));
    } finally {
      if (current === generation.current) setBusy(undefined);
    }
  }

  async function upload(file?: File) {
    reset();
    if (!file) return;
    const current = generation.current;
    setFileName(file.name);
    setBusy("inspect");
    try {
      const csv = await file.text();
      if (current !== generation.current) return;
      const uploaded = { csv, name: file.name };
      setSource(uploaded);
      await inspect(uploaded);
    } catch {
      if (current !== generation.current) return;
      setError(t("brokerFileReadFailed"));
      setBusy(undefined);
    }
  }

  function selectFormat(id: string) {
    resetChoices();
    setFormatId(id);
    const saved = formats.find(format => format.id === id);
    if (!source || id === "") return;
    if (id === "directa") {
      if (detectedDirecta?.suggestedOpeningDate && !openingDate) setOpeningDate(displayDate(detectedDirecta.suggestedOpeningDate));
      return;
    }
    if (saved && inspection && saved.format.delimiter === inspection.delimiter && saved.format.headerRow === inspection.headerRow) {
      setMapping(mappingFor(inspection, saved.format));
      return;
    }
    if (!saved && inspection) {
      setMapping(mappingFor(inspection));
      return;
    }
    if (saved) {
      setDialect({ headerRow: saved.format.headerRow, delimiter: saved.format.delimiter });
      void inspect(source, { headerRow: saved.format.headerRow, delimiter: saved.format.delimiter }, saved.format);
    }
  }

  function updateMapping(value: CustomBrokerFormat) {
    setMapping(value);
    resetChoices();
  }

  function updateDates(date: string, field: "openingDate" | "quoteDate") {
    if (field === "openingDate") setOpeningDate(date);
    else setQuoteDate(date);
    setDecisions(previous => ({ ...previous, quotes: undefined }));
    setReviewCurrent(false);
    setError("");
  }

  async function review(next = decisions, refreshFilter = true) {
    if (readOnly || !source || !selectedKind || !formatId || busy || frozen.current) return;
    const current = ++generation.current;
    setReviewCurrent(false);
    setError("");
    setDecisions(next);
    setBusy("review");
    try {
      const format = formatId === "directa" ? "directa" : validateCustomBrokerFormat(mapping);
      if (selectedKind !== "instruments" && !accountId) throw new Error(t("brokerChooseAccount"));
      if (selectedKind === "openingPositions" && !openingDate.trim() && (format === "directa" || !format.columns.date)) {
        throw new Error(t("brokerChooseOpeningDate"));
      }
      const payload: BrokerImportRequest = {
        kind: "broker", csv: source.csv, fileName: source.name, format,
        ...(selectedKind !== "instruments" ? { accountId } : {}),
        ...(selectedKind === "openingPositions" && openingDate.trim() ? { openingDate: parseDate(openingDate, true) } : {}),
        ...(selectedKind === "openingPositions" && quoteDate.trim() ? { quoteDate: parseDate(quoteDate, true) } : {}),
        ...next,
      };
      const preview = await write<BrokerImportPreview>("/api/imports/preview", payload);
      if (current !== generation.current) return;
      setReviewed({ request: payload, preview });
      setReviewCurrent(true);
      if (refreshFilter) setAttentionOnly(preview.rows.some(row => rowNeedsAttention(row, next)));
      setPhase("review");
      if (preview.errors.length) setError(preview.errors.map(issue => describeIssue(issue)).join("\n"));
    } catch (cause) {
      if (current === generation.current) setError(describeError(cause));
    } finally {
      if (current === generation.current) setBusy(undefined);
    }
  }

  function describeIssue(issue: RowError) {
    const row = issue.row ? t("rowRow", { row: issue.row }) : "";
    const field = issue.field && issue.field in fieldLabels ? t(fieldLabels[issue.field as BrokerCsvField]) : issue.field;
    return row + (field ? field + " · " : "") + errorText(language, t, issue);
  }

  async function save() {
    if (readOnly || saving.current || busy || (!frozen.current && (!reviewCurrent || !reviewed?.preview.canSave))) return;
    identity.current ??= crypto.randomUUID();
    const commit = frozen.current ?? {
      ...reviewed!.request,
      reviewToken: reviewed!.preview.reviewToken,
      importId: identity.current,
    };
    frozen.current = commit;
    saving.current = true;
    setBusy("save");
    setError("");
    onPendingChange?.(true);
    try {
      const saved = await write<BrokerImportResult>("/api/imports", commit);
      frozen.current = null;
      setResult(saved);
      setPhase("saved");
      onSaved();
    } catch (cause) {
      if (cause instanceof RequestError && cause.code === "review_required") {
        frozen.current = null;
        setReviewCurrent(false);
        setError(t("brokerSaveStale"));
      } else setError(describeError(cause) + " " + t("brokerSaveRetry"));
    } finally {
      saving.current = false;
      setBusy(undefined);
      onPendingChange?.(false);
    }
  }

  async function changeFormat(method: "POST" | "PATCH" | "DELETE", id?: string, body?: {
    name?: string; format?: CustomBrokerFormat; notes?: BrokerFormatNotes | null;
  }) {
    if (!canEdit || saving.current) return;
    saving.current = true;
    setBusy("format");
    setFormatNotice("");
    setFormatsError("");
    onPendingChange?.(true);
    try {
      if (method === "DELETE") {
        await write(formatsPath + "/" + encodeURIComponent(id!), undefined, "DELETE");
        setFormats(existing => existing.filter(format => format.id !== id));
        setManageId("");
        setManageName("");
        setManageNotes({ en: "" });
        if (formatId === id) setFormatId("custom");
        setFormatNotice(t("brokerFormatRemoved"));
      } else {
        const path = id ? formatsPath + "/" + encodeURIComponent(id) : formatsPath;
        const saved = await write<SavedBrokerFormat>(path, body, method);
        setFormats(existing => id ? existing.map(format => format.id === id ? saved : format) : [...existing, saved]);
        setManageId(saved.id);
        setManageName(saved.name);
        setManageNotes(saved.notes ?? { en: "" });
        if (method === "POST") setFormatSaved(true);
        setFormatNotice(t("brokerFormatSaved"));
      }
    } catch (cause) {
      setFormatsError(describeError(cause));
    } finally {
      saving.current = false;
      setBusy(undefined);
      onPendingChange?.(false);
    }
  }

  function setManagement(id: string) {
    const format = formats.find(format => format.id === id);
    setManageId(id);
    setManageName(format?.name ?? "");
    setManageNotes(format?.notes ?? { en: "" });
    setFormatNotice("");
  }

  const heading = phase === "review" ? t("brokerReview") : phase === "saved" ? t("brokerImportResult") : "";
  const preview = reviewed?.preview;
  const followUp = phase === "saved" && preview
    ? preview.rows.filter(row => row.status !== "excluded" && rowNeedsFollowUp(row)).length : 0;
  const savedDate = phase === "saved" && reviewed && selectedKind !== "instruments" ? valuationDateForImport(reviewed) : undefined;
  const savedMappingMatches = selectedSaved && inspection &&
    sameHeaders(selectedSaved.format.headerSignature, inspection.headerSignature);
  const mappingEditor = <>
    <DialectFields dialect={dialect} onChange={value => {
      setDialect(value);
      resetChoices();
    }} onRead={() => {
      resetChoices();
      if (source) void inspect(source, dialect, mapping);
    }} disabled={!canEdit} />
    {mapping && inspection && !dialectChanged && <FormatMapping key={formatId} format={mapping} inspection={inspection} onChange={updateMapping} disabled={!canEdit} />}
    {mapping && selectedSaved && inspection && !dialectChanged && <div className="form-actions flush-actions">
      <button type="button" disabled={!canEdit} onClick={() => void changeFormat("PATCH", selectedSaved.id, { format: mapping })}>{t("brokerUpdateFormat")}</button>
    </div>}
  </>;
  return <div className="broker-import" hidden={!active}>
    {phase === "format" && <p>{t("brokerImportIntro")}</p>}
    {phase === "format" && <div className="form-actions flush-actions">
      <label className="field">{t("csvFile")}
        <input ref={fileInput} type="file" accept=".csv,text/csv" disabled={readOnly || formatsLoading || !!frozen.current || busy === "format"}
          onChange={event => void upload(event.target.files?.[0])} />
      </label>
      {fileName && <p className="field-help">{t("selectedFilename", { fileName })}</p>}
    </div>}
    {phase === "format" && <details className="column-guide">
      <summary>{t("brokerImportNotes")}</summary>
      <dl className="broker-import-notes">
        {importNotes.map(({ id, name, notes }) => {
          const noteLanguage = language === "it" && notes.it ? "it" : "en";
          return <div key={id}>
            <dt>{name}</dt>
            <dd lang={noteLanguage}>{notes[noteLanguage]}</dd>
          </div>;
        })}
      </dl>
    </details>}
    {busy && busy !== "format" && <p role="status">{t(busy === "inspect" ? "brokerInspecting" : busy === "review" ? "preparingTheImportPreview" : "savingTheReviewedImport")}</p>}
    {error && <div ref={errorSummary} className="error-list" role="alert" tabIndex={-1}>{error.split("\n").map((message, index) => <p key={index}>{message}</p>)}</div>}
    {heading && <h2 tabIndex={-1} ref={phaseHeading}>{heading}</h2>}
    {phase === "format" && source && <>
      <label className="field field-short">{t("brokerFormat")}
        <select disabled={!canEdit} value={formatId} onChange={event => selectFormat(event.target.value)}>
          <option value="" disabled>{t("choose")}</option>
          <option value="custom">{t("brokerNewFormat")}</option>
          {detectedDirecta && <option value="directa">{t("brokerDirecta")}</option>}
          {formats.map(format => <option value={format.id} key={format.id}>{format.name}</option>)}
        </select>
      </label>
      {formatId === "" && <p className="field-help">{t("brokerChooseFormat")}</p>}
      {formatId && formatId !== "directa" && (savedMappingMatches
        ? <details className="column-guide"><summary>{t("brokerEditMapping")}</summary>{mappingEditor}</details>
        : <>{selectedSaved && inspection && <p className="field-help">{t("brokerCheckSavedMapping")}</p>}{mappingEditor}</>)}
      {!!formatId && (formatId === "directa" || (inspection && !dialectChanged)) && <>
        {selectedKind !== "instruments" && <div className="form-actions flush-actions broker-fields">
          <label className="field">{t("brokerDestinationAccount")}
            <select id="broker-account" value={accountId} disabled={!canEdit} onChange={event => {
              setAccountId(event.target.value);
              resetChoices();
            }}>
              <option value="">{t("choose")}</option>
              {brokerAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </label>
          <button type="button" id="broker-add-account" disabled={!canEdit} onClick={onCreateBroker}>{t("brokerAddAccount")}</button>
          {selectedKind === "openingPositions" && <>
            <label className="field field-date">{t("brokerOpeningDate")}
              <DateInput label={t("brokerOpeningDate")} allowISO value={openingDate} disabled={!canEdit}
                onChange={value => updateDates(value, "openingDate")} aria-describedby="broker-opening-help" />
            </label>
            <label className="field field-date">{t("brokerQuoteDate")}
              <DateInput label={t("brokerQuoteDate")} allowISO value={quoteDate} disabled={!canEdit}
                onChange={value => updateDates(value, "quoteDate")} aria-describedby="broker-quote-help" />
            </label>
          </>}
        </div>}
        {selectedKind === "openingPositions" && <>
          <p id="broker-opening-help" className="field-help">{t("brokerOpeningDateHelp")} {formatId !== "directa" && mapping?.columns.date && t("brokerOpeningDateColumnHelp")}</p>
          <p id="broker-quote-help" className="field-help">{t("brokerQuoteDateHelp")}</p>
        </>}
        <div className="form-actions flush-actions">
          <button type="button" className="primary" disabled={!canEdit} onClick={() => void review()}>{t("preview")}</button>
        </div>
      </>}
    </>}
    {phase === "review" && preview && <>
      <dl className="broker-review-context">
        <div><dt>{t("brokerFormat")}</dt><dd>{primaryFormatLabel}</dd></div>
        {accountId && <div><dt>{t("brokerDestinationAccount")}</dt><dd>{brokerAccounts.find(account => account.id === accountId)?.name ?? accountId}</dd></div>}
        {openingDate && <div><dt>{t("brokerOpeningDate")}</dt><dd>{openingDate}</dd></div>}
        {quoteDate && <div><dt>{t("brokerQuoteDate")}</dt><dd>{quoteDate}</dd></div>}
      </dl>
      <p>{t("brokerPlannedCounts", preview.counts)} {t("brokerRowCounts", { rows: preview.rows.length, skipped: preview.skipped })}</p>
      {preview.rows.some(brokerRowBlocksSave) && <p className="error-list">
        {t("brokerRowsToResolve", { count: preview.rows.filter(brokerRowBlocksSave).length })}
      </p>}
      <div className="form-actions flush-actions">
        <button type="button" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(true)}>{t("brokerNeedsAttention")}</button>
        <button type="button" aria-pressed={!attentionOnly} onClick={() => setAttentionOnly(false)}>{t("brokerAllRows")}</button>
      </div>
      <ReviewRows preview={preview} instruments={instruments} attentionOnly={attentionOnly} disabled={!canEdit}
        decisions={decisions} onChange={next => void review(next, false)} />
      <div className="form-actions flush-actions">
        <button type="button" disabled={!!busy || !!frozen.current} onClick={() => { setError(""); setPhase("format"); }}>{t("brokerBackToFormat")}</button>
        {!reviewCurrent && <button type="button" disabled={!canEdit} onClick={() => void review()}>{t("brokerRefreshReview")}</button>}
        <button type="button" className="primary" disabled={readOnly || !!busy || (!frozen.current && (!reviewCurrent || !preview.canSave))}
          onClick={() => void save()}>{t(frozen.current ? "retrySave" : "brokerSaveReviewed")}</button>
      </div>
    </>}
    {phase === "saved" && result && <>
      <BrokerImportSummary counts={result.counts} skipped={result.skipped} followUp={followUp} />
      {preview && <ImportResultRows rows={preview.rows} />}
      {savedDate && <p>{t("brokerCheckValueHelp")}</p>}
      <div className="form-actions flush-actions">
        {savedDate && <button type="button" className="primary" onClick={() => onCheckValue({
          date: savedDate, counts: result.counts, skipped: result.skipped, followUp,
        })}>{t("brokerCheckValue", { date: displayDate(savedDate) })}</button>}
        {selectedKind && <button type="button" onClick={() => onOpen(selectedKind)}>{t({
          openingPositions: "brokerViewPositions", instruments: "brokerViewInstruments", transactions: "brokerViewTransactions",
        }[selectedKind] as MessageKey)}</button>}
        <button type="button" disabled={!canEdit} onClick={() => {
          focusFileInput.current = true;
          reset();
        }}>{t("brokerStartAnother")}</button>
      </div>
      {formatId === "custom" && mapping && !formatSaved && <form className="form-actions flush-actions broker-fields" onSubmit={event => {
        event.preventDefault();
        void changeFormat("POST", undefined, { name: newFormatName.trim(), format: mapping, notes: newFormatNotes });
      }}>
        <label className="field">{t("brokerFormatName")}<input value={newFormatName} required maxLength={100}
          onChange={event => setNewFormatName(event.target.value)} /></label>
        <ImportNotesFields notes={newFormatNotes} onChange={setNewFormatNotes} disabled={!canEdit} />
        <button type="submit" disabled={!canEdit || !newFormatName.trim()}>{t("brokerSaveFormat")}</button>
      </form>}
    </>}
    <details className="column-guide" hidden={phase === "review"} open={formatsError ? true : undefined}>
      <summary>{t("brokerFormats")}</summary>
      {formatsLoading && <p role="status">{t("loadingSavedData")}</p>}
      {formatsError && <p className="error-list" role="alert">{formatsError} <button type="button"
        onClick={() => { setFormatsLoading(true); setFormatReload(value => value + 1); }}>{t("retry")}</button></p>}
      {formatNotice && <p className="success" role="status">{formatNotice}</p>}
      {!formatsLoading && !formatsError && !formats.length && <p className="field-help">{t("brokerNoFormats")}</p>}
      {formats.length > 0 && <form className="form-actions flush-actions broker-fields" onSubmit={event => {
        event.preventDefault();
        if (managed && manageName.trim()) {
          void changeFormat("PATCH", managed.id, { name: manageName.trim(), notes: manageNotes });
        }
      }}>
        <label className="field">{t("brokerFormats")}<select value={manageId} disabled={!canEdit} onChange={event => setManagement(event.target.value)}>
          <option value="">{t("choose")}</option>
          {formats.map(format => <option key={format.id} value={format.id}>{format.name}</option>)}
        </select></label>
        {managed && <>
          <label className="field">{t("brokerSavedFormatName")}<input value={manageName} required maxLength={100} disabled={!canEdit}
            onChange={event => setManageName(event.target.value)} /></label>
          <ImportNotesFields notes={manageNotes} onChange={setManageNotes} disabled={!canEdit} />
          <button type="submit" disabled={!canEdit || !manageName.trim()}>{t("brokerSaveFormatChanges")}</button>
          <button type="button" className="danger-action" disabled={!canEdit} onClick={() => {
            if (confirm(t("brokerRemoveFormatQuestion", { name: managed.name }))) void changeFormat("DELETE", managed.id);
          }}>{t("brokerRemoveFormat")}</button>
        </>}
      </form>}
    </details>
  </div>;
}

const statusLabels = {
  new: "brokerStatusNew",
  excluded: "brokerStatusExcluded",
  merged: "brokerStatusMerged",
  "already-recorded": "brokerStatusRecorded",
  "possible-duplicate": "brokerStatusDuplicate",
  "reference-conflict": "brokerStatusReference",
  "opening-overlap": "brokerStatusOpeningOverlap",
  "matches-holding": "brokerStatusHoldingMatched",
  "holding-difference": "brokerStatusHoldingDifference",
  "needs-instrument": "brokerInstrumentNeeded",
  error: "brokerStatusError",
} satisfies Record<BrokerReviewRow["status"], MessageKey>;

export function BrokerImportSummary({ counts, skipped, followUp }: Omit<BrokerImportReceipt, "date">) {
  const { t } = useAppLanguage();
  const savedCounts = [
    { key: "instruments", count: counts.instruments },
    { key: "openingPositions", count: counts.openingPositions },
    { key: "transactions", count: counts.transactions },
    { key: "brokerPriceObservations", count: counts.prices },
    { key: "brokerPriceReplacements", count: counts.priceReplacements },
  ] as const;
  const savedRecords = savedCounts.reduce((total, entry) => total + entry.count, 0);
  return <div role="status">
    <dl className="broker-review-context">
      <div><dt>{t("brokerRecordsSaved")}</dt><dd>{savedRecords}</dd></div>
      <div><dt>{t("brokerRowsSkipped")}</dt><dd>{skipped}</dd></div>
      <div><dt>{t("brokerRowsToCheck")}</dt><dd>{followUp}</dd></div>
    </dl>
    {savedRecords > 0 && <p className="field-help">
      {savedCounts.filter(entry => entry.count > 0).map(entry => t(entry.key) + " " + entry.count).join(" · ")}
    </p>}
  </div>;
}

function valuationDateForImport({ request, preview }: Review) {
  let latest: string | undefined;
  for (const row of preview.rows) {
    if (row.status === "excluded" || row.status === "opening-overlap") continue;
    const date = request.openingDate ?? row.values.date;
    if (date && (!latest || date > latest)) latest = date;
  }
  return latest;
}

function rowNeedsFollowUp(row: BrokerReviewRow) {
  return row.status === "opening-overlap" || row.status === "holding-difference" ||
    !!row.values.quoteOmitted || row.quoteReview?.selection === "skip" ||
    (row.quoteReview?.selection === "keep" && !!row.quoteReview.options.length);
}

function ImportResultRows({ rows }: { rows: BrokerReviewRow[] }) {
  const { t } = useAppLanguage();
  const details = rows.filter(row => rowNeedsFollowUp(row) || (row.status !== "new" && row.status !== "merged"));
  if (!details.length) return null;
  return <details className="column-guide">
    <summary>{t("brokerResultDetails")}</summary>
    <ul>
      {details.map(row => <li key={row.row}>
        <strong>{t("row")} {row.row} · {instrumentLabel(row)}</strong>
        {row.status !== "new" && row.status !== "merged" && <div>{t(statusLabels[row.status])}</div>}
        {row.status !== "excluded" && row.values.quoteOmitted && <div>{t(quoteOmissionLabels[row.values.quoteOmitted])}</div>}
        {row.quoteReview?.selection === "skip" && <div>{t("brokerPriceNotImported")}</div>}
        {row.quoteReview?.selection === "keep" && row.quoteReview.options.length > 0 && <div>{t("brokerPriceKept")}</div>}
        {(row.status === "holding-difference" || row.status === "opening-overlap") && <div>{t("brokerCheckRecordedHolding")}</div>}
      </li>)}
    </ul>
  </details>;
}

function rowNeedsAttention(row: BrokerReviewRow, decisions: Decisions) {
  return brokerRowBlocksSave(row) || row.status === "opening-overlap" || row.status === "holding-difference"
    || (row.status !== "excluded" && (row.values.quoteOmitted ||
      (row.quoteReview?.options.length && !Object.hasOwn(decisions.quotes ?? {}, row.quoteReview.key))));
}

const quoteOmissionLabels = {
  missing: "brokerQuoteMissing",
  invalid: "brokerQuoteOmitted",
  unverified: "brokerQuoteUnverified",
} as const;

function instrumentLabel(row: BrokerReviewRow) {
  return row.instrumentName || row.values.name || row.values.isin || row.values.ticker || String(row.row);
}

function InstrumentDecision({ row, sourceRows, instruments, disabled, onChange }: {
  row: BrokerReviewRow;
  sourceRows: number[];
  instruments: Instrument[];
  disabled: boolean;
  onChange: (choice: BrokerInstrumentDecision) => void;
}) {
  const { t } = useAppLanguage();
  const [mode, setMode] = useState<"match" | "create">();
  const [name, setName] = useState(row.values.name ?? row.instrumentName ?? row.values.ticker ?? "");
  const [assetType, setAssetType] = useState<AssetType | "">(row.values.assetType ?? "");
  const [quotation, setQuotation] = useState<Quotation | "">(row.values.quotation ?? row.suggestedQuotation ?? "");
  const [matchId, setMatchId] = useState("");
  const firstField = useRef<HTMLInputElement | HTMLSelectElement>(null);

  useEffect(() => {
    if (mode) firstField.current?.focus();
  }, [mode]);

  return <form className="broker-instrument-decision record-editor" onSubmit={event => {
    event.preventDefault();
    if (disabled) return;
    if (mode === "match" && matchId) onChange({ matchId });
    if (mode === "create" && name.trim() && assetType && quotation) onChange({ name: name.trim(), assetType, quotation });
  }}>
    <h3>{t("brokerInstrumentDecisionFor", { instrument: instrumentLabel(row) })}</h3>
    <p className="field-help">{t("brokerSourceRows", { rows: sourceRows.join(", ") })} {row.values.isin} {row.values.ticker}</p>
    <div className="form-actions flush-actions">
      <button type="button" aria-pressed={mode === "match"} disabled={disabled || !instruments.length} onClick={() => setMode("match")}>{t("brokerMatchExisting")}</button>
      <button type="button" aria-pressed={mode === "create"} disabled={disabled} onClick={() => setMode("create")}>{t("brokerCreateInstrument")}</button>
    </div>
    {mode && <div className="form-actions flush-actions broker-fields">
      {mode === "match" ? <label className="field">{t("instrument")}
        <select ref={node => { firstField.current = node; }} required value={matchId} disabled={disabled} onChange={event => setMatchId(event.target.value)}>
          <option value="">{t("choose")}</option>
          {instruments.map(instrument => <option value={instrument.id} key={instrument.id}>
            {instrument.name}{instrument.isin ? ` (${instrument.isin})` : ""}
          </option>)}
        </select>
      </label> : <>
        <label className="field">{t("name")}<input ref={node => { firstField.current = node; }} required value={name} disabled={disabled}
          onChange={event => setName(event.target.value)} /></label>
        <label className="field">{t("assetType")}
          <select required disabled={disabled} value={assetType} onChange={event => setAssetType(event.target.value as AssetType)}>
            <option value="">{t("choose")}</option>
            {assetTypes.map(type => <option value={type} key={type}>{appLabel(t, type.toUpperCase())}</option>)}
          </select>
        </label>
        <label className="field">{t("quotation")}
          <select required disabled={disabled} value={quotation} onChange={event => setQuotation(event.target.value as Quotation)}>
            <option value="">{t("choose")}</option>
            <option value="per-unit">{t("brokerPerUnit")}</option>
            <option value="percentage">{t("brokerPercentage")}</option>
          </select>
        </label>
      </>}
      <button type="submit" disabled={disabled || (mode === "match" ? !matchId : !name.trim() || !assetType || !quotation)}>{t("brokerApplyInstrument")}</button>
    </div>}
  </form>;
}

function PriceDecision({ quote, choice, disabled, onChange }: {
  quote: BrokerQuoteReview; choice?: string; disabled: boolean; onChange: (choice: string) => void;
}) {
  const { language, t } = useAppLanguage();
  const current = choice ?? quote.selection ?? (quote.saved === undefined ? "skip" : "keep");
  const [value, setValue] = useState(current);
  const date = displayDate(quote.date);
  if (quote.saved !== undefined && !quote.options.length) {
    return <p className="field-help">{t("brokerQuoteAlreadySaved", { date, quote: formatExactDecimal(language, quote.saved) })}</p>;
  }
  return <form onSubmit={event => { event.preventDefault(); onChange(value); }}>
    <label className="field">
      {t(quote.saved === undefined ? "brokerAddQuote" : "brokerReplaceQuote", { date })}
      <select aria-label={t("brokerQuoteOn", { date })} value={value}
        disabled={disabled} onChange={event => setValue(event.target.value)}>
        {quote.saved !== undefined
          ? <option value="keep">{t("brokerSavedQuote", { quote: formatExactDecimal(language, quote.saved) })}</option>
          : <option value="skip">{t("brokerKeepWithoutPrice")}</option>}
        {quote.options.map(option => <option value={String(option.row)} key={option.row}>
          {option.label} ({formatExactDecimal(language, option.quote)})
        </option>)}
      </select>
    </label>
    {quote.saved !== undefined && <p className="field-help">{t("brokerQuoteChangesAll")}</p>}
    <button type="submit" disabled={disabled || value === current}>{t("brokerApplyQuote")}</button>
  </form>;
}

function CostDecision({ row, disabled, onChange }: { row: number; disabled: boolean; onChange: (value: string) => void }) {
  const { t } = useAppLanguage();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  return <form onSubmit={event => {
    event.preventDefault();
    try { onChange(parseDecimal(value)); }
    catch (cause) { setError((cause as Error).message); }
  }}>
    <label className="field">{t("brokerCostForRow", { row })}
      <input inputMode="decimal" value={value} required disabled={disabled} onChange={event => {
        setError("");
        setValue(event.target.value);
      }} />
    </label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={disabled || !value.trim()}>{t("brokerConfirmCost")}</button>
  </form>;
}

function ReviewRows({ preview, instruments, attentionOnly, disabled, decisions, onChange }: {
  preview: BrokerImportPreview; instruments: Instrument[]; attentionOnly: boolean; disabled: boolean;
  decisions: Decisions; onChange: (decisions: Decisions) => void;
}) {
  const { language, t } = useAppLanguage();
  const groups = new Map<string, BrokerReviewRow[]>();
  for (const row of preview.rows) {
    if (!row.instrumentKey || (row.status !== "needs-instrument" &&
        !(row.status === "error" && preview.errors.some(issue =>
          issue.row === row.row && (issue.field === "instrument" || issue.field === "quotation"))))) continue;
    const group = groups.get(row.instrumentKey) ?? [];
    group.push(row);
    groups.set(row.instrumentKey, group);
  }
  const visible = attentionOnly ? preview.rows.filter(row => rowNeedsAttention(row, decisions)) : preview.rows;
  const resolved = new Set<string>();
  const exact = (value: string | undefined) => value && /^-?\d+(?:\.\d+)?$/.test(value) ? formatExactDecimal(language, value) : value;
  const issueText = (issue: RowError) => errorText(language, t, issue);
  return <>
    {[...groups.entries()].map(([key, rows]) => <InstrumentDecision key={key} row={rows[0]} sourceRows={rows.map(row => row.row)}
      disabled={disabled} instruments={instruments}
      onChange={choice => onChange({ ...decisions, instruments: { ...decisions.instruments, [key]: choice } })} />)}
    {visible.length === 0 ? <p>{t("brokerNoIssues")}</p> : <DataTable className="broker-review-table" aria-label={t("brokerReviewTable")}>
      <thead><tr>
        <th scope="col">{t("row")}</th><th scope="col">{t("instrument")}</th>
        <th scope="col">{t("values")}</th><th scope="col" className="numeric">{t("brokerQuantity")}</th>
        <th scope="col">{t("result")}</th><th scope="col">{t("actions")}</th>
      </tr></thead>
      <tbody>{visible.map(row => {
        const { values, duplicateKey, quoteReview } = row;
        const excluded = row.status === "excluded";
        const manuallyExcluded = decisions.excludedRows?.includes(row.row) ?? false;
        const instrumentKey = row.instrumentKey;
        const canReselect = !excluded && instrumentKey && decisions.instruments?.[instrumentKey] &&
          !groups.has(instrumentKey) && !resolved.has(instrumentKey);
        if (canReselect) resolved.add(instrumentKey);
        const issues = [...values.errors, ...preview.errors.filter(issue => issue.row === row.row)];
        const errorMessages = [...new Set(issues.map(issueText))];
        const quotationConflict = !excluded && row.suggestedQuotation !== undefined &&
          issues.some(issue => issue.field === "quotation");
        const missingCost = !excluded && issues.some(issue => issue.field === "remainingCost") && !values.remainingCost;
        const entries: [MessageKey, string | undefined][] = [
          ["date", values.date && displayDate(values.date)],
          ["action", values.action ? t(values.action) : values.actionLabel],
          ["brokerRemainingCost", exact(values.remainingCost ?? decisions.remainingCosts?.[row.row])],
          ["quote", exact(values.quote)], ["fee", exact(values.fee)], ["brokerActualTotal", exact(values.actualTotal)],
          ["brokerCurrency", values.currency], ["brokerTransactionRef", values.transactionRef], ["brokerNote", values.note],
        ];
        return <tr key={row.row}>
          <th scope="row">{row.row}</th>
          <td><strong>{instrumentLabel(row)}</strong>
            {values.name && values.name !== instrumentLabel(row) && <div>{values.name}</div>}
            {values.isin && <div>{values.isin}</div>}
            {values.ticker && <div>{values.ticker}</div>}
          </td>
          <td><dl className="broker-review-values">{entries.map(([label, value]) => value && <div key={label}>
            <dt>{t(label)}</dt><dd>{value}</dd>
          </div>)}</dl></td>
          <td className="numeric">{exact(values.quantity)}</td>
          <td>
            <strong>{t(statusLabels[row.status])}</strong>
            {row.message && <div>{row.message}</div>}
            {errorMessages.filter(message => row.message !== message).map(message => <div key={message}>{message}</div>)}
            {quotationConflict && <div>{t("brokerQuoteConflictHelp")}</div>}
            {row.comparison && <dl className="broker-review-values">
              {Object.entries(row.comparison).map(([field, value]) => <div key={field}><dt>{appLabel(t, field)}</dt><dd>{value}</dd></div>)}
            </dl>}
          </td>
          <td>
            <div className="broker-row-actions">
              {duplicateKey && !manuallyExcluded && <label className="field">
                {t("brokerRowDecision", { row: row.row })}
                <select value={decisions.duplicates?.[duplicateKey] ?? ""} disabled={disabled} onChange={event => {
                  const duplicates = { ...decisions.duplicates };
                  if (event.target.value) duplicates[duplicateKey] = event.target.value as "keep" | "skip";
                  else delete duplicates[duplicateKey];
                  onChange({ ...decisions, duplicates });
                }}>
                  <option value="">{t("choose")}</option>
                  <option value="keep">{t("keep")}</option>
                  <option value="skip">{t("skip")}</option>
                </select>
              </label>}
              {!excluded && values.quoteOmitted && <p className="field-help">{t(quoteOmissionLabels[values.quoteOmitted])}</p>}
              {!excluded && row.quoteReviewRow !== undefined && <p className="field-help">{t("brokerQuoteReviewRow", { row: row.quoteReviewRow })}</p>}
              {quoteReview && !excluded && <PriceDecision key={JSON.stringify([quoteReview.key, quoteReview.selection])}
                quote={quoteReview} choice={decisions.quotes?.[quoteReview.key]} disabled={disabled}
                onChange={value => onChange({ ...decisions, quotes: { ...decisions.quotes, [quoteReview.key]: value } })} />}
              {missingCost && <CostDecision row={row.row} disabled={disabled}
                onChange={value => onChange({ ...decisions, remainingCosts: { ...decisions.remainingCosts, [row.row]: value } })} />}
              {canReselect && <button type="button" disabled={disabled} onClick={() => {
                const instruments = { ...decisions.instruments };
                delete instruments[instrumentKey];
                onChange({ ...decisions, instruments });
              }}>{t("brokerChangeInstrument")}</button>}
              <button type="button" disabled={disabled} onClick={() => {
                const rows = new Set(decisions.excludedRows ?? []);
                if (manuallyExcluded) rows.delete(row.row);
                else rows.add(row.row);
                onChange({ ...decisions, excludedRows: [...rows] });
              }}>{t(manuallyExcluded ? "brokerRestoreRow" : "brokerExcludeRow")}</button>
            </div>
          </td>
        </tr>;
      })}</tbody>
    </DataTable>}
  </>;
}
