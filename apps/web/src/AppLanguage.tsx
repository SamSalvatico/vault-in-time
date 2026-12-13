import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { appLanguages, createTranslator, isAppLanguage, languageNames, resolveAppLanguage, type AppLanguage, type Translator } from "@financial-life/i18n";

type Preference = { mode: "browser" } | { mode: "installation"; language: AppLanguage };
const path = "/api/preferences/app-language";
const storageKey = "financial-life-app-language";
const browserDefault = () => resolveAppLanguage(navigator.languages);
function browserLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(storageKey);
    if (isAppLanguage(saved)) return saved;
  } catch { /* Browser storage can be disabled. */ }
  return browserDefault();
}

async function readPreference(): Promise<Preference> {
  const response = await fetch(path, { mode: "same-origin", cache: "no-store", signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error("Cannot read app language");
  const value = await response.json();
  if (value.mode === "browser") return { mode: "browser" };
  if (value.mode === "installation" && isAppLanguage(value.language)) return value;
  throw new Error("Invalid app language response");
}

type LanguageContext = {
  language: AppLanguage;
  t: Translator;
  setLanguage: (language: AppLanguage) => Promise<void>;
  saving: boolean;
  saveFailed: boolean;
};
const Context = createContext<LanguageContext | null>(null);

export function AppLanguageProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState(browserLanguage);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const failedChoice = useRef<AppLanguage>(undefined);
  const mode = useRef<Preference["mode"]>(undefined);
  const activeSave = useRef(false);
  const revision = useRef(0);
  const t = useMemo(() => createTranslator(language, undefined, import.meta.env.DEV
    ? key => console.warn("Missing app translation", language, key)
    : undefined), [language]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    let active = true;
    async function refresh() {
      if (activeSave.current) return;
      const request = ++revision.current;
      try {
        const preference = await readPreference();
        if (!active || request !== revision.current) return;
        mode.current = preference.mode;
        if (!failedChoice.current) updateLanguage(preference.mode === "installation" ? preference.language : browserLanguage());
      } catch {
        if (active && request === revision.current && !mode.current) updateLanguage(browserDefault());
      } finally {
        if (active && request === revision.current) setReady(true);
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey && mode.current === "browser" && !failedChoice.current) updateLanguage(browserLanguage());
    };
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  async function setLanguage(next: AppLanguage) {
    if (activeSave.current) return;
    activeSave.current = true;
    revision.current++;
    setSaving(true);
    setSaveFailed(false);
    updateLanguage(next);
    try {
      mode.current ??= (await readPreference()).mode;
      if (mode.current === "installation") {
        const response = await fetch(path, {
          method: "PUT", mode: "same-origin", cache: "no-store", signal: AbortSignal.timeout(3000),
          headers: { "content-type": "application/json" }, body: JSON.stringify({ language: next }),
        });
        if (!response.ok) throw new Error("Cannot save app language");
      } else {
        localStorage.setItem(storageKey, next);
      }
      failedChoice.current = undefined;
    } catch {
      failedChoice.current = next;
      setSaveFailed(true);
    } finally {
      activeSave.current = false;
      setSaving(false);
    }
  }

  return <Context.Provider value={{ language, t, setLanguage, saving, saveFailed }}>
    {ready ? children : <main className="app-unlock-shell" aria-busy="true"><p role="status">{t("openingApp")}</p></main>}
  </Context.Provider>;
}

export function useAppLanguage(): LanguageContext {
  const context = useContext(Context);
  if (!context) throw new Error("AppLanguageProvider is missing");
  return context;
}

export function AppLanguageControl({ inSettings = false }: { inSettings?: boolean }) {
  const { language, setLanguage, t, saving, saveFailed } = useAppLanguage();
  const headingId = useId();
  const labelledBy = inSettings ? headingId : undefined;
  const Container = inSettings ? "section" : "div";
  const dropdown = <select aria-labelledby={labelledBy} value={language} disabled={saving} onChange={event => {
    if (isAppLanguage(event.target.value)) void setLanguage(event.target.value);
  }}>
    {appLanguages.map(option => <option key={option} value={option} lang={option}>{languageNames[option]}</option>)}
  </select>;

  return <Container aria-labelledby={labelledBy} data-app-language-control>
    {inSettings ? <>
      <h2 id={headingId}>{t("appLanguage")}</h2>
      <div className="field field-short">{dropdown}</div>
    </> : <label className="field">{t("appLanguage")}{dropdown}</label>}
    {saveFailed && <><p className={inSettings ? "error-list" : undefined} role="alert">{t("languageSaveFailed")}</p>
      <button type="button" disabled={saving} onClick={() => void setLanguage(language)}>{t("retry")}</button></>}
  </Container>;
}
