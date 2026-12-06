import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import type { Account } from "@financial-life/domain/contracts";
import type { InstrumentReport } from "@financial-life/domain/realized";
import { purchaseCost } from "@financial-life/domain/finance";
import { displayDate } from "@financial-life/domain/input";
import { formatNumber, money, request } from "./api.ts";
import { reportRange } from "./report-data.ts";
import { newestFirst } from "./table-query.ts";

export type InstrumentSelection = { id: string; accountId: string; from: string; to: string };

export function InstrumentDetails({ selection, accounts, revision, onBack }: {
  selection: InstrumentSelection;
  accounts: Account[];
  revision: number;
  onBack: MouseEventHandler<HTMLAnchorElement>;
}) {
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
  const gain = (amount: string, percentage: string | null) => <>{money(amount)}<small>{percentage === null ? "Unavailable" : `${formatNumber(percentage)}%`}</small></>;

  return <section>
    <a href="?view=reports" onClick={onBack}>Back to Reports</a>
    <h1 ref={heading} tabIndex={-1}>{result?.instrument.name ?? "Instrument details"}</h1>
    <p>{selection.accountId ? accountName(selection.accountId) : "All accounts"} · {displayDate(result?.from ?? selection.from)} – {displayDate(result?.to ?? selection.to)}</p>
    <div className="report-shortcuts" role="group" aria-label="Instrument period">
      <button type="button" aria-pressed={period === "report"} disabled={loading} onClick={() => setPeriod("report")}>Report period</button>
      <button type="button" aria-pressed={period === "6months"} disabled={loading} onClick={() => setPeriod("6months")}>Last 6 months</button>
      <button type="button" aria-pressed={period === "history"} disabled={loading} onClick={() => setPeriod("history")}>All history</button>
    </div>
    {loading && <p role="status">Loading instrument records…</p>}
    {error && <div role="alert" className="error-list"><p>{error}{result && " Showing the previous period."}</p><button onClick={() => setRetry(value => value + 1)}>Retry</button></div>}
    {result && <div aria-busy={loading} className={loading ? "report-pending" : undefined}>
      <h2>Holdings at {displayDate(result.to)}</h2>
      {result.holdings.length ? <div className="table-scroll"><table aria-label="Instrument holdings">
        <thead><tr><th>Account</th><th>Quantity / nominal</th><th>Purchase cost</th><th>Recorded value</th><th>Unrealized P/L</th><th>Price</th><th>Price date</th></tr></thead>
        <tbody>{result.holdings.map(row => <tr key={row.accountId}>
          <td>{row.accountName}</td><td className="numeric">{formatNumber(row.quantity)}</td><td className="numeric">{money(row.remainingCost)}</td>
          <td className="numeric">{money(row.value)}</td><td className="numeric">{money(row.unrealizedProfitLoss)}</td>
          <td className="numeric">{quote(row.quote)}</td><td>{row.priceDate ? displayDate(row.priceDate) : row.quantity === "0" ? "—" : "Missing"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="empty">No holdings at this date.</p>}

      <h2>Sales and redemptions</h2>
      {result.disposals.length ? <>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Sales and redemptions values">
          <table className="instrument-sales" aria-label="Instrument sales and redemptions">
            <thead><tr><th>Date and account</th><th>Gain before disposal fees</th><th>Recorded gain</th><th>Disposal tax estimate</th></tr></thead>
            <tbody>{newestFirst(result.disposals).map(row => <tr key={row.transactionId}>
              <td>
                {displayDate(row.date)}<small>{row.accountName} · {row.action === "sell" ? "Sale" : "Redemption"}</small>
                <details className="record-details">
                  <summary>Trade details</summary>
                  <dl>
                    <dt>Quantity / nominal</dt><dd>{formatNumber(row.quantity)}</dd>
                    <dt>Quote</dt><dd>{quote(row.quote)}</dd>
                    <dt>Fee</dt><dd>{money(row.fees)}</dd>
                    <dt>Proceeds before withholding and fees</dt><dd>{money(row.estimate.grossProceeds)}{row.estimate.proceedsSource === "quote" && <small>From quote</small>}</dd>
                    {row.actualTotal !== null && <><dt>Actual settlement</dt><dd>{money(row.actualTotal)}</dd></>}
                    <dt>Allocated purchase cost</dt><dd>{money(row.allocatedCost)}</dd>
                    {row.estimate.taxableGain !== null && <><dt>Taxable gain estimate</dt><dd>{money(row.estimate.taxableGain)}</dd></>}
                  </dl>
                </details>
              </td>
              <td className="numeric">{gain(row.gainBeforeSaleFees, row.gainBeforeSaleFeesPercentage)}</td>
              <td className="numeric">{gain(row.profitLoss, row.percentage)}</td>
              <td className="numeric">
                {money(row.estimate.estimatedTax)}
                {row.estimate.missingInput && <small>{row.estimate.missingInput}</small>}
                {row.estimatedAfterTaxGain !== null && <small>Estimated gain after tax {money(row.estimatedAfterTaxGain)}
                  {row.estimatedAfterTaxGainPercentage !== null && ` (${formatNumber(row.estimatedAfterTaxGainPercentage)}%)`}
                </small>}
              </td>
            </tr>)}</tbody>
          </table>
        </div>
      </> : <p className="empty">No sales or redemptions in this period.</p>}

      <h2>Purchases</h2>
      {result.purchases.length ? <div className="table-scroll"><table aria-label="Instrument purchases">
        <thead><tr><th>Date</th><th>Account</th><th>Quantity / nominal</th><th>Quote</th><th>Fee</th><th>Purchase cost</th></tr></thead>
        <tbody>{newestFirst(result.purchases).map(row => <tr key={row.id}>
          <td>{displayDate(row.date)}</td><td>{accountName(row.accountId)}</td><td className="numeric">{formatNumber(row.quantity)}</td>
          <td className="numeric">{quote(row.quote)}</td><td className="numeric">{money(row.fee)}</td><td className="numeric">{money(purchaseCost(row, result.instrument.quotation))}</td>
        </tr>)}</tbody>
      </table></div> : <p className="empty">No purchases in this period.</p>}

      <h2>Dividends and coupons</h2>
      {result.income.length ? <div className="table-scroll"><table aria-label="Instrument dividends and coupons">
        <thead><tr><th>Date</th><th>Account</th><th>Type</th><th>Amount</th></tr></thead>
        <tbody>{newestFirst(result.income).map(row => <tr key={row.id}>
          <td>{displayDate(row.date)}</td><td>{accountName(row.accountId)}</td><td>{row.paymentType === "dividend" ? "Dividend" : "Coupon"}</td><td className="numeric">{money(row.amount)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="empty">No dividends or coupons in this period.</p>}
    </div>}
  </section>;
}
