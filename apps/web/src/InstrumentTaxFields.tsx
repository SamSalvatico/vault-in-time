import { useAppLanguage } from "./AppLanguage.tsx";
import type { AssetType } from "@financial-life/domain/contracts";
import { displayDate, parseDate, parseDecimal } from "@financial-life/domain/input";
import type { InstrumentTaxSetting } from "@financial-life/domain/sale-tax";
import { DateInput } from "./DateInput.tsx";

type TaxDraft = {
  date: string;
  mode: InstrumentTaxSetting["mode"];
  rate: string;
  bondEligibility: InstrumentTaxSetting["bondEligibility"];
  share: string;
};

export function taxDraft(effectiveDate: string, setting?: InstrumentTaxSetting): TaxDraft {
  return {
    date: displayDate(effectiveDate),
    mode: setting?.mode ?? "default",
    rate: setting?.manualRate ?? "",
    bondEligibility: setting?.bondEligibility ?? null,
    share: setting?.qualifyingPublicDebtShare ?? "",
  };
}

export function taxSetting(draft: TaxDraft, assetType: AssetType): InstrumentTaxSetting {
  const manual = draft.mode === "manual";
  return {
    effectiveDate: parseDate(draft.date, true),
    mode: draft.mode,
    manualRate: manual && draft.rate.trim() ? parseDecimal(draft.rate) : null,
    bondEligibility: !manual && assetType === "bond" ? draft.bondEligibility : null,
    qualifyingPublicDebtShare: !manual && (assetType === "etf" || assetType === "fund") && draft.share.trim() ? parseDecimal(draft.share) : null,
  };
}

export function InstrumentTaxFields({ assetType, draft, history, onChange, onOpenTaxRules }: {
  assetType: AssetType;
  draft: TaxDraft;
  history: readonly InstrumentTaxSetting[];
  onChange: (draft: TaxDraft) => void;
  onOpenTaxRules: () => void;
}) {
  const { t: appText } = useAppLanguage();
  const manual = draft.mode === "manual";
  return <fieldset className="form-group">
    <legend>{appText("disposalTax")}</legend>
    <p className="field-help">{appText("vaultInTimeUsesThisSettingToEstimate")}</p>
    <div><button id="instrument-shared-tax-rules-link" className="text-button guide-link" type="button" onClick={onOpenTaxRules}>{appText("sharedTaxRules")}</button></div>
    <label>{appText("disposalTaxTreatment")}<select value={draft.mode} onChange={event => onChange({ ...draft, mode: event.target.value as TaxDraft["mode"] })}>
        <option value="default">{appText("useSharedTaxDefaults")}</option>
        <option value="manual">{appText("setTaxManually")}</option>
      </select>
    </label>
    {!manual && ["certificate", "etc", "etn"].includes(assetType) && <p className="field-help">{appText("thisAssetTypeNeedsAManualRateTo")}</p>}
    {manual && <>
      <label>{appText("manualTaxRate")}<input inputMode="decimal" aria-describedby="manual-rate-help" value={draft.rate} onChange={event => onChange({ ...draft, rate: event.target.value })} />
      </label>
      <p className="field-help" id="manual-rate-help">{appText("enterARateFrom0Through100Leave")}</p>
    </>}
    {!manual && assetType === "bond" && <label>{appText("bondTaxEligibility")}<select value={draft.bondEligibility ?? ""} onChange={event => onChange({ ...draft, bondEligibility: (event.target.value || null) as TaxDraft["bondEligibility"] })}>
        <option value="">{appText("unknown")}</option>
        <option value="qualifying">{appText("qualifyingPublicDebt")}</option>
        <option value="standard">{appText("standardBondRate")}</option>
      </select>
    </label>}
    {!manual && (assetType === "etf" || assetType === "fund") && <>
      <label>{appText("qualifyingPublicDebtShare")}<input inputMode="decimal" aria-describedby="public-debt-share-help" value={draft.share} onChange={event => onChange({ ...draft, share: event.target.value })} />
      </label>
      <p className="field-help" id="public-debt-share-help">{appText("enterAShareOnlyIfThisFundQualifies")}</p>
    </>}
    <label>{appText("effectiveDate")}<DateInput label={appText("effectiveDate")} value={draft.date} onChange={date => onChange({ ...draft, date })} allowISO aria-describedby="tax-effective-date-help" />
    </label>
    <p className="field-help" id="tax-effective-date-help">{appText("chooseTheFirstDateThisTaxTreatmentApplies")}</p>
    {history.length > 0 && <details>
      <summary>{appText("taxTreatmentHistory")}</summary>
      <ul className="tax-history">{[...history].reverse().map(setting => <li key={setting.effectiveDate}>
        <button className="text-button" type="button" onClick={() => onChange(taxDraft(setting.effectiveDate, setting))}>{appText("editValue1", { value1: displayDate(setting.effectiveDate) })}
        </button>
        <span>{setting.mode === "default" ? appText("sharedTaxDefaults_ca15653") : setting.manualRate === null ? appText("manualRateMissing") : appText("manualRateManualrate", { manualRate: setting.manualRate })}</span>
        {setting.qualifyingPublicDebtShare !== null && <span>{appText("qualifyingpublicdebtshareQualifyingPublicDebt", { qualifyingPublicDebtShare: setting.qualifyingPublicDebtShare })}</span>}
        {setting.bondEligibility && <span>{setting.bondEligibility === "qualifying" ? appText("qualifyingPublicDebt") : appText("standardBondRate")}</span>}
      </li>)}</ul>
    </details>}
  </fieldset>;
}
