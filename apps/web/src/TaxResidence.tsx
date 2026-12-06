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
    <h2 id="tax-residence" tabIndex={-1}>Tax residence</h2>
    <p>Vault In Time estimates tax on sales and redemptions for Italian residents with ordinary taxable brokerage accounts.</p>
    <button id="settings-shared-tax-rules-link" type="button" onClick={onOpenTaxRules}>Shared tax rules</button>
    {loadError ? <><p role="alert">Could not load tax residence.</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></>
      : residence === null ? <p role="status">Loading tax residence…</p>
      : <form className="settings-fields" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className="field field-short">Country of tax residence
          <select disabled={readOnly || saving} value={country ?? ""} onChange={event => {
            setCountry(event.target.value === "IT" ? "IT" : null);
            setSaved(false);
          }}>
            <option value="">Not declared</option>
            <option value="IT">Italy</option>
          </select>
        </label>
        <div className="form-actions">
          <button type="submit" disabled={readOnly || saving || country === residence.country}>{saving ? "Saving…" : "Save tax residence"}</button>
        </div>
        {error && <p role="alert" className="error-list">{error}</p>}
        <p className="success" role="status">{saved ? "Tax residence saved." : ""}</p>
      </form>}
  </section>;
}
