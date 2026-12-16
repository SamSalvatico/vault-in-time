import { parse } from "csv-parse/sync";
import {
  brokerCsvDelimiters,
  brokerCsvHeaderSignature,
  brokerCsvRequiredFields,
  normalizeBrokerCsvLabel,
  validateCustomBrokerFormat,
} from "@financial-life/domain/broker-import";
import type {
  BrokerCsvDelimiter,
  BrokerCsvField,
  BrokerCsvInspection,
  BrokerCsvRow,
  BrokerImportFormat,
  CustomBrokerFormat,
  ParsedBrokerCsv,
} from "@financial-life/domain/broker-import";
import { assetTypes, DomainError } from "@financial-life/domain/contracts";
import { Decimal } from "@financial-life/domain/finance";
import { parseDate } from "@financial-life/domain/input";
import { MAX_IMPORT_ROWS } from "@financial-life/domain/imports";

export { validateCustomBrokerFormat };

type CsvRecord = { row: number; cells: string[] };
type CsvLayout = { delimiter: BrokerCsvDelimiter; header: CsvRecord; records: CsvRecord[] };
type CsvOptions = { delimiter?: BrokerCsvDelimiter; headerRow?: number };

const directaColumns = {
  name: "Strumento",
  ticker: "Ticker",
  isin: "Isin",
  quantity: "Quantita",
  remainingCost: "Valore di carico",
  quote: "Prezzo",
  currency: "Divisa",
} satisfies CustomBrokerFormat["columns"];
const directaFooterColumns = ["Valore di carico", "Valore attuale", "Gain/Loss €", "Gain/Loss %", "Gain/Loss € Intraday"];

function invalidCsv(message: string, field = "csv", row?: number): never {
  throw new DomainError(message, 422, [{ message, field, ...(row === undefined ? {} : { row }) }]);
}

function csvRecords(csv: string, delimiter: BrokerCsvDelimiter): CsvRecord[] {
  try {
    let line = 1;
    // The dependency's type signature omits the record wrapper for raw mode.
    const records = parse(csv, {
      delimiter, bom: true, raw: true, relax_column_count: true, trim: true,
      record_delimiter: ["\r\n", "\n", "\r"],
    }) as unknown as { record: string[]; raw: string }[];
    return records.map(({ record, raw }) => {
      const row = line;
      line += raw.match(/\r\n|\r|\n/g)?.length ?? 0;
      return { row, cells: record };
    }).filter(({ cells }) => cells.some(cell => cell.trim()));
  } catch (error) {
    const row = (error as { lines?: number }).lines;
    invalidCsv(row ? `Invalid CSV at source row ${row}` : "Invalid CSV", "csv", row);
  }
}

function isDirectaHeader({ cells }: CsvRecord): boolean {
  const anchors = [...Object.values(directaColumns), "Valore attuale"];
  const signature = brokerCsvHeaderSignature(cells);
  return anchors.every(label => signature.filter(cell => cell === normalizeBrokerCsvLabel(label)).length === 1);
}

function detectHeader(records: CsvRecord[]): { header: CsvRecord; matches: number } {
  const counts = new Map<number, number>();
  for (const { cells } of records.slice(0, 30)) {
    counts.set(cells.length, (counts.get(cells.length) ?? 0) + 1);
  }
  let header = records[0], matches = 0;
  for (const record of records.slice(0, 30)) {
    if (record.cells.length < 2) continue;
    const count = counts.get(record.cells.length)!;
    if (count > matches) {
      header = record;
      matches = count;
    }
  }
  return { header, matches };
}

function inspectLayout(csv: string, options: CsvOptions): CsvLayout {
  if (options.delimiter !== undefined && !brokerCsvDelimiters.includes(options.delimiter)) {
    invalidCsv("Choose a CSV delimiter", "delimiter");
  }
  if (options.headerRow !== undefined && (!Number.isSafeInteger(options.headerRow) || options.headerRow < 1)) {
    invalidCsv("Enter a positive header row number", "headerRow");
  }
  const delimiters = options.delimiter ? [options.delimiter] : brokerCsvDelimiters;
  let best: { layout: CsvLayout; matches: number } | undefined;
  let fileError: DomainError | undefined;
  for (const delimiter of delimiters) {
    let records: CsvRecord[];
    try {
      records = csvRecords(csv, delimiter);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      fileError ??= error;
      continue;
    }
    if (delimiter === ";") {
      const header = records.find(record => (options.headerRow === undefined || record.row === options.headerRow) && isDirectaHeader(record));
      if (header) return { delimiter, header, records };
    }
    if (!records.length) continue;
    const choice = options.headerRow === undefined
      ? detectHeader(records)
      : { header: records.find(record => record.row === options.headerRow),
          matches: records.filter(record => record.row >= options.headerRow!).length };
    if (!choice.header) continue;
    const layout = { delimiter, records, header: choice.header };
    if (!best || choice.matches > best.matches || (choice.matches === best.matches &&
      choice.header.cells.length > best.layout.header.cells.length)) {
      best = { layout, matches: choice.matches };
    }
  }
  if (best) return best.layout;
  if (fileError) throw fileError;
  invalidCsv("Select a non-empty row with column headers", "headerRow", options.headerRow);
}

