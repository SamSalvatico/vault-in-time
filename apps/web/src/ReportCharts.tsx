import { formatDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { useState, type PointerEvent } from "react";
import { useDesktop } from "./useDesktop.ts";
import {
  ResponsiveContainer, LineChart, ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, BarChart, Bar, Cell, ReferenceArea, ReferenceLine, Text,
  getRelativeCoordinate, usePlotArea, useXAxisInverseDataSnapScale,
} from "recharts";
import type { HoldingsReport, WealthPoint } from "@financial-life/domain/contracts";
import { displayDate } from "@financial-life/domain/input";

import { allocationGroups, instrumentProfitLoss } from "./report-data.ts";
import { allocationTable, profitLossTable } from "./report-tables.ts";
import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";

type SelectPeriod = (from: string, to: string) => void;

function HistoryRangeSelection({ onSelect }: { onSelect: SelectPeriod }) {
  const plot = usePlotArea();
  const dateAtX = useXAxisInverseDataSnapScale();
  const [drag, setDrag] = useState<{ start: string; end: string } | null>(null);
  if (!plot || !dateAtX || plot.width <= 0 || plot.height <= 0) return null;

  const dateAtPointer = (event: PointerEvent<SVGRectElement>) => {
    const { relativeX } = getRelativeCoordinate(event);
    const date = dateAtX(plot.x + Math.max(0, Math.min(relativeX, plot.width)));
    return typeof date === "string" ? date : undefined;
  };

  return <>
    {drag && drag.start !== drag.end && <ReferenceArea
      x1={drag.start} x2={drag.end}
      fill="var(--accent)" fillOpacity={0.14} stroke="var(--accent)" strokeOpacity={0.5}
      pointerEvents="none"
    />}
    <rect {...plot} className="history-chart-drag" fill="transparent" aria-hidden="true"
      onPointerDown={event => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        const date = dateAtPointer(event);
        if (!date) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ start: date, end: date });
      }}
      onPointerMove={event => {
        if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const date = dateAtPointer(event);
        if (date && date !== drag.end) setDrag({ start: drag.start, end: date });
      }}
      onPointerUp={event => {
        if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const date = dateAtPointer(event);
        setDrag(null);
        if (!date || date === drag.start) return;
        if (drag.start < date) onSelect(drag.start, date);
        else onSelect(date, drag.start);
      }}
      onLostPointerCapture={() => setDrag(null)}
    />
  </>;
}

