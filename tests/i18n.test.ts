import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranslator, formatDate, formatDecimal, resolveAppLanguage } from "../packages/i18n/src/index.ts";
import { en } from "../packages/i18n/src/en.ts";
import { it } from "../packages/i18n/src/it.ts";

test("uses the first supported language and defaults to English", () => {
  assert.equal(resolveAppLanguage(["fr-FR", "it-IT"]), "it");
  assert.equal(resolveAppLanguage(["en-GB", "it"]), "en");
  assert.equal(resolveAppLanguage(["de-DE"]), "en");
  assert.equal(resolveAppLanguage([]), "en");
});

test("renders full messages with plurals and verbatim user names", () => {
  const t = createTranslator("it");
  assert.equal(t("rowCount", { count: 1 }), "1 riga");
  assert.equal(t("rowCount", { count: 3 }), "3 righe");
  assert.equal(t("deleteNamed", { name: "Rossi & Figli {SRL}" }), "Eliminare Rossi & Figli {SRL}?");
  const fallback = createTranslator("it", {});
  assert.equal(fallback("deleteNamed", { name: "Rossi & Figli" }), "Delete Rossi & Figli?");
});

test("cardinal messages also work without Intl.PluralRules on Android", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "PluralRules")!;
  try {
    Object.defineProperty(Intl, "PluralRules", { ...descriptor, value: undefined });
    const t = createTranslator("it");
    assert.equal(t("rowCount", { count: 1 }), "1 riga");
    assert.equal(t("rowCount", { count: 2 }), "2 righe");
  } finally {
    Object.defineProperty(Intl, "PluralRules", descriptor);
  }
});

test("both catalogs define the same keys, plural branches and variables", () => {
  const messages = (catalog: Record<string, string | Record<string, string>>) =>
    Object.entries(catalog).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [
      key,
      (typeof value === "string" ? [["", value]] : Object.entries(value).sort())
        .map(([form, template]) => [form, [...template.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()]),
    ]);
  assert.deepEqual(messages(en), messages(it));
});

test("formats exact decimals with localized separators and existing rounding", () => {
  assert.equal(formatDecimal("en", "9007199254740993.25"), "9,007,199,254,740,993.25");
  assert.equal(formatDecimal("it", "9007199254740993.25"), "9.007.199.254.740.993,25");
  assert.equal(formatDecimal("it", "-1234.005"), "-1.234,01");
  assert.equal(formatDecimal("en", "-0.004"), "-0.00");
  assert.equal(formatDecimal("it", "0"), "0,00");
  assert.equal(formatDecimal("it", undefined), "Non disponibile");
  assert.equal(formatDecimal("it", "12.12345", 5), "12,12345");
});

test("keeps dates day-first and localizes month names", () => {
  assert.equal(formatDate("en", "2026-03-07"), "07/03/2026");
  assert.equal(formatDate("it", "2026-03-07"), "07/03/2026");
  assert.equal(formatDate("en", "2026-03-07", "month"), "March 2026");
  assert.equal(formatDate("it", "2026-03-07", "month"), "marzo 2026");
});