export function inspectBrokerCsv(csv: string, options: CsvOptions = {}): BrokerCsvInspection {
  const { delimiter, header, records } = inspectLayout(csv, options);
  const directa = delimiter === ";" && isDirectaHeader(header);
  return {
    delimiter,
    headerRow: header.row,
    headers: header.cells,
    headerSignature: brokerCsvHeaderSignature(header.cells),
    samples: records.filter(record => record.row > header.row).slice(0, 5).map(record => record.cells),
    directa,
    ...(directa ? { suggestedOpeningDate: directaDate(records.filter(record => record.row < header.row)) } : {}),
  };
}

function dateValue(value: string, format: CustomBrokerFormat["dateFormat"]): string {
  const separator = format.includes("/") ? "/" : format.includes(".") ? "." : "-";
  const values = value.split(separator);
  const parts = format.split(separator);
  if (values.length !== 3 || values.some((part, i) => part.length !== parts[i].length || !/^\d+$/.test(part))) {
    throw new DomainError(`Use ${format}`);
  }
  return parseDate(["YYYY", "MM", "DD"].map(part => values[parts.indexOf(part)]).join("-"), true);
}

function decimalValue(value: string, separator: CustomBrokerFormat["decimalSeparator"]) {
  const group = separator === "," ? "." : ",";
  const [whole, fraction, extra] = value.split(separator);
  const digits = whole.replace(/^[+-]/, "");
  const groups = digits.split(group);
  const validWhole = groups.every(part => /^\d+$/.test(part)) &&
    (groups.length === 1 || (groups[0].length <= 3 && groups.slice(1).every(part => part.length === 3)));
  if (!validWhole || extra !== undefined || (fraction !== undefined && !/^\d+$/.test(fraction))) {
    throw new DomainError(`Enter a valid number with ${separator === "," ? "comma" : "dot"} decimals`);
  }
  const sign = whole.startsWith("-") ? "-" : "";
  return new Decimal(sign + groups.join("") + (fraction === undefined ? "" : `.${fraction}`));
}

function coerceCell(result: BrokerCsvRow, field: BrokerCsvField, value: string, format: CustomBrokerFormat) {
  switch (field) {
    case "quantity":
    case "remainingCost":
    case "quote":
    case "fee":
    case "actualTotal": {
      const amount = decimalValue(value, format.decimalSeparator);
      if (field === "quantity" ? amount.lte(0) : amount.lt(0)) {
        throw new DomainError(field === "quantity" ? "Enter a positive quantity" : "Enter zero or a positive value");
      }
      result[field] = amount.toString();
      break;
    }
    case "date":
      result.date = dateValue(value, format.dateFormat);
      break;
    case "action": {
      result.actionLabel = value;
      const label = normalizeBrokerCsvLabel(value);
      const mapped = Object.hasOwn(format.actionLabels ?? {}, label) ? format.actionLabels?.[label] : undefined;
      if (mapped) result.action = mapped;
      else if (label === "buy" || label === "sell" || label === "redemption") result.action = label;
      else throw new DomainError(`Unsupported transaction action: ${value}`);
      break;
    }
    case "assetType": {
      const assetType = assetTypes.find(type => type === normalizeBrokerCsvLabel(value));
      if (!assetType) throw new DomainError("Select a supported asset type");
      result.assetType = assetType;
      break;
    }
    case "quotation": {
      const quotation = normalizeBrokerCsvLabel(value);
      if (quotation !== "per-unit" && quotation !== "percentage") {
        throw new DomainError("Use per-unit or percentage quotation");
      }
      result.quotation = quotation;
      break;
    }
    case "isin":
    case "currency":
      result[field] = value.toUpperCase();
      break;
    default:
      result[field] = value;
  }
}

function isDirectaFooter(record: CsvRecord, header: CsvRecord): boolean {
  const signatures = brokerCsvHeaderSignature(header.cells);
  const allowed = brokerCsvHeaderSignature(directaFooterColumns);
  if (record.cells.length !== header.cells.length ||
    record.cells.some((cell, index) => cell.trim() && !allowed.includes(signatures[index]))) return false;
  try {
    for (const label of allowed.slice(0, 2)) {
      decimalValue(record.cells[signatures.indexOf(label)]?.trim() ?? "", ",");
    }
    return true;
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return false;
  }
}

