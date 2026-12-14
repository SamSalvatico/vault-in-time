import { formatDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import type { Account } from "@financial-life/domain/contracts";
import type { InstrumentReport } from "@financial-life/domain/realized";
import { purchaseCost } from "@financial-life/domain/finance";
import { displayDate } from "@financial-life/domain/input";
import { request } from "./api.ts";
import { reportRange } from "./report-data.ts";
import { newestFirst } from "./table-query.ts";

export type InstrumentSelection = { id: string; accountId: string; from: string; to: string };

export function InstrumentDetails({ selection, accounts, revision, onBack }: {
  selection: InstrumentSelection;
  accounts: Account[];
  revision: number;
  onBack: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  const [period, setPeriod] = useState<"report" | "6months" | "history">("report");
  const [result, setResult] = useState<InstrumentReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    const controller = new AbortController();
    const dates = period === "report" ? selection : reportRange("6months", new Date());
    const query = new URLSearchParams({ to: dates.to });
    if (period === "history") query.set("history", "true");
    else query.set("from", dates.from);
    if (selection.accountId) query.set("accountIds", selection.accountId);
    setLoading(true);
    setError("");
    request<InstrumentReport>(`/api/reports/instruments/${encodeURIComponent(selection.id)}?${query}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [selection, period, revision, retry]);

  const accountName = (id: string) => accounts.find(account => account.id === id)?.name ?? id;
  const quote = (value: string | null) => value === null ? "Unavailable" : result?.instrument.quotation === "percentage" ? `${formatNumber(value)}%` : money(value);
  const gain = (amount: string, percentage: string | null) => <>{money(amount)}<small>{percentage === null ? appText("unavailable") : <span className="exact-value">{appText("value1", { value1: formatNumber(percentage) })}</span>}</small></>;

  return <section>
    <a href="?view=reports" onClick={onBack}>{appText("backToReports")}</a>
    <h1 ref={heading} tabIndex={-1}>{result?.instrument.name ?? appText("instrumentDetails")}</h1>
    <p>{selection.accountId ? accountName(selection.accountId) : appText("allAccounts")} · <time dateTime={result?.from ?? selection.from}>{displayDate(result?.from ?? selection.from)}</time> – <time dateTime={result?.to ?? selection.to}>{displayDate(result?.to ?? selection.to)}</time></p>
    <div className="report-shortcuts" role="group" aria-label={appText("instrumentPeriod")}>
      <button type="button" aria-pressed={period === "report"} disabled={loading} onClick={() => setPeriod("report")}>{appText("reportPeriod")}</button>
      <button type="button" aria-pressed={period === "6months"} disabled={loading} onClick={() => setPeriod("6months")}>{appText("last6Months")}</button>
      <button type="button" aria-pressed={period === "history"} disabled={loading} onClick={() => setPeriod("history")}>{appText("allHistory")}</button>
    </div>
    {loading && <p role="status">{appText("loadingInstrumentRecords")}</p>}
    {error && <div role="alert" className="error-list"><p>{error}{result && appText("showingThePreviousPeriod")}</p><button onClick={() => setRetry(value => value + 1)}>{appText("retry")}</button></div>}
    {result && <div aria-busy={loading} className={loading ? "report-pending" : undefined}>
      <h2>{appText("holdingsAtValue1", { value1: displayDate(result.to) })}</h2>
      {result.holdings.length ? <DataTable aria-label={appText("instrumentHoldings")}>
        <thead><tr><th>{appText("account")}</th><th className="numeric">{appText("quantityNominal")}</th><th className="numeric">{appText("purchaseCost")}</th><th className="numeric">{appText("recordedValue")}</th><th className="numeric">{appText("unrealizedPL")}</th><th className="numeric">{appText("price")}</th><th>{appText("priceDate")}</th></tr></thead>
        <tbody>{result.holdings.map(row => <tr key={row.accountId}>
          <td>{row.accountName}{row.firstTrackedDate && <small>{appText("firstTrackedDate", { date: displayDate(row.firstTrackedDate) })}</small>}</td>
          <td className="numeric">{formatNumber(row.quantity)}</td><td className="numeric">{money(row.remainingCost)}</td>
          <td className="numeric">{money(row.value)}</td><td className="numeric">{money(row.unrealizedProfitLoss)}</td>
          <td className="numeric">{quote(row.quote)}</td><td>{row.priceDate ? <time dateTime={row.priceDate}>{displayDate(row.priceDate)}</time> : row.quantity === "0" ? "—" : appText("missing")}</td>
        </tr>)}</tbody>
      </DataTable> : <p className="empty">{appText("noHoldingsAtThisDate")}</p>}

      <h2>{appText("salesAndRedemptions")}</h2>
      {result.disposals.length ? <>
        <DataTable className="instrument-sales" aria-label={appText("instrumentSalesAndRedemptions")}>
            <thead><tr><th>{appText("dateAndAccount")}</th><th className="numeric">{appText("gainBeforeDisposalFees")}</th><th className="numeric">{appText("recordedGain")}</th><th className="numeric">{appText("disposalTaxEstimate")}</th></tr></thead>
            <tbody>{newestFirst(result.disposals).map(row => <tr key={row.transactionId}>
              <td>
                <time dateTime={row.date}>{displayDate(row.date)}</time><small>{row.accountName} · {row.action === "sell" ? appText("sale") : appText("redemption")}</small>
                <details className="record-details">
                  <summary>{appText("tradeDetails")}</summary>
                  <dl>
                    <dt>{appText("quantityNominal")}</dt><dd className="exact-value">{formatNumber(row.quantity)}</dd>
                    <dt>{appText("quote")}</dt><dd className="exact-value">{quote(row.quote)}</dd>
                    <dt>{appText("fee")}</dt><dd className="exact-value">{money(row.fees)}</dd>
                    <dt>{appText("proceedsBeforeWithholdingAndFees")}</dt><dd className="exact-value">{money(row.estimate.grossProceeds)}{row.estimate.proceedsSource === "quote" && <small>{appText("fromQuote")}</small>}</dd>
                    {row.actualTotal !== null && <><dt>{appText("actualSettlement")}</dt><dd className="exact-value">{money(row.actualTotal)}</dd></>}
                    <dt>{appText("allocatedPurchaseCost")}</dt><dd className="exact-value">{money(row.allocatedCost)}</dd>
                    {row.estimate.taxableGain !== null && <><dt>{appText("taxableGainEstimate")}</dt><dd className="exact-value">{money(row.estimate.taxableGain)}</dd></>}
                  </dl>
                </details>
              </td>
              <td className="numeric">{gain(row.gainBeforeSaleFees, row.gainBeforeSaleFeesPercentage)}</td>
              <td className="numeric">{gain(row.profitLoss, row.percentage)}</td>
              <td className="numeric">
                {money(row.estimate.estimatedTax)}
                {row.estimate.missingInput && <small>{row.estimate.missingInput}</small>}
                {row.estimatedAfterTaxGain !== null && <small>{appText("estimatedGainAfterTax")} <span className="exact-value">{money(row.estimatedAfterTaxGain)}</span>
                  {row.estimatedAfterTaxGainPercentage !== null && <span className="exact-value">{appText("value1_a6d4e2c", { value1: formatNumber(row.estimatedAfterTaxGainPercentage) })}</span>}
                </small>}
              </td>
            </tr>)}</tbody>
        </DataTable>
      </> : <p className="empty">{appText("noSalesOrRedemptionsInThisPeriod")}</p>}

      <h2>{appText("purchases")}</h2>
      {result.purchases.length ? <DataTable aria-label={appText("instrumentPurchases")}>
        <thead><tr><th>{appText("date")}</th><th>{appText("account")}</th><th className="numeric">{appText("quantityNominal")}</th><th className="numeric">{appText("quote")}</th><th className="numeric">{appText("fee")}</th><th className="numeric">{appText("purchaseCost")}</th></tr></thead>
        <tbody>{newestFirst(result.purchases).map(row => <tr key={row.id}>
          <td><time dateTime={row.date}>{displayDate(row.date)}</time></td><td>{accountName(row.accountId)}</td><td className="numeric">{formatNumber(row.quantity)}</td>
          <td className="numeric">{quote(row.quote)}</td><td className="numeric">{money(row.fee)}</td><td className="numeric">{money(purchaseCost(row, result.instrument.quotation))}</td>
        </tr>)}</tbody>
      </DataTable> : <p className="empty">{appText("noPurchasesInThisPeriod")}</p>}

      <h2>{appText("dividendsAndCoupons")}</h2>
      {result.income.length ? <DataTable aria-label={appText("instrumentDividendsAndCoupons")}>
        <thead><tr><th>{appText("date")}</th><th>{appText("account")}</th><th>{appText("type")}</th><th className="numeric">{appText("amount")}</th></tr></thead>
        <tbody>{newestFirst(result.income).map(row => <tr key={row.id}>
          <td><time dateTime={row.date}>{displayDate(row.date)}</time></td><td>{accountName(row.accountId)}</td><td>{row.paymentType === "dividend" ? appText("dividend") : appText("coupon")}</td><td className="numeric">{money(row.amount)}</td>
        </tr>)}</tbody>
      </DataTable> : <p className="empty">{appText("noDividendsOrCouponsInThisPeriod")}</p>}
    </div>}
  </section>;
}
