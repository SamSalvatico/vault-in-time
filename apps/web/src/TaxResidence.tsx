import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useState } from "react";
import type { TaxResidence as Residence } from "@financial-life/domain/sale-tax";
import { request, write } from "./api.ts";
import { useFinancialReadOnly } from "./financial-access.tsx";

const path = "/api/tax-residence";

export function TaxResidence({ onPendingChange, onSaved, onOpenTaxRules }: {
  onPendingChange: (pending: boolean) => void;
  onSaved: () => void;
  onOpenTaxRules: () => void;
}) {
  const { t: appText } = useAppLanguage();
  const readOnly = useFinancialReadOnly();
  const [residence, setResidence] = useState<Residence | null>(null);
  const [country, setCountry] = useState<Residence["country"]>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    request<Residence>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) {
        setResidence(value);
        setCountry(value.country);
      }
    }, () => {
      if (!controller.signal.aborted) setLoadError(true);
    });
    return () => controller.abort();
  }, [attempt]);

  async function save() {
    if (readOnly || saving || residence === null || country === residence.country) return;
    setError("");
    setSaved(false);
    setSaving(true);
    onPendingChange(true);
    try {
      setResidence(await write<Residence>(path, { country }, "PUT"));
      setSaved(true);
      onSaved();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
      onPendingChange(false);
    }
  }

  return <section aria-labelledby="tax-residence">
    <h2 id="tax-residence" tabIndex={-1}>{appText("taxResidence")}</h2>
    <p>{appText("vaultInTimeEstimatesTaxOnSalesAnd")}</p>
    <button id="settings-shared-tax-rules-link" type="button" onClick={onOpenTaxRules}>{appText("sharedTaxRules")}</button>
    {loadError ? <><p role="alert">{appText("couldNotLoadTaxResidence")}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>{appText("retry")}</button></>
      : residence === null ? <p role="status">{appText("loadingTaxResidence")}</p>
      : <form className="settings-fields" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className="field field-short">{appText("countryOfTaxResidence")}<select disabled={readOnly || saving} value={country ?? ""} onChange={event => {
            setCountry(event.target.value === "IT" ? "IT" : null);
            setSaved(false);
          }}>
            <option value="">{appText("notDeclared")}</option>
            <option value="IT">{appText("italy")}</option>
          </select>
        </label>
        <div className="form-actions">
          <button type="submit" disabled={readOnly || saving || country === residence.country}>{saving ? appText("saving") : appText("saveTaxResidence")}</button>
        </div>
        {error && <p role="alert" className="error-list">{error}</p>}
        <p className="success" role="status">{saved ? appText("taxResidenceSaved") : ""}</p>
      </form>}
  </section>;
}
