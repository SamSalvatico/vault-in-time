import { appLabel, errorText, formatExactDecimal, type AppLanguage, type Translator } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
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

function choiceLabel(t: Translator, choice: TableChoice) {
  return choice.localize ? appLabel(t, choice.label) : choice.label;
}

function filterSummary<Row>(t: Translator, language: AppLanguage, field: TableField<Row>, filter: TableFilter): string {
  if (filter.mode === "values") return filter.values?.map(choice => choiceLabel(t, field.options?.find(option => option.value === choice.value) ?? choice)).join(", ") ?? "";
  if (filter.mode === "missing") return t("missing");
  if (filter.mode === "present") return t("present");
  const display = (value: string) => field.type === "date" ? displayDate(value) : formatExactDecimal(language, value);
  return [filter.min ? t("tableRangeFrom", { value: display(filter.min) }) : "", filter.max ? t("tableRangeTo", { value: display(filter.max) }) : ""].filter(Boolean).join(" ");
}

function FilterInput<Row>({ definition, field, view }: { definition: TableDefinition<Row>; field: TableField<Row>; view: TableView<Row> }) {
  const { language, t: appText } = useAppLanguage();
  const id = useId();
  const [choiceSearch, setChoiceSearch] = useState("");
  const draft = view.state.drafts[field.id] ?? { mode: "any" as const };
  const error = view.state.errors[field.id];
  const labels = { table: appLabel(appText, definition.label), field: appLabel(appText, field.label) };
  const range = field.type === "date" || field.type === "decimal";
  const values = draft.mode === "values" ? draft.values ?? [] : [];
  const options: TableChoice[] = [...field.options ?? []];
  if (field.nullable && field.type === "choice") options.push({ value: null, label: "Unassigned", localize: true });
  for (const selected of values) if (!options.some(option => option.value === selected.value)) options.push(selected);
  return <fieldset className="table-filter-field">
    <legend>{labels.field}{field.unit ? " (" + field.unit + ")" : ""}</legend>
    {(range || field.nullable) && <select aria-label={appText("tableFilterCondition", labels)} value={draft.mode}
      onChange={event => view.setFilter(field.id, event.target.value === "any" ? { mode: "any" } : { ...draft, mode: event.target.value as TableFilter["mode"] })}>
      <option value="any">{appText("any")}</option>
      {range && <option value="range">{appText("range")}</option>}
      {field.type === "choice" && <option value="values">{appText("selectedValues")}</option>}
      {field.nullable && <><option value="missing">{appText("missing")}</option><option value="present">{appText("present")}</option></>}
    </select>}
    {range && <div className="table-filter-range">
      {(["min", "max"] as const).map(bound => <label key={bound} className="field">
        {bound === "min" ? appText("fromMinimum") : appText("toMaximum")}
        {field.type === "date" ? <DateInput label={appText(bound === "min" ? "tableFilterMinimum" : "tableFilterMaximum", labels)} value={draft[bound] ?? ""}
          disabled={draft.mode === "missing" || draft.mode === "present"}
          aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}
          onChange={value => view.setFilter(field.id, { ...draft, mode: "range", [bound]: value })} /> : (
        <input aria-label={appText(bound === "min" ? "tableFilterMinimum" : "tableFilterMaximum", labels)} value={draft[bound] ?? ""}
          placeholder={appText("noLimit")} inputMode={field.type === "decimal" ? "decimal" : undefined}
          disabled={draft.mode === "missing" || draft.mode === "present"}
          aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}
          onChange={event => view.setFilter(field.id, { ...draft, mode: "range", [bound]: event.target.value })} />
        )}
      </label>)}
    </div>}
    {field.type === "choice" && <>
      {(options.length > 8 || choiceSearch.length > 0) && <input type="search" aria-label={appText("tableFindChoice", labels)} placeholder={appText("findAChoice")} value={choiceSearch} onChange={event => setChoiceSearch(event.target.value)} />}
      <div className="table-filter-choices">
        {options.filter(option => values.some(value => value.value === option.value) || choiceLabel(appText, option).toLocaleLowerCase().includes(choiceSearch.toLocaleLowerCase())).map(option => <label className="checkbox" key={option.value ?? "unassigned"}>
          <input type="checkbox" aria-label={labels.table + " " + labels.field + ": " + choiceLabel(appText, option)} checked={values.some(value => value.value === option.value)}
            onChange={event => view.setFilter(field.id, { mode: "values", values: event.target.checked ? [...values, option] : values.filter(value => value.value !== option.value) })} />
          {choiceLabel(appText, option)}
        </label>)}
      </div>
    </>}
    {error && <p className="table-filter-error" id={id + "-error"}>{appText("tablePreviousCriterion", { error: errorText(language, appText, error) })}</p>}
  </fieldset>;
}

