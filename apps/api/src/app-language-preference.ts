import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

type AppLanguage = "en" | "it";
export type AppLanguagePreference = { path: string; defaultLanguage: AppLanguage };
export const appLanguagePath = "/api/preferences/app-language";

export async function readAppLanguage({ path, defaultLanguage }: AppLanguagePreference): Promise<AppLanguage> {
  try {
    const language = (await readFile(path, "utf8")).trim();
    return language === "it" || language === "en" ? language : defaultLanguage;
  } catch {
    return defaultLanguage;
  }
}

export async function saveAppLanguage(path: string, language: AppLanguage): Promise<void> {
  const temporary = path + "." + randomUUID();
  try {
    await writeFile(temporary, language + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
