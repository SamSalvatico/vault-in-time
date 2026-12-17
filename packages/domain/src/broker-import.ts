import { DomainError } from "./contracts.ts";
import type { Action, AssetType, Quotation, RowError } from "./contracts.ts";

export const brokerImportKinds = ["instruments", "openingPositions", "transactions"] as const;
export type BrokerImportKind = typeof brokerImportKinds[number];

export const brokerCsvDelimiters = [",", ";", "\t"] as const;
export type BrokerCsvDelimiter = typeof brokerCsvDelimiters[number];

export const brokerCsvDateFormats = ["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY/MM/DD", "DD.MM.YYYY", "DD-MM-YYYY"] as const;
export type BrokerCsvDateFormat = typeof brokerCsvDateFormats[number];

const instrumentFields = ["isin", "ticker", "name", "assetType", "quotation"] as const;
export const brokerCsvFieldsByKind = {
  instruments: instrumentFields,
  openingPositions: [...instrumentFields, "currency", "date", "quantity", "remainingCost", "quote"],
  transactions: [...instrumentFields, "currency", "date", "quantity", "quote", "action", "fee", "actualTotal", "note", "transactionRef"],
} as const;
export type BrokerCsvField = typeof brokerCsvFieldsByKind[BrokerImportKind][number];

export const brokerCsvRequiredFields: Record<BrokerImportKind, readonly BrokerCsvField[]> = {
  instruments: [],
  openingPositions: ["quantity"],
  transactions: ["date", "action", "quantity", "quote"],
};

export type CustomBrokerFormat = {
  kind: BrokerImportKind;
  delimiter: BrokerCsvDelimiter;
  headerRow: number;
  headerSignature: string[];
  dateFormat: BrokerCsvDateFormat;
  decimalSeparator: "." | ",";
  columns: Partial<Record<BrokerCsvField, string>>;
  actionLabels?: Record<string, Action>;
};
export type BrokerImportFormat = "directa" | CustomBrokerFormat;
export type BrokerFormatNotes = { en: string; it?: string };

export type BrokerCsvInspection = {
  delimiter: BrokerCsvDelimiter;
  headerRow: number;
  headers: string[];
  headerSignature: string[];
  samples: string[][];
  directa: boolean;
  suggestedOpeningDate?: string | null;
};

export type BrokerCsvRow = {
  row: number;
  isin?: string;
  ticker?: string;
  name?: string;
  assetType?: AssetType;
  quotation?: Quotation;
  currency?: string;
  date?: string;
  quantity?: string;
  remainingCost?: string;
  quote?: string;
  quoteOmitted?: "missing" | "invalid" | "unverified";
  action?: Action;
  actionLabel?: string;
  fee?: string;
  actualTotal?: string;
  note?: string;
  transactionRef?: string;
  errors: RowError[];
};

export type ParsedBrokerCsv = {
  kind: BrokerImportKind;
  rows: BrokerCsvRow[];
  suggestedOpeningDate: string | null;
};

