import { parse } from "csv-parse/sync";
import { importFormats, MAX_IMPORT_ROWS } from "@financial-life/domain/imports";
import type { ImportSource } from "@financial-life/domain/imports";
import type { RowError } from "@financial-life/domain/contracts";
import { DomainError } from "@financial-life/domain/contracts";
import { parseDate, parseDecimal } from "@financial-life/domain/input";
export type ParsedImportRow = { row: number; values: Record<string, string> };
export type ParsedImport = { rows: ParsedImportRow[]; errors: RowError[] };
function invalidCell(messageKey: string, message: string, messageValues?: RowError["messageValues"]): never {
 throw new DomainError(message, 422, [{ message, messageKey, messageValues }]);
}
export function parseImportCsv(source: ImportSource): ParsedImport {
 const errors: RowError[] = [], rows: ParsedImportRow[] = [];
 let records: string[][];
 try { records = parse(source.csv, { columns: false, bom: true, cast: false, trim: false, skip_empty_lines: true, relax_column_count: true }); }
 catch (e) { return { rows, errors: [{ message: `Invalid CSV: ${(e as Error).message}`, messageKey: "csvInvalid" }] }; }
 records = records.filter(r => r.some(v => v.trim() !== ""));
 const headers = records.shift() ?? [], columns = importFormats[source.kind].columns;
 if (headers.length > columns.length) return { rows, errors: [{ message: "Unknown or duplicate header", messageKey: "csvUnknownHeader" }] };
 const columnsByHeader = new Map(columns.map(column => [column.header, column]));
 const counts = new Map<string, number>();
 for (const header of headers) counts.set(header, (counts.get(header) ?? 0) + 1);
 for (const header of headers) if (!columnsByHeader.has(header) || counts.get(header)! > 1) errors.push({ field: header, message: "Unknown or duplicate header", messageKey: "csvUnknownHeader" });
 for (const col of columns) if (col.required && !counts.has(col.header)) errors.push({ field: col.header, message: "Required header missing", messageKey: "csvMissingHeader" });
 if (!records.length) errors.push({ message: "The file must contain data rows", messageKey: "csvNoRows" });
 if (records.length > MAX_IMPORT_ROWS) errors.push({ message: `At most ${MAX_IMPORT_ROWS} data rows are allowed`, messageKey: "csvTooManyRows", messageValues: { limit: MAX_IMPORT_ROWS } });
 if (errors.length) return { rows, errors };
 records.forEach((record, index) => {
  const row = index + 1, values: Record<string, string> = {};
  if (record.length !== headers.length) {
   errors.push({ row, message: "Incorrect number of fields", messageKey: "csvWrongWidth" });
   headers.forEach((header, i) => { values[header] = record[i] ?? ""; });
   record.slice(headers.length).forEach((value, i) => { values[`Extra field ${i + 1}`] = value; });
   rows.push({ row, values }); return;
  }
  for (let i = 0; i < headers.length; i++) {
   const col = columnsByHeader.get(headers[i])!, raw = record[i];
   let value = col.header === "note" ? raw : raw.trim();
   if (col.header === "isin" || col.type === "currency") value = value.toUpperCase();
   values[col.header] = value;
   try {
    if (value.length > (col.maxLength ?? 1000)) invalidCell("csvTooLong", "Value is too long");
    if (!value.trim()) { if (col.required) invalidCell("csvBlankValue", "Required value is blank"); continue; }
    if (col.type === "date") { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalidCell("csvExpectedIso", "Use YYYY-MM-DD"); parseDate(value, true); }
    if (col.type === "decimal") { if (!/^-?\d+(?:\.\d+)?$/.test(value)) invalidCell("csvDotDecimals", "Use dot decimals without grouping"); parseDecimal(value); }
    if (col.type === "enum" && !col.values?.includes(value)) {
     const allowed = col.values?.join(", ") ?? "";
     invalidCell("csvEnum", `Use ${allowed}`, { values: allowed });
    }
    if (col.type === "currency" && value !== "EUR") invalidCell("csvOnlyEur", "Only EUR is supported");
   } catch (e) {
    errors.push({ ...(e instanceof DomainError ? e.errors[0] : { message: (e as Error).message }), row, field: col.header });
   }
  }
  rows.push({ row, values });
 });
 return { rows, errors };
}
