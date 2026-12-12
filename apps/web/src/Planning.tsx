import { formatDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { DataTable } from "./DataTable.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { Fragment, useEffect, useRef, useState } from "react";
import { Decimal } from "decimal.js";
import type { Account, Exposure } from "@financial-life/domain/contracts";
import { exposureLabels } from "@financial-life/domain/contracts";
import { planningExposures, validateContribution, validateTargets } from "@financial-life/domain/planning";
import type { ContributionPlan, PlanningConfiguration } from "@financial-life/domain/planning";
import { displayDate, parseDate, parseDecimal } from "@financial-life/domain/input";
import { isStale, staleAfterDays } from "@financial-life/domain/freshness";
import { request, write } from "./api.ts";
import "./planning.css";

const staleDays = staleAfterDays(import.meta.env.VITE_STALE_AFTER_DAYS);
const emptyTargets = () => Object.fromEntries(planningExposures.map(exposure => [exposure, "0"])) as Record<Exposure, string>;
function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function signed(value: string | null) {
  const { language: appLanguage } = useAppLanguage();
  const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
  return value === null ? "Unavailable" : `${new Decimal(value).gt(0) ? "+" : ""}${formatNumber(value)}`;
}

export function Planning({ accounts, revision, loaded, onPendingChange }: { accounts: Account[]; revision: number; loaded: boolean; onPendingChange?: (pending: boolean) => void }) {
 const { language: appLanguage, t: appText } = useAppLanguage();
 const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
 const formatNumber = (value: string | number | null | undefined) => formatDecimal(appLanguage, value);
 const readOnly=useFinancialReadOnly();
  const [configuration, setConfiguration] = useState<PlanningConfiguration | null>();
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [targets, setTargets] = useState(emptyTargets);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [date, setDate] = useState(() => displayDate(today()));
  const [contribution, setContribution] = useState("0");
  const [plan, setPlan] = useState<ContributionPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [configurationError, setConfigurationError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [planError, setPlanError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const serial = useRef(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setConfigurationError("");
    request<PlanningConfiguration | null>("/api/planning").then(saved => {
      if (!live) return;
      setConfiguration(saved);
      setAccountIds(saved?.accountIds ?? []);
      setTargets(saved?.targets ?? emptyTargets());
      setSettingsOpen(!saved);
    }).catch(error => { if (live) setConfigurationError(error.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; serial.current++; };
  }, [retry]);

  async function updatePlan() {
    const sequence = ++serial.current;
    setCalculating(true);
    setPlanError("");
    setPlan(null);
    try {
      const valuationDate = parseDate(date, true);
      if (valuationDate > today()) throw new Error("The valuation date must be today or earlier.");
      const amount = validateContribution(parseDecimal(contribution));
      const result = await write<ContributionPlan>("/api/planning/simulate", { date: valuationDate, contribution: amount });
      if (sequence === serial.current) setPlan(result);
    } catch (error) { if (sequence === serial.current) setPlanError((error as Error).message); }
    finally { if (sequence === serial.current) setCalculating(false); }
  }
  useEffect(() => {
    if (configuration) void updatePlan();
    // Revalue after record or saved-target changes; typed drafts apply with Update plan.
  }, [configuration, revision]);

  async function saveTargets() {
    setSaving(true);
    onPendingChange?.(true);
    setSaveError("");
    setSavedMessage("");
    try {
      const normalized = validateTargets(Object.fromEntries(planningExposures.map(exposure => [exposure, parseDecimal(targets[exposure] || "0")])));
      if (!accountIds.length) throw new Error("Select at least one existing account before saving.");
      const saved = await write<PlanningConfiguration>("/api/planning", { accountIds, targets: normalized }, "PUT");
      setConfiguration(saved);
      setTargets(saved.targets);
      setSavedMessage("Saved targets and account scope.");
      setSettingsOpen(false);
    } catch (error) { setSaveError((error as Error).message); }
    finally { setSaving(false); onPendingChange?.(false); }
  }
  let targetTotal = "Check percentages";
  try { targetTotal = planningExposures.reduce((sum, exposure) => sum.plus(parseDecimal(targets[exposure] || "0")), new Decimal(0)).toString() + "%"; } catch { /* The saved configuration remains unchanged. */ }
  const accountName = (id: string) => accounts.find(account => account.id === id)?.name ?? `Unavailable account (${id})`;
  const unknownAccounts = accountIds.filter(id => !accounts.some(account => account.id === id));
  const openHoldings = plan?.holdings.filter(holding => !new Decimal(holding.quantity).isZero()) ?? [];
  const valuationNow = plan ? new Date(plan.date + "T12:00:00") : new Date();
  const stale = openHoldings.some(holding => holding.priceDate && isStale(holding.priceDate, staleDays, valuationNow));
  const unspecified = openHoldings.some(holding => holding.exposure === "unspecified");
  const sourceDates = [...new Set(openHoldings.flatMap(holding => holding.priceDate ? [holding.priceDate] : []))].sort();

  return <section className="planning" aria-labelledby="planning-title">
    <div className="section-heading"><div><h1 id="planning-title">{appText("planning")}</h1><p>{appText("compareYourInvestmentAllocationWithYourTargetsSimulate")}</p></div></div>
    {loading || !loaded ? <p role="status" className="loading">{appText("loadingTargetSettings")}</p> : configurationError ? <div className="error-list" role="alert"><p>{configurationError}</p><button onClick={() => setRetry(value => value + 1)}>{appText("retryTargetSettings")}</button></div> : <>
      <p data-testid="planning-scope"><strong>{appText("savedAccountScope")}</strong> {configuration ? configuration.accountIds.map(accountName).join(" · ") : appText("noAccountsSelected")}{appText("investmentsOnlyCashIsExcluded")}</p>
      <details className="report-section" data-planning="settings" open={settingsOpen} onToggle={event => setSettingsOpen(event.currentTarget.open)}>
        <summary><h2>{appText("targetsAndAccounts")}</h2><span className="report-section-context">{configuration ? appText("oneSavedConfigurationEditPercentagesAndAccountSelection") : appText("saveTargetPercentagesAndSelectAccountsToStart")}</span></summary>
        <form className="report-section-content" onSubmit={event => { event.preventDefault(); void saveTargets(); }}>
          <fieldset disabled={saving} className="planning-settings">
            <div><h3>{appText("accountSelection")}</h3><p className="field-help">{appText("selectEveryAccountToIncludeNewAccountsStay")}</p>
              {!accounts.length && <p className="notice planning-warning">{appText("addAnAccountInAccountsThenReturnHere")}</p>}
              <div className="planning-accounts">{accounts.map(account => <label className="checkbox" key={account.id}><input type="checkbox" checked={accountIds.includes(account.id)} onChange={event => { setAccountIds(ids => event.target.checked ? [...ids, account.id] : ids.filter(id => id !== account.id)); setSavedMessage(""); }} />{account.name}</label>)}
              {unknownAccounts.map(id => <label className="checkbox incomplete" key={id}><input type="checkbox" checked onChange={() => setAccountIds(ids => ids.filter(value => value !== id))} />{accountName(id)} {appText("clearThisSelectionAndReviewScope")}</label>)}</div>
            </div>
            <div><h3>{appText("targetPercentages")}</h3><p id="planning-target-help" className="field-help">{appText("targetsMustTotalExactly100UseUpTo")}</p>
              <div className="planning-targets">{planningExposures.map(exposure => <label className="field" key={exposure}>{exposureLabels[exposure]} {appText("target")}<input inputMode="decimal" aria-describedby="planning-target-help" value={targets[exposure]} onChange={event => { setTargets(value => ({ ...value, [exposure]: event.target.value })); setSavedMessage(""); }} /></label>)}</div>
              <p className="planning-target-total">{appText("draftTotal")} <strong>{targetTotal}</strong></p>
            </div>
          </fieldset>
          {saveError && <p role="alert" className="error-list">{saveError}</p>}
          <div className="form-actions"><button type="submit" className="primary" disabled={readOnly || saving || !accounts.length}>{saving ? appText("savingTargets") : appText("saveTargetsAndAccounts")}</button></div>
          <p className="field-help">{appText("unsavedChangesDoNotAffectThePlanTarget")}</p>
        </form>
      </details>
      {savedMessage && <p className="success" role="status">{savedMessage}</p>}
      {configuration && <>
        <h2>{appText("contributionSimulation")}</h2>
        <p id="planning-simulation-help" className="field-help">{appText("enterTheNetEurAmountAvailableAfterReserving")}</p>
        <form className="report-filters planning-inputs" onSubmit={event => { event.preventDefault(); void updatePlan(); }}>
          <label>{appText("valuationDate")}<input aria-describedby="planning-date-help" value={date} onChange={event => setDate(event.target.value)} /></label>
          <label>{appText("contributionEur")}<input aria-describedby="planning-simulation-help" inputMode="decimal" value={contribution} onChange={event => setContribution(event.target.value)} /></label>
          <button type="submit" className="primary" disabled={calculating || saving}>{calculating ? appText("updatingPlan") : appText("updatePlan")}</button>
        </form>
        <p id="planning-date-help" className="field-help">{appText("useDdMmYyyyUpToTodayCurrent")}</p>
        {calculating && <p role="status" className="loading">{appText("calculatingAllocationFromRecordedHoldings")}</p>}
        {planError && <p role="alert" className="error-list">{appText("planerrorCorrectTheInputsOrSelectUpdatePlan", { planError: planError })}</p>}
        {plan && <div data-testid="planning-result">
          <h2>{appText("allocationAtValue1", { value1: displayDate(plan.date) })}</h2>
          <p className="field-help">{appText("savedScope")} {plan.configuration?.accountIds.map(accountName).join(" · ")} {appText("contribution")} <span className="exact-value">{money(plan.contribution)}</span></p>
          {plan.blockers.length > 0 && <div className="notice planning-warning"><strong>{appText("recommendationsUnavailable")}</strong><ul>{plan.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul></div>}
          <p className="field-help"><strong>{appText("priceSourceDates")}</strong> {sourceDates.length ? sourceDates.map((date, index) => <Fragment key={date}>{index > 0 && " · "}<time dateTime={date}>{displayDate(date)}</time></Fragment>) : appText("noRecordedPricesForOpenHoldingsInThis")}</p>
          {stale && <p className="notice planning-warning">{appText("olderPricesAreCarriedForwardSourceDatesBelow", { staleDays: staleDays, value2: displayDate(plan.date) })}</p>}
          {unspecified && <p className="notice planning-warning"><strong>{appText("reviewUnspecifiedHoldings")}</strong>{appText("theirFullValuesRemainInTheAllocationSet")}</p>}
          <dl className="comparison"><div><dt>{plan.complete ? appText("currentInvestments") : appText("knownInvestmentSubtotalPartial")}</dt><dd>{money(plan.complete ? plan.currentTotal : plan.knownSubtotal)}</dd></div><div><dt>{appText("addedContribution")}</dt><dd>{money(plan.contribution)}</dd></div><div><dt>{appText("projectedInvestments")}</dt><dd>{money(plan.projectedTotal)}</dd></div></dl>
          {plan.complete && (plan.currentTotal === "0" || plan.projectedTotal === "0") && <p className="field-help">{appText("weightsAreUnavailableWhenTheirInvestmentTotalIs")}</p>}
          <p className="field-help">{appText("allValuesAndProposedPurchasesAreInEur")}</p>
          <DataTable aria-label={appText("allocationComparison")} className="planning-comparison"><thead><tr><th scope="col">{appText("exposure")}</th><th scope="col" className="numeric">{appText("currentEur")}</th><th scope="col" className="numeric">{appText("current")}</th><th scope="col" className="numeric">{appText("target_20d1bba")}</th><th scope="col" className="numeric">{appText("proposedEur")}</th><th scope="col" className="numeric">{appText("projected")}</th><th scope="col" className="numeric">{appText("deviationEur")}</th><th scope="col" className="numeric">{appText("deviationPp")}</th></tr></thead><tbody>{plan.rows.map(row => <tr key={row.exposure}><th scope="row">{exposureLabels[row.exposure]}</th><td className="numeric">{formatNumber(row.currentValue)}</td><td className="numeric">{formatNumber(row.currentWeight)}</td><td className="numeric">{formatNumber(row.targetWeight)}</td><td className="numeric planning-budget">{formatNumber(row.contribution)}</td><td className="numeric">{formatNumber(row.projectedWeight)}</td><td className="numeric">{signed(row.deviationValue)}</td><td className="numeric">{signed(row.deviationPoints)}</td></tr>)}</tbody></DataTable>
          <p className="field-help">{appText("scrollHorizontallyToCompareAllColumnsPercentagePoint")}</p>
          <p>{appText("theseAreCategoryBudgetsChooseInstrumentsAndQuantities")}</p>
          <p className="field-help">{appText("thisSimulationCreatesNoTransactionsOrCashAdjustments")}</p>
          <button type="button" aria-expanded={sourcesOpen} aria-controls="planning-price-sources" onClick={() => setSourcesOpen(value => !value)}>{sourcesOpen ? appText("hidePriceSources") : appText("showPriceSources")}</button>
          <div id="planning-price-sources" hidden={!sourcesOpen}>
            <h3>{appText("priceSourcesAtValue1", { value1: displayDate(plan.date) })}</h3>
            {openHoldings.length ? <DataTable aria-label={appText("planningPriceSources")}><thead><tr><th>{appText("account")}</th><th>{appText("instrument")}</th><th>{appText("exposure")}</th><th>{appText("priceDate")}</th><th className="numeric">{appText("recordedValue")}</th></tr></thead><tbody>{openHoldings.map(holding => <tr key={JSON.stringify([holding.accountId, holding.instrumentId])}><td>{holding.accountName}</td><td>{holding.instrumentName}</td><td>{exposureLabels[holding.exposure]}</td><td>{holding.priceDate ? <><time dateTime={holding.priceDate}>{displayDate(holding.priceDate)}</time> {isStale(holding.priceDate, staleDays, valuationNow) && <span className="stale-badge">{appText("stale")}</span>}</> : appText("missingPrice")}</td><td className="numeric">{money(holding.value)}</td></tr>)}</tbody></DataTable> : <p className="field-help">{appText("noOpenInvestmentHoldingsAtThisDateIn")}</p>}
          </div>
        </div>}
      </>}
    </>}
  </section>;
}