export function normalizeBrokerCsvLabel(label: string): string {
  return label.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function brokerCsvHeaderSignature(headers: string[]): string[] {
  return headers.map(normalizeBrokerCsvLabel);
}

function invalidFormat(message: string, field: string): never {
  throw new DomainError(message, 422, [{ message, field }]);
}

export function validateCustomBrokerFormat(value: unknown): CustomBrokerFormat {
  const format = value as CustomBrokerFormat | null;
  if (!format || !brokerImportKinds.includes(format.kind)) invalidFormat("Choose a record type", "kind");
  if (!brokerCsvDelimiters.includes(format.delimiter)) invalidFormat("Choose a CSV delimiter", "delimiter");
  if (!Number.isSafeInteger(format.headerRow) || format.headerRow < 1) invalidFormat("Enter a positive header row number", "headerRow");
  if (!brokerCsvDateFormats.includes(format.dateFormat)) invalidFormat("Choose a date format", "dateFormat");
  if (format.decimalSeparator !== "." && format.decimalSeparator !== ",") invalidFormat("Choose a decimal separator", "decimalSeparator");
  if (!Array.isArray(format.headerSignature) ||
      !format.headerSignature.every(header => typeof header === "string") ||
      !format.headerSignature.some(header => header.trim())) {
    invalidFormat("Select the row with your column headers", "headerSignature");
  }
  if (!format.columns || typeof format.columns !== "object" || Array.isArray(format.columns)) {
    invalidFormat("Map source columns to record fields", "columns");
  }

  const headerSignature = brokerCsvHeaderSignature(format.headerSignature);
  const fields: readonly BrokerCsvField[] = brokerCsvFieldsByKind[format.kind];
  const columns: CustomBrokerFormat["columns"] = {};
  for (const [field, column] of Object.entries(format.columns)) {
    if (!fields.includes(field as BrokerCsvField) || typeof column !== "string" || !column.trim()) {
      invalidFormat("Choose a source column for this field", field);
    }
    const header = normalizeBrokerCsvLabel(column);
    if (headerSignature.filter(value => value === header).length !== 1) {
      invalidFormat("The mapped column must match exactly one column header", field);
    }
    columns[field as BrokerCsvField] = column.trim();
  }
  if (!columns.isin && !columns.ticker && !columns.name) {
    invalidFormat("Map a column for ISIN, ticker, or instrument name", "columns");
  }
  for (const field of brokerCsvRequiredFields[format.kind]) {
    if (!columns[field]) invalidFormat("Map a source column for this required field", field);
  }

  let actionLabels: CustomBrokerFormat["actionLabels"];
  if (format.actionLabels !== undefined) {
    if (format.kind !== "transactions" || !format.actionLabels || typeof format.actionLabels !== "object" ||
        Array.isArray(format.actionLabels)) {
      invalidFormat("Map action labels for a transaction format", "actionLabels");
    }
    const labels = new Map<string, Action>();
    for (const [source, action] of Object.entries(format.actionLabels)) {
      const label = normalizeBrokerCsvLabel(source);
      if (!label || labels.has(label) || !["buy", "sell", "redemption"].includes(action)) {
        invalidFormat("Use distinct source labels and supported transaction actions", "actionLabels");
      }
      labels.set(label, action);
    }
    actionLabels = Object.fromEntries(labels);
  }

  const { kind, delimiter, headerRow, dateFormat, decimalSeparator } = format;
  return { kind, delimiter, headerRow, headerSignature, dateFormat, decimalSeparator, columns,
    ...(actionLabels ? { actionLabels } : {}) };
}

export function validateBrokerFormatNotes(value: unknown): BrokerFormatNotes | undefined {
  if (value == null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) invalidFormat("Enter import notes as text", "notes");
  const { en, it } = value as { en?: unknown; it?: unknown };
  if (typeof en !== "string" || (it !== undefined && typeof it !== "string")) {
    invalidFormat("Enter import notes as text", "notes");
  }
  const english = en.trim();
  const italian = it?.trim();
  if (!english && italian) invalidFormat("Enter English import notes before adding Italian notes", "notes.en");
  if (english) return { en: english, ...(italian ? { it: italian } : {}) };
}

export function validateStoredBrokerFormat(value: unknown): CustomBrokerFormat & { notes?: BrokerFormatNotes } {
  const format = validateCustomBrokerFormat(value);
  const notes = validateBrokerFormatNotes((value as { notes?: unknown }).notes);
  return notes ? { ...format, notes } : format;
}

export type BrokerInstrumentDecision =
  | { matchId: string }
  | { name: string; assetType: AssetType; quotation: Quotation };

export type BrokerImportRequest = {
  kind: "broker";
  csv: string;
  fileName?: string;
  format: BrokerImportFormat;
  accountId?: string;
  openingDate?: string;
  quoteDate?: string;
  excludedRows?: number[];
  instruments?: Record<string, BrokerInstrumentDecision>;
  duplicates?: Record<string, "keep" | "skip">;
  quotes?: Record<string, string>;
  remainingCosts?: Record<number, string>;
};

export type BrokerCommitRequest = BrokerImportRequest & { importId: string; reviewToken: string };

export type BrokerImportCounts = {
  instruments: number;
  openingPositions: number;
  transactions: number;
  prices: number;
  priceReplacements: number;
};

export type BrokerQuoteReview = {
  key: string;
  date: string;
  options: { row: number; quote: string; label: string }[];
  saved?: string;
  selection?: string;
};

export type BrokerReviewRow = {
  row: number;
  values: BrokerCsvRow;
  status: "new" | "excluded" | "merged" | "already-recorded" | "possible-duplicate" |
    "reference-conflict" | "opening-overlap" | "matches-holding" | "holding-difference" |
    "needs-instrument" | "error";
  message?: string;
  instrumentKey?: string;
  instrumentName?: string;
  duplicateKey?: string;
  comparison?: Record<string, string>;
  quoteReview?: BrokerQuoteReview;
  quoteReviewRow?: number;
  suggestedQuotation?: Quotation;
};

export function brokerRowBlocksSave(row: BrokerReviewRow): boolean {
  return row.status === "needs-instrument" || row.status === "error" ||
    row.status === "reference-conflict" || row.status === "possible-duplicate";
}

export type BrokerImportPreview = {
  kind: "broker";
  rows: BrokerReviewRow[];
  errors: RowError[];
  canSave: boolean;
  reviewToken: string;
  created: number;
  skipped: number;
  counts: BrokerImportCounts;
  suggestedOpeningDate: string | null;
};

export type SavedBrokerFormat = { id: string; name: string; format: CustomBrokerFormat; notes?: BrokerFormatNotes };