function directaDate(preamble: CsvRecord[]): string | null {
  for (const { cells } of preamble) {
    const extraction = /^Data estrazione\s*:\s*(\d{4}\/\d{2}\/\d{2})(?:\s|$)/i.exec(cells[0]);
    if (extraction) {
      try {
        return dateValue(extraction[1], "YYYY/MM/DD");
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        return null;
      }
    }
  }
  return null;
}

function positiveDirectaAmount(value: string | undefined) {
  if (!value || value === "-") return;
  try {
    const amount = decimalValue(value, ",");
    if (amount.gt(0)) return amount;
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
  }
}

function directaQuotation(row: BrokerCsvRow, marketValue: string | undefined, bidValue: string | undefined): BrokerCsvRow["quotation"] {
  if (row.currency !== "EUR" || !row.quantity) return;
  const reported = positiveDirectaAmount(marketValue);
  if (!reported) return;
  const quantity = new Decimal(row.quantity);
  const prices = [row.quote === undefined ? undefined : new Decimal(row.quote), positiveDirectaAmount(bidValue)];
  const totals = prices.flatMap(price => price?.gt(0) ? [price.times(quantity)] : []);
  // Directa rounds the reported market value to cents.
  const matchesPerUnit = totals.some(total => total.minus(reported).abs().lte("0.005"));
  const matchesPercentage = totals.some(total => total.div(100).minus(reported).abs().lte("0.005"));
  if (matchesPerUnit !== matchesPercentage) return matchesPerUnit ? "per-unit" : "percentage";
}

export function parseBrokerCsv(csv: string, format: BrokerImportFormat): ParsedBrokerCsv {
  const direct = format === "directa";
  const custom = direct ? null : validateCustomBrokerFormat(format);
  const { header, records } = inspectLayout(csv, custom ?? { delimiter: ";" });
  if (direct && !isDirectaHeader(header)) invalidCsv("The file does not have the Directa portfolio headers", "headerRow");
  const actualSignature = brokerCsvHeaderSignature(header.cells);
  if (custom && JSON.stringify(custom.headerSignature) !== JSON.stringify(actualSignature)) {
    invalidCsv("The file headers differ from this format", "headerSignature", header.row);
  }
  const mapping: CustomBrokerFormat = custom ?? {
    kind: "openingPositions", delimiter: ";", headerRow: header.row, headerSignature: actualSignature,
    dateFormat: "YYYY/MM/DD", decimalSeparator: ",", columns: directaColumns,
  };
  const columns = (Object.entries(mapping.columns) as [BrokerCsvField, string][]).map(([field, label]) => [
    field, actualSignature.indexOf(normalizeBrokerCsvLabel(label)),
  ] as const);
  const required = new Set(brokerCsvRequiredFields[mapping.kind]);
  const marketValueIndex = actualSignature.indexOf(normalizeBrokerCsvLabel("Valore attuale"));
  const bidIndex = actualSignature.indexOf(normalizeBrokerCsvLabel("Bid"));
  if (direct) {
    required.add("isin");
    required.add("currency");
  }
  const data = records.filter(record => record.row > header.row);
  if (direct && data.length && isDirectaFooter(data[data.length - 1], header)) data.pop();
  if (!data.length) invalidCsv("The file must contain data rows");
  if (data.length > MAX_IMPORT_ROWS) invalidCsv(`At most ${MAX_IMPORT_ROWS} data rows are allowed`);

  const rows = data.map(({ cells, row }) => {
    const result: BrokerCsvRow = { row, errors: [] };
    if (cells.length !== header.cells.length) result.errors.push({ row, message: "Incorrect number of fields" });
    for (const [field, index] of columns) {
      const raw = cells[index] ?? "";
      const value = raw.trim();
      if (direct && field === "quote" && (!value || value === "-")) {
        result.quoteOmitted = "missing";
        continue;
      }
      if (!value) {
        if (required.has(field)) result.errors.push({ row, field, message: "Required value is blank" });
        continue;
      }
      try {
        if (raw.length > 1000) throw new DomainError("Value is too long");
        coerceCell(result, field, field === "note" ? raw : value, mapping);
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        if (field === "quote" && mapping.kind === "openingPositions") {
          result.quoteOmitted = "invalid";
          continue;
        }
        result.errors.push({ row, field, message: error.message });
      }
    }
    if (!direct && !result.isin && !result.ticker && !result.name) {
      result.errors.push({ row, field: "isin", message: "Provide an ISIN, ticker, or instrument name" });
    }
    if (direct) {
      const quotation = directaQuotation(result, cells[marketValueIndex]?.trim(), cells[bidIndex]?.trim());
      if (quotation) result.quotation = quotation;
      if (result.quote === "0") result.quoteOmitted = "invalid";
      else if (result.quote !== undefined && !quotation) result.quoteOmitted = "unverified";
    }
    return result;
  });

  return {
    kind: mapping.kind, rows,
    suggestedOpeningDate: direct ? directaDate(records.filter(record => record.row < header.row)) : null,
  };
}
