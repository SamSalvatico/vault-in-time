import { useEffect, useState } from "react";
import { parsePriceDateGap, type PricingSettingsStatus } from "@financial-life/data/portable/pricing-settings";
import { DomainError } from "@financial-life/domain/contracts";
import { errorText } from "@financial-life/i18n";
import type { PricingShareStatus } from "@financial-life/sync/coordinator";
import { request, RequestError, write } from "./api.ts";
import { useAppLanguage } from "./AppLanguage.tsx";

type Status = PricingSettingsStatus & { share: PricingShareStatus | null };
const path = "/api/pricing-settings";

export function PricingSettings({ onPendingChange }: { onPendingChange: (pending: boolean) => void }) {
  const { language, t } = useAppLanguage();
  const [status, setStatus] = useState<Status>();
  const [key, setKey] = useState("");
  const [gap, setGap] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [issues, setIssues] = useState<DomainError["errors"]>([]);
  const [field, setField] = useState<"key" | "gap">();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    void request<Status>(path, { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      setStatus(value);
      setGap(String(value.priceDateGapDays));
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [attempt]);

  async function save(command: () => object, afterSave?: () => void, input?: "key" | "gap") {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setIssues([]);
    setField(undefined);
    setFailed(false);
    onPendingChange(true);
    try {
      const body = command();
      setStatus(await write<Status>(path, body));
      afterSave?.();
      setSaved(true);
    } catch (error) {
      if (error instanceof RequestError || error instanceof DomainError) {
        setIssues(error.errors);
        setField(input);
      }
      else setFailed(true);
      if (error instanceof RequestError && error.code === "pricing_share_changed") {
        try { setStatus(await request<Status>(path)); } catch { /* The user can retry the status check. */ }
      }
    } finally {
      setBusy(false);
      onPendingChange(false);
    }
  }

  function changeShare(remove: boolean) {
    const revision = status?.share?.revision;
    if (!revision) return;
    const replacing = status.sharedKeySaved || status.share?.state === "conflict";
    const copy = remove ? "pricingShareRemoveConfirm" : replacing ? "pricingShareReplaceConfirm" : "pricingShareConfirm";
    if (window.confirm(t(copy))) void save(() => remove
      ? { action: "remove-shared-key", revision, confirm: true }
      : { action: "publish-shared-key", revision, localKeyRevision: status.localKeyRevision, confirm: true });
  }

  const share = status?.share;
  const hasSharedState = status?.sharedKeySaved || share?.state === "conflict";
  const issueText = issues.map(issue => errorText(language, t, issue)).join(" ");
  return <section aria-labelledby="automatic-pricing-settings">
    <h2 id="automatic-pricing-settings" tabIndex={-1}>{t("automaticPricing")}</h2>
    {loadError ? <><p role="alert" className="error-list">{t("pricingLoadError")}</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>{t("retry")}</button></>
    : !status ? <p role="status">{t("loadingSavedData")}</p> : <>
      <p>{t(status.source === "local" ? "pricingSourceLocal" : status.source === "shared" ? "pricingSourceShared" : "pricingSourceNone")}</p>
      <form className="settings-fields" onSubmit={event => {
        event.preventDefault();
        void save(() => ({ action: "save-key", key }), () => setKey(""), "key");
      }}>
        <label className="field">{t("eodhdApiKey")}
          <input type="password" autoComplete="off" spellCheck={false} value={key} disabled={busy}
            aria-invalid={field === "key" || undefined} aria-describedby={field === "key" ? "pricing-key-error" : undefined}
            onChange={event => { setKey(event.target.value); setSaved(false); if (field === "key") { setIssues([]); setField(undefined); } }} />
        </label>
        {field === "key" && <p id="pricing-key-error" className="error-list" role="alert">{issueText}</p>}
        <div className="form-actions">
          <button type="submit" className="primary" disabled={busy || !key.trim()}>{t("pricingSaveLocalKey")}</button>
          {status.localKeySaved && <button type="button" disabled={busy}
            onClick={() => void save(() => ({ action: "remove-local-key" }), () => setKey(""))}>{t("clearLocalApiKey")}</button>}
          {status.localKeySaved && status.source !== "local" && <button type="button" disabled={busy}
            onClick={() => void save(() => ({ action: "use-local-key" }))}>{t("pricingUseLocalKey")}</button>}
          {status.sharedKeySaved && status.source !== "shared" && <button type="button" disabled={busy}
            onClick={() => void save(() => ({ action: "use-shared-key" }))}>{t("pricingUseSharedKey")}</button>}
        </div>
      </form>
      <form className="settings-fields" onSubmit={event => {
        event.preventDefault();
        void save(() => ({ action: "save-gap", days: parsePriceDateGap(gap) }), undefined, "gap");
      }}>
        <label className="field field-short">{t("minimumPriceDateGapDays")}
          <input inputMode="numeric" value={gap} disabled={busy} aria-invalid={field === "gap" || undefined}
            aria-describedby={field === "gap" ? "pricing-gap-help pricing-gap-error" : "pricing-gap-help"}
            onChange={event => { setGap(event.target.value); setSaved(false); if (field === "gap") { setIssues([]); setField(undefined); } }} />
        </label>
        <p id="pricing-gap-help" className="field-help">{t("pricingGapHelp")}</p>
        {field === "gap" && <p id="pricing-gap-error" className="error-list" role="alert">{issueText}</p>}
        <div className="form-actions"><button type="submit" disabled={busy || gap === String(status.priceDateGapDays)}>{t("pricingSaveGap")}</button></div>
      </form>
      {share?.available && <div className="settings-fields">
        <h3>{t("pricingShareTitle")}</h3>
        {share.state !== "unchecked" && <p>{t(share.state === "conflict" ? "pricingShareConflict" : share.state === "unavailable" ? "pricingShareUnavailable" :
          status.sharedKeySaved ? "pricingShareOn" : "pricingShareOff")}</p>}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={() => void save(() => ({ action: "refresh-shared-key" }))}>{t("pricingCheckShared")}</button>
          {share.revision && status.localKeySaved && <button type="button" disabled={busy} onClick={() => changeShare(false)}>
            {t(hasSharedState ? "pricingReplaceShared" : "pricingShareKey")}</button>}
          {share.revision && hasSharedState && <button type="button" disabled={busy} onClick={() => changeShare(true)}>{t("pricingRemoveShared")}</button>}
        </div>
      </div>}
    </>}
    {!field && (issues.length > 0 || failed) && <p className="error-list" role="alert">
      {failed ? t("pricingSettingsError") : issueText}
    </p>}
    {saved && <p className="success" role="status">{t("pricingSaved")}</p>}
  </section>;
}
