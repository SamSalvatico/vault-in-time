import { formatDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import type { ReturnReport } from "@financial-life/domain/returns";
import { InvestmentReturnReport } from "./InvestmentReturnReport.tsx";
import type { RealizedReport as RealizedReportData } from "@financial-life/domain/realized";
import { RealizedReport } from "./RealizedReport.tsx";
import { DateInput } from "./DateInput.tsx";
import { InstrumentDetails, type InstrumentSelection } from "./InstrumentDetails.tsx";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type {
  Account,
  HoldingsReport,
  WealthPoint,
  PeriodComparison,
} from "@financial-life/domain/contracts";
import { assetTypes, exposureLabels } from "@financial-life/domain/contracts";
import { displayDate, parseDate } from "@financial-life/domain/input";
import { request } from "./api.ts";
import { usePensions, PensionSummary } from "./Pensions.tsx";
import { AllocationReport, HistoryChart, ProfitLossReport } from "./ReportCharts.tsx";
import { reportRange, type RangePreset } from "./report-data.ts";
import { holdingsTable, cashValuationsTable, wealthTable } from "./report-tables.ts";
import { TableControls, SortHeader, useTableView } from "./TableControls.tsx";

type ReportPeriod = { from: string; to: string };
type ReportSettings = ReportPeriod & { accountId: string; asset: string; cash: boolean };
type ReportOrigin = { draft: ReportSettings; applied: ReportSettings; openSections: string[] };
type ReportLoad = {
  preset?: RangePreset | "history";
  settings?: ReportSettings;
  periodBeforeDrag?: ReportPeriod;
  refresh?: boolean;
};
const reportPresets = [
  ["6months", "last6Months"], ["12months", "last12Months"],
  ["month", "thisMonth"], ["year", "thisYear"], ["history", "allRecordedHistory"],
] as const;

function selectedInstrument(): InstrumentSelection | null {
  const query = new URLSearchParams(location.search);
  const id = query.get("instrument");
  if (query.get("view") !== "reports" || !id) return null;
  const dates = reportRange("12months", new Date());
  return { id, from: query.get("from") || dates.from, to: query.get("to") || dates.to, accountId: query.get("accountId") ?? "" };
}

function ReportSection({ id, title, context, initialOpen = false, children }: {
  id: string; title: string; context?: string; initialOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  return <details className="report-section" data-report={id} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><h2>{title}</h2>{context && <span className="report-section-context">{context}</span>}</summary>
    <div className="report-section-content">{children}</div>
  </details>;
}

export function Reports({
  accounts,
  revision,
}: {
  accounts: Account[];
  revision: number;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  const [instrument, setInstrument] = useState(selectedInstrument);
  const [initialRange] = useState(() => instrument ?? reportRange("12months", new Date()));
  const [origin] = useState<ReportOrigin | undefined>(() => instrument ? window.history.state?.finoraReportOrigin : undefined);
  const previousLink = useRef<HTMLAnchorElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reports = useRef<HTMLElement>(null);
  const focusOnReturn = useRef(false);
  useEffect(() => {
    const update = () => setInstrument(selectedInstrument());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  useEffect(() => {
    if (!instrument && focusOnReturn.current) {
      focusOnReturn.current = false;
      (previousLink.current?.isConnected ? previousLink.current : heading.current)?.focus();
    }
  }, [instrument]);
  const [from, setFrom] = useState(origin?.draft.from ?? displayDate(initialRange.from)),
    [to, setTo] = useState(origin?.draft.to ?? displayDate(initialRange.to)),
    [account, setAccount] = useState(origin?.draft.accountId ?? instrument?.accountId ?? ""),
    [asset, setAsset] = useState(origin?.draft.asset ?? ""),
    [cash, setCash] = useState(origin?.draft.cash ?? true),
    [sourceOpen, setSourceOpen] = useState(origin?.openSections.includes("holdings") ?? false);
  const [report, setReport] = useState<HoldingsReport | null>(null),
    [series, setSeries] = useState<WealthPoint[]>([]),
    [comparison, setComparison] = useState<PeriodComparison | null>(null),
    [returns, setReturns] = useState<ReturnReport | null>(null),
    [realized, setRealized] = useState<RealizedReportData | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const pension = usePensions(revision);
  const included = pension.preferences?.reports ?? false;
  const serial = useRef(0);
  const [applied, setApplied] = useState<ReportSettings>();
  const [previousPeriod, setPreviousPeriod] = useState<ReportPeriod>();
  async function load({ preset, settings, periodBeforeDrag, refresh = false }: ReportLoad = {}) {
    const sequence = ++serial.current;
    setLoading(true);
    setError("");
    try {
      const scope = settings ?? { accountId: account, asset, cash };
      const filter = new URLSearchParams({ includeCash: String(scope.cash), includePensions: String(included) });
      if (scope.accountId) filter.set("accountIds", scope.accountId);
      if (scope.asset) filter.set("assetTypes", scope.asset);
      let start: string, end: string;
      if (preset === "history") {
        const history = await request<{ from: string | null; to: string | null }>(
          "/api/reports/history?" + filter,
        );
        if (sequence !== serial.current) return;
        if (!history.from || !history.to)
          throw new Error("No recorded history matches these filters.");
        start = history.from;
        const today = reportRange("12months", new Date()).to;
        end = history.to > today ? history.to : today;
        setFrom(displayDate(start));
        setTo(displayDate(end));
      } else if (preset) {
        const dates = reportRange(preset, new Date());
        start = dates.from;
        end = dates.to;
        setFrom(displayDate(start));
        setTo(displayDate(end));
      } else {
        start = settings?.from ?? parseDate(from);
        end = settings?.to ?? parseDate(to);
      }
      const range = new URLSearchParams(filter);
      range.set("from", start);
      range.set("to", end);
      const held = new URLSearchParams(filter);
      held.set("date", end);
      const [r, s, c, realizedResult, returnResult] = await Promise.all([
        request<HoldingsReport>("/api/reports/holdings?" + held),
        request<WealthPoint[]>("/api/reports/wealth?" + range),
        request<PeriodComparison>("/api/reports/comparison?" + range),
        request<RealizedReportData>("/api/reports/realized?" + range),
        request<ReturnReport>("/api/reports/returns?" + range),
      ]);
      if (sequence === serial.current) {
        setReport(r);
        setSeries(s);
        setComparison(c);
        setRealized(realizedResult);
        setReturns(returnResult);
        setApplied({ ...scope, from: start, to: end });
        const periodChanged = applied?.from !== start || applied?.to !== end;
        if (periodChanged || (!refresh && !periodBeforeDrag)) setPreviousPeriod(periodBeforeDrag);
      }
    } catch (e) {
      if (sequence === serial.current) setError((e as Error).message);
    } finally {
      if (sequence === serial.current) setLoading(false);
    }
  }
  function applyChartPeriod(settings: ReportSettings, periodBeforeDrag?: ReportPeriod) {
    setFrom(displayDate(settings.from));
    setTo(displayDate(settings.to));
    void load({ settings, periodBeforeDrag });
  }
  useEffect(() => {
    void load({ settings: applied ? undefined : origin?.applied, refresh: true });
    return () => {
      serial.current++;
    };
  }, [revision, included]);
  const holdingsDefinition = holdingsTable(report?.holdings ?? []);
  const cashDefinition = cashValuationsTable(report?.cash ?? []);
  const wealthDefinition = wealthTable(series);
  const holdingsView = useTableView(holdingsDefinition, report?.holdings ?? []);
  const cashView = useTableView(cashDefinition, report?.cash ?? []);
  const wealthView = useTableView(wealthDefinition, series);
  const missingDates = series.filter(point => point.missing.length && (point.date === comparison?.from || point.date === report?.date));
  const incompleteHistory = series.some(point => !point.complete);
  const firstPoint = series[0];
  const lastPoint = series.at(-1);
  const initiallyOpen = (id: string) => origin?.openSections.includes(id) ?? id === "history";

  function instrumentLink(id: string, name: string) {
    if (!applied) return name;
    const selection = { id, from: applied.from, to: applied.to, accountId: applied.accountId };
    const href = "?" + new URLSearchParams({ view: "reports", instrument: id, from: selection.from, to: selection.to, accountId: selection.accountId });
    return <a href={href} onClick={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      previousLink.current = event.currentTarget;
      focusOnReturn.current = true;
      const openSections = Array.from(reports.current?.querySelectorAll<HTMLDetailsElement>("details[data-report][open]") ?? [], node => node.dataset.report!);
      const finoraReportOrigin: ReportOrigin = { draft: { from, to, accountId: account, asset, cash }, applied, openSections };
      window.history.pushState({ finoraReportOrigin }, "", href);
      setInstrument(selection);
    }}>{name}</a>;
  }

  function backToReports(event: MouseEvent<HTMLAnchorElement>) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    focusOnReturn.current = true;
    if (window.history.state?.finoraReportOrigin) window.history.back();
    else {
      window.history.replaceState(null, "", "?view=reports");
      setInstrument(null);
    }
  }

  return <>
    {instrument && <InstrumentDetails key={instrument.id} selection={instrument} accounts={accounts} revision={revision} onBack={backToReports} />}
    <section ref={reports} hidden={!!instrument}>
      <h1 ref={heading} tabIndex={-1}>{appText("reports")}</h1>
      <p className="report-intro">{appText("compareRecordedCashAndInvestmentsOverTime")}</p>
      <div className="report-period-panel">
      <form
        className="report-filters"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="field-date">{appText("fromDate")}<DateInput label={appText("fromDate")} value={from} onChange={setFrom} />
        </label>
        <label className="field-date">{appText("toDate")}<DateInput label={appText("toDate")} value={to} onChange={setTo} />
        </label>
        <label>{appText("reportAccount")}<select value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">{appText("allAccounts")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>{appText("reportAssetType")}<select value={asset} onChange={(e) => setAsset(e.target.value)}>
            <option value="">{appText("allInvestments")}</option>
            {assetTypes.map((t) => (
              <option key={t} value={t}>
                {t.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={cash}
            onChange={(e) => setCash(e.target.checked)}
          />{appText("includeCash")}</label>
        <button className="primary" disabled={loading}>{appText("updateReports")}</button>
      </form>
      {pension.error}
      {pension.toggle("reports")}
      <div className="report-shortcuts report-presets" role="group" aria-label={appText("reportDateShortcuts")}>
        {reportPresets.map(([preset, label]) => <button key={preset} type="button" disabled={loading} onClick={() => void load({ preset })}>{appText(label)}</button>)}
      </div>
      <label className="field report-presets-compact">{appText("reportDateShortcuts")}
        <select value="" disabled={loading} onChange={event => {
          const selection = reportPresets.find(([preset]) => preset === event.currentTarget.value);
          if (selection) void load({ preset: selection[0] });
        }}>
          <option value="" disabled>{appText("choose")}</option>
          {reportPresets.map(([preset, label]) => <option key={preset} value={preset}>{appText(label)}</option>)}
        </select>
      </label>
      </div>
      {error && (
        <p className="error-list" role="alert">
          {error}
          {report
            ? appText("showingThePreviousReportUntilAValidUpdate")
            : ""}
        </p>
      )}
      {loading && (
        <p role="status" className="loading">{appText("loadingRecordedHistory")}</p>
      )}
      {report && (
        <div aria-busy={loading} className={loading ? "report-pending" : ""}>
          {applied && <p className="field-help report-applied"><time dateTime={applied.from}>{displayDate(applied.from)}</time> – <time dateTime={applied.to}>{displayDate(applied.to)}</time> · {applied.accountId ? accounts.find(account => account.id === applied.accountId)?.name ?? applied.accountId : appText("allAccounts")} · {applied.asset ? applied.asset.toUpperCase() : appText("allInvestments")} · {applied.cash ? appText("cashIncluded") : appText("cashExcluded")}</p>}
          <dl className="comparison">
            <div>
              <dt>{appText("startingValue")}</dt>
              <dd>{money(comparison?.startingValue)}</dd>
            </div>
            <div className="comparison-ending">
              <dt>{report.complete ? appText("endingValue") : appText("endingValueKnownSubtotal")}</dt>
              <dd data-testid="report-ending-value">{money(report.complete ? report.total : report.knownSubtotal)}</dd>
            </div>
            <div>
              <dt>{appText("wealthChange")}</dt>
              <dd data-testid="report-wealth-change">{money(comparison?.absoluteChange)}{comparison?.percentageChange != null && <> · {formatNumber(comparison.percentageChange)}%</>}</dd>
            </div>
          </dl>
          {firstPoint && lastPoint && <DataTable className="report-component-values" scrollClassName="report-component-scroll" aria-label={appText("reportComponentValues")}>
            <thead><tr>
              <th scope="col">{appText("reportComponentValues")}</th>
              <th scope="col" className="numeric">{appText("startingValue")}</th>
              <th scope="col" className="numeric">{appText("endingValue")}</th>
            </tr></thead>
            <tbody>
              {included && <tr><th scope="row">{appText("pensionFunds")}</th><td className="numeric">{money(firstPoint.pensionValue ?? "0")}</td><td className="numeric">{money(lastPoint.pensionValue ?? "0")}</td></tr>}
              {applied?.cash && <tr><th scope="row">{appText("cash")}</th><td className="numeric">{money(firstPoint.cashValue)}</td><td className="numeric">{money(lastPoint.cashValue)}</td></tr>}
              <tr><th scope="row">{appText("investments")}</th><td className="numeric">{money(firstPoint.investmentValue)}</td><td className="numeric">{money(lastPoint.investmentValue)}</td></tr>
            </tbody>
          </DataTable>}
          {incompleteHistory && <div className="notice" data-testid="valuation-status">
            <p>{!report.complete ? appText("incompleteValuation") : appText("someDatesHaveMissingObservations")}{comparison?.absoluteChange === null && appText("wealthChangeIsUnavailable")}</p>
            {!!missingDates.length && <details className="record-details">
              <summary>{appText("missingObservations")}</summary>
              {missingDates.map(point => <section key={point.date} aria-label={appText("value1DateValue2", { value1: point.date === report.date ? "End" : "Start", value2: displayDate(point.date) })}>
                <h3>{displayDate(point.date)}</h3>
                <ul>{point.missing.map(reason => <li key={reason}>{reason}</li>)}</ul>
              </section>)}
            </details>}
          </div>}
          {comparison?.percentageChange === null && comparison.absoluteChange !== null && <p className="field-help">{appText("startingValueIsZeroPercentageChangeIsUnavailable")}</p>}
          {included && <section className="pension-panel"><PensionSummary funds={pension.funds} date={report.date} included/></section>}
          <ReportSection id="history" title={appText("assetHistory")} initialOpen={initiallyOpen("history")}>
            {series.length > 1 && <div className="history-chart-controls">
              <span className="field-help history-chart-hint">{appText("dragAcrossTheChartToSelectDates")}</span>
              {applied && previousPeriod && <button type="button" disabled={loading}
                onClick={event => {
                  if (document.activeElement === event.currentTarget) {
                    event.currentTarget.closest("details")?.querySelector("summary")?.focus();
                  }
                  applyChartPeriod({ ...applied, ...previousPeriod });
                }}>{appText("restorePreviousPeriod")}</button>}
            </div>}
            <HistoryChart series={series} onSelect={applied && !loading ? (from, to) => applyChartPeriod(
              { from, to, accountId: account, asset, cash },
              { from: applied.from, to: applied.to },
            ) : undefined} />
            <details className="report-detail-disclosure" data-report="holdings" open={sourceOpen} onToggle={event => setSourceOpen(event.currentTarget.open)}>
              <summary>{appText("viewSourceData")}</summary>
              <h3>{appText("datedHoldings")}</h3>
          <TableControls definition={holdingsDefinition} view={holdingsView} reportOnly />
          <DataTable aria-label={appText("datedHoldings")}>
              <thead>
                <tr>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "instrumentName")!} view={holdingsView}>{appText("accountInstrument")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "quantity")!} view={holdingsView}>{appText("quantityNominal")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "averageCost")!} view={holdingsView}>{appText("averageCost")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "remainingCost")!} view={holdingsView}>{appText("purchaseCost")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "value")!} view={holdingsView}>{appText("recordedValue")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "unrealizedProfitLoss")!} view={holdingsView}>{appText("unrealizedPL")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "quote")!} view={holdingsView}>{appText("recordedQuote")}</SortHeader>
                  <SortHeader field={holdingsDefinition.fields.find(field => field.id === "priceDate")!} view={holdingsView}>{appText("priceDate")}</SortHeader>
                </tr>
              </thead>
              <tbody>
                {holdingsView.rows.map((h) => (
                  <tr key={h.accountId + h.instrumentId}>
                    <td>
                      {h.instrumentName}
                      <small>
                        {h.accountName} · {h.assetType} · {exposureLabels[h.exposure]}
                      </small>
                    </td>
                    <td className="numeric">
                      {formatNumber(h.quantity)}
                      {h.quotation === "percentage" ? appText("nominal") : ""}
                    </td>
                    <td className="numeric">
                      {formatNumber(h.averageCost)}
                    </td>
                    <td className="numeric">{money(h.remainingCost)}</td>
                    <td className="numeric">{money(h.value)}</td>
                    <td className="numeric">{money(h.unrealizedProfitLoss)}</td>
                    <td className="numeric">
                      {formatNumber(h.quote)}
                      {h.quote !== null && <small>{h.quotation === "percentage" ? appText("ofNominal") : appText("eurPerUnit")}</small>}
                    </td>
                    <td>
                      {h.priceDate
                        ? displayDate(h.priceDate)
                        : h.quantity === "0"
                          ? appText("notNeeded")
                          : appText("missing")}
                    </td>
                  </tr>
                ))}
              </tbody>
          </DataTable>
          {!report.holdings.length && (
            <p className="empty">{appText("noHoldingsInThisSelection")}</p>
          )}
          <h3>{appText("cashBalancesAndSourceSnapshots")}</h3>
          <TableControls definition={cashDefinition} view={cashView} reportOnly />
          {!report.cash.length && <p className="empty">{appText("noCashBalancesInThisSelection")}</p>}
          {report.cash.length > 0 && (
            <>
              <DataTable aria-label={appText("cashValuations")}>
                  <thead>
                    <tr>
                      <SortHeader field={cashDefinition.fields.find(field => field.id === "accountId")!} view={cashView}>{appText("account")}</SortHeader>
                      <SortHeader field={cashDefinition.fields.find(field => field.id === "value")!} view={cashView}>{appText("balance")}</SortHeader>
                      <SortHeader field={cashDefinition.fields.find(field => field.id === "sourceDate")!} view={cashView}>{appText("snapshotDate")}</SortHeader>
                    </tr>
                  </thead>
                  <tbody>
                    {cashView.rows.map((c) => (
                      <tr key={c.accountId}>
                        <td>{c.accountName}</td>
                        <td className="numeric">{c.value === null ? appText("unknown") : money(c.value)}{c.calculated && <small>{appText("calculated")}</small>}</td>
                        <td>
                          {c.sourceDate ? displayDate(c.sourceDate) : appText("missing")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
              </DataTable>
            </>
          )}
          <h3>{appText("underlyingObservationsLengthDates", { length: (series.length ?? "") })}</h3>
          <TableControls definition={wealthDefinition} view={wealthView} reportOnly />
            <DataTable aria-label={appText("wealthObservations")} scrollClassName="date-table">
                <thead>
                  <tr>
                    <SortHeader field={wealthDefinition.fields.find(field => field.id === "date")!} view={wealthView}>{appText("date")}</SortHeader>
                    <SortHeader field={wealthDefinition.fields.find(field => field.id === "investmentValue")!} view={wealthView}>{appText("investments")}</SortHeader>
                    <SortHeader field={wealthDefinition.fields.find(field => field.id === "cashValue")!} view={wealthView}>{appText("cash")}</SortHeader>
                    {included && <th>{appText("pensionFunds")}</th>}
                    <SortHeader field={wealthDefinition.fields.find(field => field.id === "total")!} view={wealthView}>{appText("combinedValuation")}</SortHeader>
                    <th>{appText("sourceObservations")}</th>
                  </tr>
                </thead>
                <tbody>
                  {wealthView.rows.map((point) => (
                    <tr key={point.date}>
                      <td>{displayDate(point.date)}</td>
                      <td className="desktop-numeric">{money(point.investmentValue)}</td>
                      <td className="desktop-numeric">{money(point.cashValue)}</td>
                      {included && <td className="desktop-numeric">{money(point.pensionValue ?? "0")}</td>}
                      <td className="desktop-numeric">
                        {point.complete
                          ? money(point.total)
                          : "Incomplete · known subtotal " +
                            money(point.knownSubtotal)}
                      </td>
                      <td>
                        {point.sources.map((s) => (
                          <small key={s.component}>
                            {s.component}:{" "}
                            {s.date ? displayDate(s.date) : appText("missing")}
                          </small>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
            </DataTable>
            </details>
          </ReportSection>
          <ReportSection id="allocation" title={appText("allocationAndConcentration")} initialOpen={initiallyOpen("allocation")}>
            <AllocationReport report={report} />
          </ReportSection>
          <ReportSection id="profit-loss" title={appText("unrealizedProfitLoss")} initialOpen={initiallyOpen("profit-loss")} context={money(report.unrealizedProfitLoss)}>
            <ProfitLossReport report={report} />
          </ReportSection>
          {returns && <ReportSection id="investment-return" title={appText("investmentReturn")} initialOpen={initiallyOpen("investment-return")} context={money(returns.total.gain)}>
            <InvestmentReturnReport report={returns} instrumentLink={instrumentLink} />
          </ReportSection>}
          {realized && <ReportSection id="realized-profit-loss" title={appText("realizedProfitLoss")} initialOpen={initiallyOpen("realized-profit-loss")} context={money(realized.total.profitLoss)}>
            <RealizedReport report={realized} />
          </ReportSection>}
          <details className="report-detail-disclosure">
            <summary>{appText("howReportsAreCalculated")}</summary>
            <dl className="report-methodology">
              <dt>{appText("assetHistoryAndWealthChange")}</dt>
              <dd>{appText("vaultInTimeUsesEndOfDayValues")}</dd>
              <dt>{appText("allocationAndUnrealizedProfitLoss")}</dt>
              <dd>{appText("bothUseHoldingsAtTheEndOfThe")}</dd>
              <dt>{appText("investmentReturn")}</dt>
              <dd>{appText("openingValueUsesTheDayBeforeThePeriod")}</dd>
              <dt>{appText("realizedProfitLoss")}</dt>
              <dd>{appText("vaultInTimeSubtractsWeightedAveragePurchaseCost")}</dd>
            </dl>
          </details>
        </div>
      )}
    </section>
  </>;
}
