import { createTranslator, isAppLanguage, resolveAppLanguage, type AppLanguage } from "@financial-life/i18n";

type PreferencePorts = {
  preferredLanguages(): readonly string[];
  read(): Promise<string | null>;
  write(language: AppLanguage): Promise<void>;
};

export function createMobileLanguage(ports: PreferencePorts) {
  let language = resolveAppLanguage(ports.preferredLanguages());
  return {
    current: () => language,
    async load() {
      try {
        const saved = await ports.read();
        if (isAppLanguage(saved)) language = saved;
      } catch { /* The device default remains usable if storage is unavailable. */ }
      return language;
    },
    async save(next: AppLanguage) {
      language = next;
      await ports.write(next);
    },
    prompt: () => createTranslator(language)("unlockVault"),
  };
}
