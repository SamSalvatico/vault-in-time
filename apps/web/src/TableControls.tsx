import { DateInput } from "./DateInput.tsx";
import { createContext, useContext, useId, useState, type ReactNode, type Dispatch, type SetStateAction } from "react";
import { displayDate } from "@financial-life/domain/input";
import { emptyTableState, updateTableFilter, queryRows, cycleTableSort, resetTableFilters, hasTableFilters } from "./table-query.ts";
import type { TableDefinition, TableField, TableState, TableFilter, TableChoice } from "./table-query.ts";

const TableStates = createContext<[Record<string, TableState>, Dispatch<SetStateAction<Record<string, TableState>>>] | null>(null);
export function TableStateProvider({ children }: { children: ReactNode }) {
  const state = useState<Record<string, TableState>>({});
  return <TableStates.Provider value={state}>{children}</TableStates.Provider>;
}
export type TableView<Row> = {
  rows: Row[]; total: number; state: TableState; active: boolean;
  sort: TableState["sort"];
  setSearch: (value: string) => void;
  setFilter: (id: string, draft: TableFilter) => void;
  resetFilters: () => void; resetSort: () => void; toggleSort: (id: string) => void;
};
export function useTableView<Row>(definition: TableDefinition<Row>, source: readonly Row[]): TableView<Row> {
  const context = useContext(TableStates);
  if (!context) throw new Error("TableStateProvider is required");
  const [states, setStates] = context;
  const state = states[definition.id] ?? emptyTableState();
  const change = (update: (state: TableState) => TableState) => setStates(previous => ({ ...previous, [definition.id]: update(previous[definition.id] ?? emptyTableState()) }));
  return { rows: queryRows(source, definition, state), total: source.length, state, active: hasTableFilters(state) || !!state.sort,
    sort: state.sort ?? definition.defaultSort ?? null,
    setSearch: search => change(state => ({ ...state, search })),
    setFilter: (id, draft) => change(state => updateTableFilter(definition, state, id, draft)),
    resetFilters: () => change(resetTableFilters), resetSort: () => change(state => ({ ...state, sort: null })),
    toggleSort: id => change(state => cycleTableSort(state, id, definition.defaultSort)),
  };
}

function filterSummary<Row>(field: TableField<Row>, filter: TableFilter): string {
  if (filter.mode === "values") return filter.values?.map(choice => field.options?.find(option => option.value === choice.value)?.label ?? choice.label).join(", ") ?? "";
  if (filter.mode === "missing") return "Missing";
  if (filter.mode === "present") return "Present";
  const display = (value: string) => field.type === "date" ? displayDate(value) : value;
  return [filter.min ? "from " + display(filter.min) : "", filter.max ? "to " + display(filter.max) : ""].filter(Boolean).join(" ");
}

function FilterInput<Row>({ definition, field, view }: { definition: TableDefinition<Row>; field: TableField<Row>; view: TableView<Row> }) {
  const id = useId();
  const [choiceSearch, setChoiceSearch] = useState("");
  const draft = view.state.drafts[field.id] ?? { mode: "any" as const };
  const error = view.state.errors[field.id];
  const label = definition.label + " " + field.label;
  const range = field.type === "date" || field.type === "decimal";
  const values = draft.mode === "values" ? draft.values ?? [] : [];
  const options: TableChoice[] = [...field.options ?? []];
  if (field.nullable && field.type === "choice") options.push({ value: null, label: "Unassigned" });
  for (const selected of values) if (!options.some(option => option.value === selected.value)) options.push(selected);
  return <fieldset className="table-filter-field">
    <legend>{field.label}{field.unit ? " (" + field.unit + ")" : ""}</legend>
    {(range || field.nullable) && <select aria-label={label + " condition"} value={draft.mode}
      onChange={event => view.setFilter(field.id, event.target.value === "any" ? { mode: "any" } : { ...draft, mode: event.target.value as TableFilter["mode"] })}>
      <option value="any">Any</option>
      {range && <option value="range">Range</option>}
      {field.type === "choice" && <option value="values">Selected values</option>}
      {field.nullable && <><option value="missing">Missing</option><option value="present">Present</option></>}
    </select>}
    {range && <div className="table-filter-range">
      {(["min", "max"] as const).map(bound => <label key={bound} className="field">
        {bound === "min" ? "From / minimum" : "To / maximum"}
        {field.type === "date" ? <DateInput label={label + (bound === "min" ? " minimum" : " maximum")} value={draft[bound] ?? ""}
          disabled={draft.mode === "missing" || draft.mode === "present"}
          aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}
          onChange={value => view.setFilter(field.id, { ...draft, mode: "range", [bound]: value })} /> : (
        <input aria-label={label + (bound === "min" ? " minimum" : " maximum")} value={draft[bound] ?? ""}
          placeholder="No limit" inputMode={field.type === "decimal" ? "decimal" : undefined}
          disabled={draft.mode === "missing" || draft.mode === "present"}
          aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}
          onChange={event => view.setFilter(field.id, { ...draft, mode: "range", [bound]: event.target.value })} />
        )}
      </label>)}
    </div>}
    {field.type === "choice" && <>
      {(options.length > 8 || choiceSearch.length > 0) && <input type="search" aria-label={"Find " + label + " choices"} placeholder="Find a choice" value={choiceSearch} onChange={event => setChoiceSearch(event.target.value)} />}
      <div className="table-filter-choices">
        {options.filter(option => values.some(value => value.value === option.value) || option.label.toLocaleLowerCase().includes(choiceSearch.toLocaleLowerCase())).map(option => <label className="checkbox" key={option.value ?? "unassigned"}>
          <input type="checkbox" aria-label={label + ": " + option.label} checked={values.some(value => value.value === option.value)}
            onChange={event => view.setFilter(field.id, { mode: "values", values: event.target.checked ? [...values, option] : values.filter(value => value.value !== option.value) })} />
          {option.label}
        </label>)}
      </div>
    </>}
    {error && <p className="table-filter-error" id={id + "-error"}>{error}</p>}
  </fieldset>;
}

