import { formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useId, useState } from "react";
import { displayDate } from "@financial-life/domain/input";
import type { Transaction } from "@financial-life/domain/contracts";
import type { SaleTaxEstimate as Estimate } from "@financial-life/domain/sale-tax";
import { request } from "./api.ts";

export function SaleTaxEstimate({ sale, instrumentName, revision, onOpenTaxResidence }: {
  sale: Transaction;
  instrumentName?: string;
  revision: number;
  onOpenTaxResidence: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
  const heading = useId();
  const [result, setResult] = useState<Estimate | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setResult(null);
    request<Estimate>(`/api/transactions/${encodeURIComponent(sale.id)}/sale-tax-estimate`, { signal: controller.signal }).then(estimate => {
      if (!controller.signal.aborted) setResult(estimate);
    }, () => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [sale.id, revision, attempt]);

  return <section aria-labelledby={heading} className="sale-tax-estimate" aria-live="polite" aria-busy={!result && !error}>
    <h3 id={heading} tabIndex={-1}>{appText("estimatedDisposalTax")}</h3>
    <p className="field-help">{appText("saved")} {sale.action === "redemption" ? appText("redemption_3030612") : appText("sale_5b8a763")} · {instrumentName ? appText("instrumentname", { instrumentName: instrumentName }) : ""}{displayDate(sale.date)}</p>
    {error ? <>
      <p>{appText("couldNotLoadEstimatedDisposalTax")}</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>{appText("retryEstimate")}</button>
    </> : !result ? <p>{appText("loadingEstimate")}</p> : <>
      {result.estimatedTax !== null && <p className="sale-tax-amount">{money(result.estimatedTax)}</p>}
      <dl>
        <div><dt>{appText("proceedsBeforeWithholdingAndFees")}{result.proceedsSource === "quote" ? appText("fromQuote_5de98a2") : ""}</dt><dd>{money(result.grossProceeds)}</dd></div>
        {result.actualSettlement !== null && <div><dt>{appText("actualSettlement")}</dt><dd>{money(result.actualSettlement)}</dd></div>}
        <div><dt>{appText("allocatedPurchaseCost")}</dt><dd>{money(result.allocatedCost)}</dd></div>
        <div><dt>{appText("recordedGainOrLoss")}</dt><dd>{money(result.profitLoss)}</dd></div>
        {result.taxableGain !== null && <div><dt>{appText("taxableGainEstimate")}</dt><dd>{money(result.taxableGain)}</dd></div>}
        {result.rate !== null && <div><dt>{result.rateSource === "instrument" ? appText("manualRate") : appText("sharedTaxRate")}</dt><dd>{result.rate}%</dd></div>}
      </dl>
      {result.estimatedTax === null && <>
        <p><strong>{appText("estimateUnavailable")}</strong> {result.missingInput}</p>
        {result.missingInput?.includes("tax residence") && <button type="button" onClick={onOpenTaxResidence}>{appText("openTaxResidence")}</button>}
      </>}
      {result.taxableGain !== null && result.feeTreatment === "exclude" && <p className="field-help">{appText("thisTaxRuleExcludesTradingFeesFromTaxable")}</p>}
    </>}
  </section>;
}
