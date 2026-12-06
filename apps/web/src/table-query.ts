import { Decimal } from "decimal.js";
import { parseDate, parseDecimal } from "@financial-life/domain/input";

export const UNAVAILABLE = Symbol("Unavailable observation");
export type TableValue = string | number | boolean | null | typeof UNAVAILABLE;
export type TableChoice = { value: string | null; label: string; localize?: boolean };
export type TableFilter = {
  mode: "any" | "values" | "range" | "missing" | "present";
  values?: TableChoice[];
  min?: string;
  max?: string;
};
type TableSort = { field: string; direction: "asc" | "desc" };
export type TableState = {
  search: string;
  filters: Record<string, TableFilter>;
  drafts: Record<string, TableFilter>;
  errors: Record<string, { message: string; messageKey?: string }>;
  sort: TableSort | null;
};
export type TableField<Row> = {
  id: string;
  label: string;
  type: "text" | "decimal" | "date" | "choice";
  value: (row: Row) => TableValue;
  sortValue?: (row: Row) => TableValue;
  filterable?: boolean;
  sortable?: boolean;
  nullable?: boolean;
  options?: readonly TableChoice[];
  unit?: string;
};
export type TableDefinition<Row> = {
  id: string;
  label: string;
  defaultSort?: TableSort;
  fields: readonly TableField<Row>[];
  search: (row: Row) => readonly (string | null | undefined)[];
};

export function emptyTableState(): TableState {
  return { search: "", filters: {}, drafts: {}, errors: {}, sort: null };
}

export function updateTableFilter<Row>(definition: TableDefinition<Row>, state: TableState, fieldId: string, draft: TableFilter): TableState {
  const field = definition.fields.find(field => field.id === fieldId);
  if (!field) return state;
  const next = { ...state, drafts: { ...state.drafts, [fieldId]: draft }, filters: { ...state.filters }, errors: { ...state.errors } };
  try {
    let applied = { ...draft };
    if (draft.mode === "range") {
      const parse = field.type === "date" ? parseDate : parseDecimal;
      const min = draft.min?.trim() ? parse(draft.min) : undefined;
      const max = draft.max?.trim() ? parse(draft.max) : undefined;
      if (min && max && compareValue(min, max, field.type) > 0) {
        next.errors[fieldId] = { message: "Minimum must not exceed maximum.", messageKey: "tableInvalidRange" };
        return next;
      }
      applied = min || max ? { mode: "range", min, max } : { mode: "any" };
    }
    if (applied.mode === "values" && !applied.values?.length) applied = { mode: "any" };
    if (applied.mode === "any") delete next.filters[fieldId];
    else next.filters[fieldId] = applied;
    delete next.errors[fieldId];
  } catch (error) {
    const issue = (error as { errors?: { message: string; messageKey?: string }[] }).errors?.[0];
    next.errors[fieldId] = issue ?? { message: (error as Error).message };
  }
  return next;
}

const collator = new Intl.Collator(undefined, { sensitivity: "accent" });
function compareValue(a: Exclude<TableValue, null | symbol>, b: Exclude<TableValue, null | symbol>, type: TableField<unknown>["type"]): number {
  if (type === "decimal") return new Decimal(String(a)).comparedTo(String(b));
  if (type === "date") return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  return collator.compare(String(a), String(b));
}
const missing = (value: TableValue) => value === null || value === "";

export function newestFirst<Row extends { date: string }>(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => compareValue(b.date, a.date, "date"));
}

export function scheduledPaymentOrder<Row extends { date: string }>(rows: readonly Row[], today: string): Row[] {
  return [...rows].sort((a, b) => a.date >= today && b.date >= today
    ? compareValue(a.date, b.date, "date")
    : compareValue(b.date, a.date, "date"));
}

export function queryRows<Row>(source: readonly Row[], definition: TableDefinition<Row>, state: TableState): Row[] {
  const search = state.search.trim().toLocaleLowerCase();
  const criteria = definition.fields.filter(field => state.filters[field.id]);
  const rows = source.filter(row => {
    if (search && !definition.search(row).some(value => value?.toLocaleLowerCase().includes(search))) return false;
    return criteria.every(field => {
      const filter = state.filters[field.id], value = field.value(row);
      if (filter.mode === "any") return true;
      if (value === UNAVAILABLE) return false;
      if (filter.mode === "missing") return missing(value);
      if (filter.mode === "present") return !missing(value);
      if (filter.mode === "values") return filter.values?.some(choice => choice.value === (missing(value) ? null : String(value))) ?? false;
      if (missing(value)) return false;
      return (!filter.min || compareValue(value!, filter.min, field.type) >= 0)
        && (!filter.max || compareValue(value!, filter.max, field.type) <= 0);
    });
  });
  const sort = state.sort ?? definition.defaultSort;
  const field = sort && definition.fields.find(field => field.id === sort.field);
  if (field && sort) rows.sort((a, b) => {
    const value = field.sortValue ?? field.value;
    const av = value(a), bv = value(b);
    const absentA = av === UNAVAILABLE || missing(av), absentB = bv === UNAVAILABLE || missing(bv);
    if (absentA || absentB) return Number(absentA) - Number(absentB);
    return compareValue(av as Exclude<TableValue, null | symbol>, bv as Exclude<TableValue, null | symbol>, field.type) * (sort.direction === "asc" ? 1 : -1);
  });
  return rows;
}

export function cycleTableSort(state: TableState, field: string, defaultSort?: TableSort): TableState {
  if (defaultSort?.field === field) {
    const direction = defaultSort.direction === "desc" ? "asc" : "desc";
    return { ...state, sort: state.sort?.field === field ? null : { field, direction } };
  }
  const sort = state.sort?.field !== field ? { field, direction: "asc" as const }
    : state.sort.direction === "asc" ? { field, direction: "desc" as const } : null;
  return { ...state, sort };
}
export function resetTableFilters(state: TableState): TableState {
  return { ...emptyTableState(), sort: state.sort };
}
export function hasTableFilters(state: TableState): boolean {
  return !!state.search.trim() || Object.keys(state.filters).length > 0;
}
