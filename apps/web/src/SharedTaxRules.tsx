import { taxRuleEntries } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useRef } from "react";
import { displayDate } from "@financial-life/domain/input";
import { sharedTaxRules } from "@financial-life/domain/sale-tax";

export function SharedTaxRules({ fromForm, onBack }: { fromForm: boolean; onBack: () => void }) {
  const { language, t: appText } = useAppLanguage();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <article className="instrument-guide" aria-labelledby="shared-tax-rules-heading">
    <button className="text-button guide-link" type="button" onClick={onBack}>{fromForm ? appText("backToInstrumentForm") : appText("backToSettings")}</button>
    <h1 id="shared-tax-rules-heading" ref={heading} tabIndex={-1}>{appText("sharedTaxRules")}</h1>
    <p>{appText("taxRuleScope")}</p>
    {sharedTaxRules.periods.map(period => <section key={period.effectiveDate}>
      <h2>{appText("effective")} <time dateTime={period.effectiveDate}>{displayDate(period.effectiveDate)}</time></h2>
      {taxRuleEntries(language, appText, period.rates).map(entry => <div key={entry.title}>
        <h3>{entry.title}</h3>
        <p>{entry.description}</p>
      </div>)}
    </section>)}
    <h2>{appText("manualRates")}</h2>
    <h3>{appText("taxManualTitle")}</h3>
    <p>{appText("taxRuleManual")}</p>
  </article>;
}
