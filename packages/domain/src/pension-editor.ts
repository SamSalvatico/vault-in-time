import { parseDate } from "./input.ts";
import {
  pensionDraft,
  type PensionFund,
  type PensionSnapshot,
  type PensionCommand,
} from "./pensions.ts";

export function pensionEditor(
  fund: PensionFund | undefined,
  mode: "fund" | "save" | "close",
  date: string,
  original?: PensionSnapshot,
) {
  return {
    mode,
    name: fund?.name ?? "",
    provider: fund?.provider ?? "",
    notes: fund?.notes ?? "",
    original: original?.date,
    finalWithdrawal: "",
    snapshot:
      original ??
      (fund
        ? pensionDraft(fund, date)
        : { date, contributions: "", value: "", withdrawals: "" }),
  };
}
export type PensionEditor = ReturnType<typeof pensionEditor>;
export function editorDay(text: string) {
  try {
    return parseDate(text, true);
  } catch {
    return "";
  }
}
export function editDate(
  editor: PensionEditor,
  fund: PensionFund,
  text: string,
) {
  const date = editorDay(text);
  const defaults =
    date && !editor.original ? pensionDraft(fund, date) : editor.snapshot;
  return {
    ...editor,
    snapshot: { ...defaults, date: text, value: editor.snapshot.value },
  };
}
export function pensionCommand(
  editor: PensionEditor,
  fund?: PensionFund,
): PensionCommand {
  const { mode, name, provider, notes, original, snapshot, finalWithdrawal } =
    editor;
  if (mode === "fund")
    return { kind: mode, id: fund?.id, name, provider, notes };
  const id = fund!.id;
  if (mode === "close")
    return { kind: mode, id, date: snapshot.date, finalWithdrawal };
  return { kind: mode, id, snapshot, original };
}
export function pensionPlot(rows: PensionSnapshot[]) {
  const start = Date.parse(rows[0].date);
  const duration = Date.parse(rows.at(-1)!.date) - start;
  const max =
    rows.reduce(
      (n, r) => Math.max(n, Number(r.contributions), Number(r.value)),
      0,
    ) || 1;
  const points = (key: "value" | "contributions") =>
    rows.map((r) => [
      duration ? (100 * (Date.parse(r.date) - start)) / duration : 50,
      100 - (100 * Number(r[key])) / max,
    ]);
  return {
    max,
    contributions: points("contributions"),
    value: points("value"),
  };
}
