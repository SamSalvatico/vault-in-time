import { DomainError } from "./contracts.ts";
function invalidInput(messageKey: string, message: string): never {
  throw new DomainError(message, 422, [{ message, messageKey }]);
}

export function parseDate(text: string, allowISO = false): string {
  const value = text.trim();
  const local = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const iso = allowISO ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!local && !iso)
    invalidInput(allowISO ? "inputDateOrIso" : "inputDate", "Use DD/MM/YYYY" + (allowISO ? " or YYYY-MM-DD" : ""));
  const year = Number(local?.[3] ?? iso![1]),
    month = Number(local?.[2] ?? iso![2]),
    day = Number(local?.[1] ?? iso![3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1])
    invalidInput("inputRealDate", "Enter a real calendar date");
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export function parseDecimal(text: string): string {
  const value = text.trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(value))
    invalidInput("inputDecimal", "Use a comma or dot decimal, without thousands separators");
  return value.replace(",", ".");
}
export function displayDate(date: string) {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

import type { EntryKind, EntryRow, RowError } from "./contracts.ts";
export function draftToRow(
  kind: EntryKind,
  draft: Record<string, string>,
): { row: EntryRow | null; errors: RowError[] } {
  const errors: RowError[] = [],
    row: Record<string, string | null> = {};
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
          "grossDisposalProceeds",
          "transactionRef",
          "note",
        ]
      : kind === "prices"
        ? ["date", "instrumentId", "quote"]
        : ["date", "accountId", "balance"];
  for (const field of fields) {
    const text = draft[field] ?? "";
    try {
      if (field === "date") row.date = parseDate(text, false);
      else if (field === "grossDisposalProceeds") {
        if (field in draft) row[field] = draft.action !== "buy" && text.trim() ? parseDecimal(text) : null;
      }
      else if (
        ["quantity", "quote", "fee", "actualTotal", "balance"].includes(field)
      )
        row[field] =
          field === "actualTotal" && !text.trim()
            ? null
            : parseDecimal(field === "fee" && !text.trim() ? "0" : text);
      else if (field === "transactionRef") {
        if (field in draft) row[field] = text.trim() || null;
      }
      else {
        if ((field === "accountId" || field === "instrumentId") && !text)
          invalidInput(field === "accountId" ? "inputExistingAccount" : "inputExistingInstrument",
            "Select an existing " + (field === "accountId" ? "account" : "instrument"));
        row[field] = text;
      }
    } catch (e) {
      errors.push({ ...(e instanceof DomainError ? e.errors[0] : { message: (e as Error).message }), field });
    }
  }
  return { row: errors.length ? null : (row as EntryRow), errors };
}
