import { appLabel } from "@financial-life/i18n";
import { formatDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import type { RealizedAmounts, RealizedReport as Report } from "@financial-life/domain/realized";
import { displayDate } from "@financial-life/domain/input";

import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";
import { realizedAmountFields, realizedDisposalsTable } from "./realized-tables.ts";

function AmountCells({ row }: { row: RealizedAmounts }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  return <>{realizedAmountFields().map(field => <td key={field.id} className="numeric">{field.id === "percentage" ? row.percentage === null ? appText("notAvailable") : formatDecimal(appLanguage, row.percentage) + "%" : money(row[field.id as keyof Omit<RealizedAmounts, "percentage">])}</td>)}</>;
}
export function RealizedReport({ report }: { report: Report }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  const definition = realizedDisposalsTable(report.disposals), view = useTableView(definition, report.disposals);
  return <>
    <dl className="comparison">
      <div><dt>{appText("realizedProfitLoss")}</dt><dd data-testid="realized-profit-loss-total">{money(report.total.profitLoss)}</dd></div>
      <div><dt>{appText("profitLossOnAllocatedCost")}</dt><dd data-testid="realized-profit-loss-percentage">{(report.total.percentage === null ? appText("notAvailable") : formatNumber(report.total.percentage) + "%")}</dd></div>
    </dl>
    {!report.disposals.length ? <p className="empty">{appText("noSalesOrRedemptionsInThisPeriod")}</p> : <>
      <TableControls definition={definition} view={view} reportOnly />
      <DataTable aria-label={appLabel(appText, definition.label)}>
        <thead><tr>{definition.fields.map((field, index) => <SortHeader key={field.id} field={field} view={view} className={index >= 4 ? "numeric" : undefined}>{field.label}</SortHeader>)}</tr></thead>
        <tbody>{view.rows.map(row => <tr key={row.transactionId}>
          <td><time dateTime={row.date}>{displayDate(row.date)}</time><details className="record-details"><summary>{appText("recordDetails")}</summary><p>{appText("transactionIdTransactionid", { transactionId: row.transactionId })}</p><p>{appText("sameDayOrderWithindayorder", { withinDayOrder: row.withinDayOrder })}</p></details></td>
          <td>{row.accountName}</td><td>{row.instrumentName}</td><td>{row.action === "sell" ? appText("sale") : appText("redemption")}</td>
          <td className="numeric">{formatNumber(row.quantity)}</td><AmountCells row={row} />
          <td className="numeric">{row.actualTotal === null ? appText("calculatedFromQuote") : money(row.actualTotal)}</td>
        </tr>)}</tbody>
      </DataTable>
    </>}
  </>;
}