export function HistoryChart({ series, onSelect, presentation }: {
  series: WealthPoint[]; onSelect?: SelectPeriod; presentation?: "overview";
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const compact = presentation === "overview";
  const Chart = compact ? ComposedChart : LineChart;
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  const compactNumber = new Intl.NumberFormat(appLanguage === "it" ? "it-IT" : "en-GB", { notation: "compact", maximumFractionDigits: 1 });
  const compactDate = new Intl.DateTimeFormat(appLanguage === "it" ? "it-IT" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const chart = series.map(point => ({
    ...point,
    totalPlot: point.total === null ? null : Number(point.total),
    investmentPlot: point.investmentValue === null ? null : Number(point.investmentValue),
    cashPlot: point.cashValue === null ? null : Number(point.cashValue),
  }));
  return <div className={compact ? "chart overview-history-chart" : "chart"} role={compact ? "group" : "img"} aria-label={appText("financialAssetsOverTimeTotalInvestmentsAndCash")}>
    <ResponsiveContainer width="100%" height={compact ? 164 : 300} minWidth={0}>
      <Chart data={chart} margin={compact ? { top: 10, right: 0, left: 22, bottom: 0 } : { top: 12, right: 56, left: 8, bottom: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis className="exact-value" dataKey="date" tickFormatter={compact ? date => compactDate.format(new Date(date)) : displayDate}
          minTickGap={compact ? 36 : 70} interval={compact ? "preserveStartEnd" : undefined} axisLine={!compact} tickLine={!compact} />
        <YAxis className="exact-value" width={compact ? 54 : 85} orientation={compact ? "right" : "left"}
          domain={compact ? ["auto", "auto"] : undefined} axisLine={!compact} tickLine={!compact}
          tickFormatter={compact ? value => compactNumber.format(value) : formatNumber} />
        <Tooltip filterNull={!compact} content={({ active, label }) => {
          const point = chart.find(point => point.date === label);
          return active && point ? <div className="chart-tooltip" role={compact ? "status" : undefined}>
            <strong><time dateTime={point.date}>{displayDate(point.date)}</time></strong>
            <p>{appText("totalValue1", { value1: money(point.total) })}</p>
            <p>{appText("investmentsValue1", { value1: money(point.investmentValue) })}</p>
            <p>{appText("cashValue1", { value1: money(point.cashValue) })}</p>
            {point.sources.map(source => <small key={source.component}>{source.component}: {source.date ? <time dateTime={source.date}>{displayDate(source.date)}</time> : appText("missing")}</small>)}
          </div> : null;
        }} />
        {compact ? <Area type="stepAfter" dataKey="totalPlot" stroke="var(--ink)" strokeWidth={2} baseValue="dataMin"
          fill="var(--signal-colors-selected)" connectNulls={false} isAnimationActive={false}
          dot={({ index, cx, cy }) => {
            if (cx === undefined || cy === undefined || chart[index]?.totalPlot == null) return null;
            const isolated = chart[index - 1]?.totalPlot == null && chart[index + 1]?.totalPlot == null;
            return (isolated || index === chart.length - 1)
              ? <circle cx={cx} cy={cy} r={3.5} fill="var(--brand)" stroke="var(--ink)" />
              : null;
          }} /> : <>
          <Legend />
          <Line type="stepAfter" dataKey="totalPlot" name="Total (EUR)" stroke="var(--accent)" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false} />
          <Line type="stepAfter" dataKey="investmentPlot" name="Investments (EUR)" stroke="var(--ink)" strokeDasharray="7 4" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
          <Line type="stepAfter" dataKey="cashPlot" name="Cash (EUR)" stroke="var(--warning)" strokeDasharray="2 4" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
          {onSelect && series.length > 1 && <HistoryRangeSelection onSelect={onSelect} />}
        </>}
      </Chart>
    </ResponsiveContainer>
  </div>;
}

// Exact amounts remain in the adjacent table; native numbers are only chart geometry.
function SignedBars({ rows, profitLoss = false }: {
  rows: { id: string; label: string; amount: string | null; partial: boolean }[];
  profitLoss?: boolean;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  const desktop = useDesktop();
  const labelWidth = desktop ? 220 : 150;
  const rowHeight = desktop ? Math.max(44, ...rows.map(row => Math.ceil(row.label.length / 24) * 16 + 16)) : 38;
  const data = rows.map(row => ({ ...row, plot: row.amount === null ? null : Number(row.amount) }));
  return <div className="table-scroll" aria-hidden="true">
    <div className="grouped-chart" style={{ height: Math.max(150, rows.length * rowHeight + 45) }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={data} layout="vertical" margin={{ top: 8, right: 24, bottom: 8, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid horizontal={false} stroke="var(--border)" />
          <XAxis className="exact-value" type="number" tickFormatter={formatNumber} />
          <YAxis type="category" dataKey="label" width={labelWidth} tick={desktop ? ({ x, y, payload }) =>
            <Text x={Number(x) - 8} y={Number(y)} width={labelWidth - 16} textAnchor="end" verticalAnchor="middle" style={{ fontSize: 12, fill: "var(--muted)" }}>{payload.value}</Text>
            : { fontSize: 12 }} interval={desktop ? 0 : undefined} />
          <Tooltip content={({ active, payload }) => {
            const row = payload?.[0]?.payload as (typeof data)[number] | undefined;
            return active && row ? <div className="chart-tooltip"><strong>{row.label}</strong><p><span className="exact-value">{money(row.amount)}</span>{row.partial ? appText("knownSubtotalIncomplete") : ""}</p></div> : null;
          }} />
          <ReferenceLine x={0} stroke="var(--muted)" />
          <Bar dataKey="plot" name="EUR" isAnimationActive={false} maxBarSize={22}>
            {data.map(row => <Cell key={row.id} fill={profitLoss && Number(row.amount) < 0 ? "var(--error)" : "var(--accent)"} fillOpacity={row.partial ? 0.55 : 1} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  </div>;
}

export function AllocationReport({ report }: { report: HoldingsReport }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  const groups = allocationGroups(report, "exposure");
  const definition = allocationTable(groups);
  const view = useTableView(definition, groups);
  const percentages = groups.length > 0 && groups.every(group => group.percentage !== null);
  return <>
    {groups.length ? <>
      {!percentages && <p className="field-help">{appText("allocationPercentagesAreUnavailable")}</p>}
      <SignedBars rows={groups.map(group => ({ id: group.id, label: group.label, amount: group.value ?? group.knownSubtotal, partial: group.value === null }))} />
      <DataTable aria-label={appText("allocationValues")}>
        <thead><tr>{definition.fields.map((field, index) => <SortHeader key={field.id} field={field} view={view} className={index ? "numeric" : undefined}>{field.label}</SortHeader>)}</tr></thead>
        <tbody>{view.rows.map(group => <tr key={group.id}>
          <td>{group.label}</td>
          <td className="numeric">{money(group.value)}{group.value === null && <small>{appText("knownSubtotalValue1Incomplete", { value1: money(group.knownSubtotal) })}</small>}</td>
          <td className="numeric">{group.percentage === null ? appText("unavailable") : formatNumber(group.percentage) + "%"}</td>
        </tr>)}</tbody>
      </DataTable>
    </> : <p className="empty">{appText("noAssetsInThisSelection")}</p>}
  </>;
}

export function ProfitLossReport({ report }: { report: HoldingsReport }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const groups = instrumentProfitLoss(report);
  const definition = profitLossTable(groups);
  const view = useTableView(definition, groups);
  return <>
    <p className="field-help">{appText("beforeSaleFeesAndTaxes")}</p>
    {groups.length ? <>
      {groups.some(group => group.unrealizedProfitLoss === null) && <p className="incomplete">{appText("someHoldingsAreMissingPrices")}</p>}
      <SignedBars profitLoss rows={groups.map(group => ({ id: group.instrumentId, label: group.instrumentName, amount: group.unrealizedProfitLoss ?? group.knownProfitLoss, partial: group.unrealizedProfitLoss === null }))} />
      <TableControls definition={definition} view={view} reportOnly />
      <DataTable aria-label={appText("instrumentUnrealizedProfitLoss")}>
        <thead><tr>{definition.fields.map((field, index) => <SortHeader key={field.id} field={field} view={view} className={index ? "numeric" : undefined}>{field.label}</SortHeader>)}</tr></thead>
        <tbody>{view.rows.map(group => <tr key={group.instrumentId}>
          <td>{group.instrumentName}</td><td className="numeric">{money(group.remainingCost)}</td>
          <td className="numeric">{money(group.unrealizedProfitLoss)}{group.unrealizedProfitLoss === null && <small>{appText("knownProfitLossValue1Incomplete", { value1: money(group.knownProfitLoss) })}</small>}</td>
        </tr>)}</tbody>
      </DataTable>
    </> : <p className="empty">{appText("noOpenHoldingsAtThisDate")}</p>}
  </>;
}
