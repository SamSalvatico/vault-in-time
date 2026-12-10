import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Button, Text } from "react-native-paper";
import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";
import { appLanguages, createTranslator, languageNames, type AppLanguage, type Translator } from "@financial-life/i18n";
import { createMobileLanguage } from "./app-language";

const key = "financial-life.app-language";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const native = requireOptionalNativeModule<{ preferredLanguages(): string[] }>("VaultAppLanguage");

type LanguageContext = {
  language: AppLanguage;
  t: Translator;
  setLanguage: (language: AppLanguage) => Promise<void>;
  saving: boolean;
  saveFailed: boolean;
  unlockPrompt: () => string;
};
const Context = createContext<LanguageContext | null>(null);

export function AppLanguageProvider({ children }: { children: ReactNode }) {
  const [preference] = useState(() => createMobileLanguage({
    preferredLanguages: () => native?.preferredLanguages() ?? [Intl.DateTimeFormat().resolvedOptions().locale],
    read: () => SecureStore.getItemAsync(key, options),
    write: language => SecureStore.setItemAsync(key, language, options),
  }));
  const [language, updateLanguage] = useState(preference.current);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const activeSave = useRef(false);
  const t = useMemo(() => createTranslator(language, undefined, __DEV__
    ? key => console.warn("Missing app translation", language, key)
    : undefined), [language]);
  useEffect(() => {
    let active = true;
    void preference.load().then(saved => {
      if (active) { updateLanguage(saved); setReady(true); }
    });
    return () => { active = false; };
  }, [preference]);

  async function setLanguage(next: AppLanguage) {
    if (activeSave.current) return;
    activeSave.current = true;
    setSaving(true);
    setSaveFailed(false);
    updateLanguage(next);
    try { await preference.save(next); }
    catch { setSaveFailed(true); }
    finally { activeSave.current = false; setSaving(false); }
  }

  return <Context.Provider value={{ language, t, setLanguage, saving, saveFailed, unlockPrompt: preference.prompt }}>
    {ready ? children : <Text accessibilityLiveRegion="polite">{t("openingApp")}</Text>}
  </Context.Provider>;
}

export function useAppLanguage(): LanguageContext {
  const context = useContext(Context);
  if (!context) throw new Error("AppLanguageProvider is missing");
  return context;
}

export function AppLanguageControl({ showHeading = true }: { showHeading?: boolean }) {
  const { language, setLanguage, t, saving, saveFailed } = useAppLanguage();
  return <View style={{ gap: 8 }} accessibilityRole="radiogroup">
    {showHeading && <Text variant="titleMedium" accessibilityRole="header">{t("appLanguage")}</Text>}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {appLanguages.map(option => <Button key={option} accessibilityRole="radio"
        accessibilityLanguage={option} accessibilityState={{ checked: option === language, disabled: saving }}
        mode={option === language ? "contained-tonal" : "outlined"} contentStyle={{ minHeight: 48 }}
        disabled={saving} onPress={() => void setLanguage(option)}>{languageNames[option]}</Button>)}
    </View>
    {saveFailed && <><Text accessibilityRole="alert">{t("languageSaveFailed")}</Text>
      <Button disabled={saving} onPress={() => void setLanguage(language)}>{t("retry")}</Button></>}
  </View>;
}
