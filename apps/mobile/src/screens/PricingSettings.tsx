import { useRef, useState } from "react";
import { createPricingSettings, parsePriceDateGap } from "@financial-life/data/portable/pricing-settings";
import { DomainError } from "@financial-life/domain/contracts";
import type { Database } from "@financial-life/data/database";
import { errorText } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import { useAppUnlock } from "../AppUnlock";
import { Action, Field, Notice, Page, PrimaryAction, Section, confirm } from "../components";
import { mobileSync } from "../sync/runtime";
import { readConfiguration, saveConfiguration } from "../storage";

export function PricingSettings({ db, onChanged }: { db: Database; onChanged: () => void }) {
  const { language, t } = useAppLanguage();
  const { covered } = useAppUnlock();
  const cover = useRef(covered);
  cover.current = covered;
  const settings = createPricingSettings(db);
  const sync = mobileSync(db);
  const status = settings.status();
  const { staleDays } = readConfiguration(db);
  const share = sync.pricingShareStatus();
  const [key, setKey] = useState("");
  const [gap, setGap] = useState(String(status.priceDateGapDays));
  const [stale, setStale] = useState(String(staleDays));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [field, setField] = useState<"key" | "gap" | "stale">();

  async function save(action: () => void | Promise<void>, input?: "key" | "gap" | "stale" | "share") {
    if (busy || cover.current) return;
    setBusy(true);
    setError("");
    setField(undefined);
    setSaved(false);
    try { await action(); setSaved(true); }
    catch (failure) {
      setError(failure instanceof DomainError ? failure.errors.map(issue => errorText(language, t, issue)).join(" ") :
        t(input === "share" ? "pricingShareRetry" : "pricingSettingsError"));
      if (input !== "share") setField(input);
    } finally { setBusy(false); onChanged(); }
  }

  const hasSharedState = status.sharedKeySaved || share.state === "conflict";
  function changeShare(remove: boolean) {
    const revision = share.revision;
    if (!revision) return;
    const copy = remove ? "pricingShareRemoveConfirm" : hasSharedState ? "pricingShareReplaceConfirm" : "pricingShareConfirm";
    confirm(t, t("pricingShareTitle"), t(copy), () => void save(() =>
      sync.changePricingShare(remove ? "remove" : "publish", revision, status.localKeyRevision), "share"), remove);
  }

  return <Page>
    <Section title={t("providerCredentials")}>
      <Notice>{t(status.source === "local" ? "pricingSourceLocal" : status.source === "shared" ? "pricingSourceShared" : "pricingSourceNone")}</Notice>
      <Field label={t("eodhdApiKey")} secret value={key} validationError={field === "key" ? error : undefined}
        onChange={value => { setKey(value); setSaved(false); if (field === "key") setError(""); }} />
      {field === "key" && error && <Notice error>{error}</Notice>}
      <PrimaryAction disabled={busy || !key.trim()} onPress={() => void save(() => { settings.saveLocalKey(key); setKey(""); }, "key")}>
        {t("pricingSaveLocalKey")}
      </PrimaryAction>
      {status.localKeySaved && <Action disabled={busy} onPress={() => void save(() => { settings.removeLocalKey(); setKey(""); })}>{t("clearLocalApiKey")}</Action>}
      {status.localKeySaved && status.source !== "local" && <Action disabled={busy} onPress={() => void save(() => settings.use("local"))}>{t("pricingUseLocalKey")}</Action>}
      {status.sharedKeySaved && status.source !== "shared" && <Action disabled={busy} onPress={() => void save(() => settings.use("shared"))}>{t("pricingUseSharedKey")}</Action>}
    </Section>
    <Section title={t("localConfiguration")}>
      <Field label={t("minimumPriceDateGapDays")} decimal value={gap} validationError={field === "gap" ? error : undefined}
        onChange={value => { setGap(value); setSaved(false); if (field === "gap") setError(""); }} />
      <Notice>{t("pricingGapHelp")}</Notice>
      {field === "gap" && error && <Notice error>{error}</Notice>}
      <Action disabled={busy || gap === String(status.priceDateGapDays)} onPress={() => void save(() => settings.saveGap(parsePriceDateGap(gap)), "gap")}>{t("pricingSaveGap")}</Action>
      <Field label={t("reviewStalePriceThresholdDays")} decimal value={stale} validationError={field === "stale" ? error : undefined}
        onChange={value => { setStale(value); setSaved(false); if (field === "stale") setError(""); }} />
      <Notice>{t("theseSettingsStayOnThisPhoneDuringImport")}</Notice>
      {field === "stale" && error && <Notice error>{error}</Notice>}
      <Action disabled={busy || stale === String(staleDays)} onPress={() => void save(() => {
        saveConfiguration(db, { priceDateGapDays: settings.gap(), staleDays: parsePriceDateGap(stale) });
      }, "stale")}>{t("saveLocalConfiguration")}</Action>
    </Section>
    {share.available && <Section title={t("pricingShareTitle")}>
      {share.state !== "unchecked" && <Notice>{t(share.state === "conflict" ? "pricingShareConflict" : share.state === "unavailable" ? "pricingShareUnavailable" :
        status.sharedKeySaved ? "pricingShareOn" : "pricingShareOff")}</Notice>}
      <Action disabled={busy} onPress={() => void save(() => sync.changePricingShare("refresh"), "share")}>{t("pricingCheckShared")}</Action>
      {share.revision && status.localKeySaved && <Action disabled={busy} onPress={() => changeShare(false)}>{t(hasSharedState ? "pricingReplaceShared" : "pricingShareKey")}</Action>}
      {share.revision && hasSharedState && <Action disabled={busy} onPress={() => changeShare(true)}>{t("pricingRemoveShared")}</Action>}
    </Section>}
    {!field && error && <Notice error>{error}</Notice>}
    {saved && <Notice tone="success" live>{t("pricingSaved")}</Notice>}
  </Page>;
}
