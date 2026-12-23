import { Decimal } from "decimal.js";
import { en } from "./en.ts";
import { it } from "./it.ts";

export type AppLanguage = "en" | "it";
export const appLanguages: readonly AppLanguage[] = ["en", "it"];
export const languageNames = { en: "English", it: "Italiano" } as const;

export function isAppLanguage(value: unknown): value is AppLanguage {
  return value === "en" || value === "it";
}

export function resolveAppLanguage(preferredLanguages: readonly string[]): AppLanguage {
  for (const locale of preferredLanguages) {
    const language = locale.toLowerCase().split(/[-_]/, 1)[0];
    if (isAppLanguage(language)) return language;
  }
  return "en";
}

type Message = string | { one: string; other: string };
export type MessageKey = keyof typeof en;
type Values = Record<string, string | number | boolean | null | undefined>;
type Catalog = Partial<Record<MessageKey, Message>>;
export type Translator = (key: MessageKey, values?: Values) => string;

export function createTranslator(language: AppLanguage, catalog: Catalog = language === "it" ? it : en, onMissing?: (key: MessageKey) => void): Translator {
  const plurals = typeof Intl.PluralRules === "function" ? new Intl.PluralRules(language) : undefined;
  const numbers = new Intl.NumberFormat(language === "it" ? "it-IT" : "en-GB", { maximumFractionDigits: 20 });
  return (key, values = {}) => {
    const translation = catalog[key];
    if (translation === undefined) onMissing?.(key);
    const message = translation ?? en[key] as Message;
    const count = Number(values.count);
    // Hermes can lack PluralRules. Both supported languages use “one” for an absolute count of one.
    const singular = plurals ? plurals.select(count) === "one" : Math.abs(count) === 1;
    const template = typeof message === "string" ? message : message[singular ? "one" : "other"];
    return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = values[name];
      if (!Object.hasOwn(values, name)) return placeholder;
      return typeof value === "number" ? numbers.format(value) : String(value ?? "");
    });
  };
}

export function isMessageKey(value: unknown): value is MessageKey {
  return typeof value === "string" && Object.hasOwn(en, value);
}

const labelKeys = new Map<string, MessageKey>(Object.entries(en).flatMap(([key, value]) =>
  typeof value === "string" && !value.includes("{") ? [[value, key as MessageKey] as const] : []));

export function appLabel(t: Translator, label: string): string {
  const key = labelKeys.get(label);
  return key ? t(key) : label;
}

export function taxRuleEntries(language: AppLanguage, t: Translator, rates: { standard: string; publicDebt: string; fundPublicDebt: string; taxableShare: string }) {
  const values = {
    standard: formatExactDecimal(language, rates.standard),
    publicDebt: formatExactDecimal(language, rates.publicDebt),
    fundPublicDebt: formatExactDecimal(language, rates.fundPublicDebt, 2),
    taxableShare: formatExactDecimal(language, rates.taxableShare),
  };
  return [
    { title: t("taxStocksTitle"), description: t("taxRuleStocks", values) },
    { title: t("taxBondsTitle"), description: t("taxRuleBonds", values) },
    { title: t("taxFundsTitle"), description: t("taxRuleFunds", values) },
  ];
}

const recordLabels: Record<string, string> = {pension_funds:'Pension funds',pension_snapshots:'Pension snapshots',accounts:'Accounts',instruments:'Instruments',transactions:'Transactions',prices:'Price observations',cash_snapshots:'Cash snapshots',import_receipts:'Import results',eodhd_results:'Retained fetched quotes',eodhd_receipts:'Price-save results',cash_adjustments:'Cash adjustments',manual_save_receipts:'Manual-save results',income:'Income receipts',allocation_configuration:'Allocation configuration',bond_payments:'Bond schedules',bond_receipts:'Bond receipt decisions',bond_actual_links:'Bond actual links',monthly_reviews:'Monthly reviews',review_accounts:'Review accounts',review_checks:'Review checks',review_versions:'Completion versions',review_dependencies:'Review dependencies',sale_tax_default_rates:'Legacy asset-type rates',sale_tax_instrument_overrides:'Legacy instrument overrides',instrument_tax_settings:'Dated instrument tax settings',tax_residence:'Tax residence'};