export function TableControls<Row>({ definition, view, reportOnly = false }: { definition: TableDefinition<Row>; view: TableView<Row>; reportOnly?: boolean }) {
  const [filterReset, setFilterReset] = useState(0);
  const active = definition.fields.filter(field => view.state.filters[field.id]);
  return <fieldset className="table-controls" aria-label={definition.label + " table controls"}>
    <div className="table-controls-top">
      <label className="field table-search">Search
        <input type="search" aria-label={"Search " + definition.label.toLowerCase()} placeholder="Search names or identifiers" value={view.state.search} onChange={event => view.setSearch(event.target.value)} />
      </label>
      <button type="button" onClick={() => { view.resetFilters(); setFilterReset(value => value + 1); }}>Reset filters</button>
      {view.state.sort && <button type="button" onClick={view.resetSort}>Restore default order</button>}
      <p className="table-match-count" aria-live="polite" aria-atomic="true">{view.rows.length} of {view.total} {definition.label.toLowerCase()}</p>
    </div>
    <details className="table-filter-disclosure">
      <summary>Filters</summary>
      <div className="table-filter-grid">{definition.fields.filter(field => field.filterable !== false && (field.type !== "text" || field.nullable)).map(field => <FilterInput key={field.id + "-" + filterReset} definition={definition} field={field} view={view} />)}</div>
    </details>
    {(view.state.search || active.length > 0) && <ul className="table-active-filters" aria-label={definition.label + " active filters"}>
      {view.state.search && <li><span>Search: {view.state.search}</span><button type="button" aria-label={"Remove search for " + definition.label} onClick={() => view.setSearch("")}>Remove</button></li>}
      {active.map(field => <li key={field.id}><span>{field.label}: {filterSummary(field, view.state.filters[field.id])}</span><button type="button" aria-label={"Remove " + field.label + " filter"} onClick={() => view.setFilter(field.id, { mode: "any" })}>Remove</button></li>)}
    </ul>}
    {reportOnly && <p className="field-help">Table filters change visible rows only. Report totals and charts stay the same.</p>}
    {view.total > 0 && view.rows.length === 0 && <p className="empty">No matching records</p>}
  </fieldset>;
}

export function SortHeader<Row>({ field, view, children, className }: { field: TableField<Row>; view: TableView<Row>; children: ReactNode; className?: string }) {
  const direction = view.sort?.field === field.id ? view.sort.direction : null;
  return <th scope="col" className={[className, field.type === "decimal" ? "numeric-header" : ""].filter(Boolean).join(" ")} aria-sort={direction ? direction === "asc" ? "ascending" : "descending" : undefined}>
    {field.sortable === false ? children : <button type="button" className="table-sort" title={"Sort by " + field.label} onClick={() => view.toggleSort(field.id)}>{children}{direction && <span aria-hidden="true">{direction === "asc" ? "Asc" : "Desc"}</span>}</button>}
  </th>;
}
