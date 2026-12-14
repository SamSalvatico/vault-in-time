import { appLabel, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import type { ReturnFlow, ReturnGroup, ReturnReport } from "@financial-life/domain/returns";
import { Decimal } from "@financial-life/domain/finance";
import { displayDate } from "@financial-life/domain/input";

import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";
import type { TableDefinition, TableField } from "./table-query.ts";
import type { ReactNode } from "react";

const amounts = [
  ["opening", "Opening value"],
  ["closing", "Closing value"],
  ["purchases", "Purchase payments"],
  ["disposals", "Disposal proceeds"],
  ["income", "Dividends and coupons"],
  ["gain", "Period investment gain"],
] as const;

const instruments: TableDefinition<ReturnGroup> = {
  id: "return-instrument", label: "Return results by instrument",
  search: row => [row.id, row.name],
  fields: [
    { id: "name", label: "Instrument", type: "text", value: row => row.name },
    ...amounts.map(([id, label]): TableField<ReturnGroup> => ({
      id, label, type: "decimal", unit: "EUR", nullable: true, value: row => row[id],
    })),
  ],
};

const audit: TableDefinition<ReturnFlow> = {
  id: "return-audit", label: "Return cash-flow audit",
  defaultSort: { field: "date", direction: "desc" },
  search: row => [row.accountName, row.instrumentName, row.source, row.sourceId ?? ""],
  fields: [
    { id: "date", label: "Cash-flow date", type: "date", value: row => row.date },
    { id: "account", label: "Account", type: "text", value: row => row.accountName },
    { id: "instrument", label: "Instrument", type: "text", value: row => row.instrumentName },
    { id: "source", label: "Source", type: "text", value: row => row.source },
    { id: "amount", label: "Signed amount", type: "decimal", unit: "EUR", nullable: true, value: row => row.amount },
    { id: "priceDate", label: "Price observation date", type: "date", nullable: true, value: row => row.priceDate },
  ],
};

export function InvestmentReturnReport({ report, instrumentLink }: {
  report: ReturnReport;
  instrumentLink: (id: string, name: string) => ReactNode;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const instrumentView = useTableView(instruments, report.byInstrument);
  const auditView = useTableView(audit, report.flows);
  if (report.empty) return <p className="empty">{appText("noInvestmentActivityOrHoldingsInThisPeriod")}</p>;

  return <>
    {!report.total.complete && report.total.reason && <p>{appLabel(appText, report.total.reason)}</p>}
    <TableControls definition={instruments} view={instrumentView} reportOnly />
    <DataTable aria-label={appLabel(appText, instruments.label)}>
      <thead><tr>{instruments.fields.map(field => <SortHeader key={field.id} field={field} view={instrumentView}>{field.label}</SortHeader>)}</tr></thead>
      <tbody>{instrumentView.rows.map(row => <tr key={row.id}>
        <td>{instrumentLink(row.id, row.name)}{row.firstTrackedDate && <small>{appText("firstTrackedDate", { date: displayDate(row.firstTrackedDate) })}</small>}</td>
        {amounts.map(([field]) => <td key={field} className={field === "disposals" && new Decimal(row.disposals).gt(0) ? "numeric positive-proceeds" : "numeric"}>
          {money(row[field])}
        </td>)}
      </tr>)}</tbody>
    </DataTable>
    <details className="record-details report-detail-disclosure">
      <summary>{appText("cashFlowAudit")}</summary>
      <TableControls definition={audit} view={auditView} reportOnly />
      <DataTable aria-label={appLabel(appText, audit.label)}>
        <thead><tr>{audit.fields.map(field => <SortHeader key={field.id} field={field} view={auditView}>{field.label}</SortHeader>)}</tr></thead>
        <tbody>{auditView.rows.map((row, index) => {
          const firstTrackedDate = row.firstTrackedDate;
          const beforeHistory = firstTrackedDate && row.date < firstTrackedDate;
          return <tr key={index}>
            <td><time dateTime={row.date}>{displayDate(row.date)}</time>{row.sourceId && <details className="record-details"><summary>{appText("recordDetails")}</summary><p>{appText("sourceIdSourceid", { sourceId: row.sourceId })}</p></details>}</td>
            <td>{row.accountName}</td><td>{row.instrumentName}</td><td>{row.source}</td>
            <td className="numeric">{beforeHistory ? appText("beforeFirstTrackedDate", { date: displayDate(firstTrackedDate) }) : row.amount === null ? appText("missingPrice") : money(row.amount)}</td>
            <td>{row.priceDate ? <time dateTime={row.priceDate}>{displayDate(row.priceDate)}</time> : row.amount === null && !beforeHistory ? appText("missing") : "—"}</td>
          </tr>;
        })}</tbody>
      </DataTable>
    </details>
  </>;
}