export function dataRecordLabel(t: Translator, table: string) {
  return appLabel(t, recordLabels[table] ?? table.replaceAll("_", " "));
}

export function restorePreviewWarnings(language: AppLanguage, t: Translator, preview: {
  warnings: string[];
  warningDetails?: { message: string; messageKey: string; messageValues?: Record<string, string> }[];
  configurationDifferences: string[];
  configurationDetails?: { key: "staleDays" | "priceDateGapDays"; backup: number; destination: number }[];
}) {
  if (language === "en") return { warnings: preview.warnings, configurationDifferences: preview.configurationDifferences };
  const warnings = preview.warningDetails?.map(issue => {
    const values = issue.messageValues;
    return errorText(language, t, {
      ...issue, messageValues: values?.reason ? { ...values, reason: appLabel(t, values.reason) } : values,
    });
  }) ?? preview.warnings.map(value => appLabel(t, value));
  const configurationDifferences = preview.configurationDetails?.map(({ key, ...values }) => t("backupConfigurationDifference", {
    ...values, setting: t(key === "staleDays" ? "backupStaleDays" : "backupPriceDateGapDays"),
  })) ?? preview.configurationDifferences;
  return { warnings, configurationDifferences };
}

export function restoreResultText(t: Translator, status: "succeeded" | "not-applied") {
  return t(status === "succeeded" ? "restoreSucceeded" : "restoreNotApplied");
}

const syncLabels = {
  "not-connected": "notConnected",
  preparing: "setupInProgress",
  syncing: "syncing",
  pending: "pendingChanges",
  "up-to-date": "syncExchanged",
  conflict: "syncConflicts",
  failed: "syncFailed",
  "replacement-required": "syncDatasetChoice",
} as const;

export function syncStatusText(t: Translator, phase: keyof typeof syncLabels) {
  return t(syncLabels[phase]);
}

export function errorText(language: AppLanguage, t: Translator, issue: { message: string; messageKey?: string; messageValues?: Values }) {
  if (language === "en") return issue.message;
  return isMessageKey(issue.messageKey) ? t(issue.messageKey, issue.messageValues) : t("requestFailed");
}

const locale = { en: "en-GB", it: "it-IT" } as const;

export function formatDecimal(language: AppLanguage, value: string | number | null | undefined, precision = 2): string {
  if (value == null) return (language === "it" ? it : en).unavailable;
  const [whole, fraction] = new Decimal(value).toFixed(precision, Decimal.ROUND_HALF_UP).split(".");
  const group = language === "it" ? "." : ",";
  const decimal = language === "it" ? "," : ".";
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return fraction === undefined ? grouped : grouped + decimal + fraction;
}

export function formatExactDecimal(language: AppLanguage, value: string, minimumPrecision = 0): string {
  return formatDecimal(language, value, Math.max(minimumPrecision, new Decimal(value).decimalPlaces()));
}

export function formatMoney(language: AppLanguage, value: string | number | null | undefined, missing?: string): string {
  return value == null ? missing ?? formatDecimal(language, value) : formatDecimal(language, value) + " EUR";
}

export function formatTimestamp(language: AppLanguage, value: Date | string, timeOnly = false): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return String(value);
  return timeOnly ? date.toLocaleTimeString(locale[language]) : date.toLocaleString(locale[language]);
}

export function formatDate(language: AppLanguage, date: string, style: "numeric" | "month" | "short" = "numeric"): string {
  const value = new Date(/^\d{4}-\d{2}$/.test(date) ? date + "-01" : date);
  if (Number.isNaN(value.getTime())) return date;
  const options: Intl.DateTimeFormatOptions = style === "month"
    ? { month: "long", year: "numeric" }
    : { day: "2-digit", month: style === "short" ? "short" : "2-digit", year: "numeric" };
  if (style === "numeric") {
    const parts = value.toISOString().slice(0, 10).split("-");
    return [parts[2], parts[1], parts[0]].join("/");
  }
  return new Intl.DateTimeFormat(locale[language], { ...options, timeZone: "UTC" }).format(value);
}