export function TableControls<Row>({ definition, view, reportOnly = false, cardSortLabel, columnToggle }: {
  definition: TableDefinition<Row>;
  view: TableView<Row>;
  reportOnly?: boolean;
  cardSortLabel?: string;
  columnToggle?: ReactNode;
}) {
  const { language, t: appText } = useAppLanguage();
  const [filterReset, setFilterReset] = useState(0);
  const table = appLabel(appText, definition.label);
  const tableName = language === "en" ? table : table.toLocaleLowerCase(language);
  const active = definition.fields.filter(field => view.state.filters[field.id]);
  const filters = <details className="table-filter-disclosure">
    <summary>{appText("filters")}</summary>
    <div className="table-filter-grid">{definition.fields.filter(field => field.filterable !== false && (field.type !== "text" || field.nullable)).map(field => <FilterInput key={field.id + "-" + filterReset} definition={definition} field={field} view={view} />)}</div>
  </details>;
  const queryActions = <>
    <button type="button" onClick={() => { view.resetFilters(); setFilterReset(value => value + 1); }}>{appText("resetFilters")}</button>
    {view.state.sort && <button type="button" onClick={view.resetSort}>{appText("restoreDefaultOrder")}</button>}
  </>;
  const count = <p className="table-match-count" aria-live="polite" aria-atomic="true">{appText("lengthOfTotalValue3", { length: view.rows.length, total: view.total, value3: table.toLocaleLowerCase(language) })}</p>;
  return <fieldset className={columnToggle ? "table-controls ledger-controls" : "table-controls"} aria-label={appText("tableControlsFor", { table: tableName })}>
    <div className="table-controls-top">
      <label className="field table-search"><span className={columnToggle ? "sr-only" : undefined}>{appText("search")}</span>
        <input type="search" aria-label={appText("tableSearch", { table: table.toLocaleLowerCase(language) })}
          placeholder={columnToggle ? appText("tableSearch", { table: appText("transactions").toLocaleLowerCase(language) }) : appText("searchNamesOrIdentifiers")}
          value={view.state.search} onChange={event => view.setSearch(event.target.value)} />
      </label>
      {columnToggle ? <>{filters}{columnToggle}</> : <>{queryActions}{count}</>}
    </div>
    {columnToggle && <div className="ledger-query-status" data-default={!view.active && active.length === 0 ? true : undefined}>
      {count}
      {queryActions}
    </div>}
    {cardSortLabel && <div className="record-sort-controls">
      <label className="field">{appText("sortRecords")}
        <select aria-label={cardSortLabel} value={view.state.sort?.field ?? ""} onChange={event => event.target.value ? view.toggleSort(event.target.value) : view.resetSort()}>
          <option value="">{appText("defaultOrder")}</option>
          {definition.fields.filter(field => field.sortable !== false).map(field => <option key={field.id} value={field.id}>{appLabel(appText, field.label)}</option>)}
        </select>
      </label>
      {view.state.sort && <button type="button" onClick={() => view.toggleSort(view.state.sort!.field)}>
        {appText("order")} {view.state.sort.direction === "asc" ? appText("ascending") : appText("descending")}
      </button>}
    </div>}
    {!columnToggle && filters}
    {(view.state.search || active.length > 0) && <ul className="table-active-filters" aria-label={appText("tableActiveFilters", { table: tableName })}>
      {view.state.search && <li><span>{appText("searchSearch", { search: view.state.search })}</span><button type="button" aria-label={appText("tableRemoveSearch", { table: tableName })} onClick={() => view.setSearch("")}>{appText("remove")}</button></li>}
      {active.map(field => <li key={field.id}><span>{appLabel(appText, field.label)}: {filterSummary(appText, language, field, view.state.filters[field.id])}</span><button type="button" aria-label={appText("tableRemoveFilter", { field: appLabel(appText, field.label) })} onClick={() => view.setFilter(field.id, { mode: "any" })}>{appText("remove")}</button></li>)}
    </ul>}
    {reportOnly && <p className="field-help">{appText("tableFiltersChangeVisibleRowsOnlyReportTotals")}</p>}
    {view.total > 0 && view.rows.length === 0 && <p className="empty">{appText("noMatchingRecords")}</p>}
  </fieldset>;
}

export function SortHeader<Row>({ field, view, children, className }: { field: TableField<Row>; view: TableView<Row>; children: ReactNode; className?: string }) {
  const { t: appText } = useAppLanguage();
  const direction = view.sort?.field === field.id ? view.sort.direction : null;
  return <th scope="col" className={[className, field.type === "decimal" ? "numeric-header" : ""].filter(Boolean).join(" ")} aria-sort={direction ? direction === "asc" ? "ascending" : "descending" : undefined}>
    {field.sortable === false ? children : <button type="button" className="table-sort" title={appText("tableSortBy", { field: appLabel(appText, field.label) })} onClick={() => view.toggleSort(field.id)}>{children === field.label ? appLabel(appText, field.label) : children}{direction && <span aria-hidden="true">{direction === "asc" ? appText("asc") : appText("desc")}</span>}</button>}
  </th>;
}
