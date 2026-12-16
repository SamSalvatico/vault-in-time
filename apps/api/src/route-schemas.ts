import { assetTypes as supportedAssetTypes, exposureLabels } from "@financial-life/domain/contracts";
import { brokerCsvDelimiters } from "@financial-life/domain/broker-import";
import type { Collection } from "@financial-life/data/node/records";
export const text = { type: "string", minLength: 1, maxLength: 1000 };
const decimal = {
  type: "string",
  pattern: "^-?\\d+(?:\\.\\d+)?$",
  maxLength: 1000,
};
const optionalNonnegativeDecimal = { anyOf: [{ ...decimal, pattern: "^\\d+(?:\\.\\d+)?$" }, { type: "null" }] };
export const optionalSaleTaxRate = optionalNonnegativeDecimal;
export const day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const nullableDay = { anyOf: [day, { type: "null" }] };
const fields = {
  accounts: {
    name: text,
    institution: text,
    kind: { enum: ["bank", "broker"], type: "string" },
    trackingStart: nullableDay,
    trackingEnd: nullableDay,
    holdsCash: { type: "boolean" },
  },
  instruments: {
    name: text,
    isin: { anyOf: [text, { type: "null" }] },
    assetType: { type: "string", enum: supportedAssetTypes },
    exposure: { type: "string", enum: Object.keys(exposureLabels) },
    quotation: { type: "string", enum: ["per-unit", "percentage"] },
    defaultBrokerId: { anyOf: [text, { type: "null" }] },
    market: { anyOf: [text, { type: "null" }] },
    eodhdTicker: { anyOf: [text, { type: "null" }] },
    eodhdExchange: { anyOf: [text, { type: "null" }] },
    eodhdQuotationConfirmed: { type: "boolean" },
    saleTaxRateOverride: optionalSaleTaxRate,
    taxSetting: {
      type: "object",
      properties: {
        effectiveDate: day,
        mode: { type: "string", enum: ["default", "manual"] },
        manualRate: optionalSaleTaxRate,
        bondEligibility: { enum: ["qualifying", "standard", null] },
        qualifyingPublicDebtShare: optionalSaleTaxRate,
      },
      required: ["effectiveDate", "mode"],
      additionalProperties: false,
    },
  },
  transactions: {
    cashAdjustment: { type: "boolean" },
    saveId: { type: "string", minLength: 1, maxLength: 200 },
    date: day,
    accountId: text,
    instrumentId: text,
    action: { type: "string", enum: ["buy", "sell", "redemption"] },
    quantity: decimal,
    quote: decimal,
    fee: decimal,
    actualTotal: { anyOf: [decimal, { type: "null" }] },
    grossDisposalProceeds: optionalNonnegativeDecimal,
    note: { type: "string", maxLength: 10000 },
    transactionRef: { anyOf: [{ type: "string", maxLength: 1000 }, { type: "null" }] },
  },
  prices: { date: day, instrumentId: text, quote: decimal },
  cash: { date: day, accountId: text, balance: decimal },
};
const required = {
  accounts: ["name", "institution", "kind"],
  instruments: ["name", "assetType", "quotation"],
  transactions: [
    "date",
    "accountId",
    "instrumentId",
    "action",
    "quantity",
    "quote",
    "fee",
  ],
  prices: ["date", "instrumentId", "quote"],
  cash: ["date", "accountId", "balance"],
};
export function rowSchema(kind: Exclude<Collection, "openingPositions">, patch = false) {
  return {
    type: "object",
    properties: patch && (kind === "cash" || kind === "prices")
      ? { ...fields[kind], expectedAmount: decimal } : fields[kind],
    required: patch ? [] : required[kind],
    additionalProperties: false,
    minProperties: 1,
  };
}
export const batchSchema = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["transactions", "prices", "cash"] },
    rows: { type: "array", minItems: 1, items: { type: "object" } },
    acknowledgedDuplicateKeys: { type: "array", items: text },
  },
  required: ["kind", "rows"],
  additionalProperties: false,
  allOf: (["transactions", "prices", "cash"] as const).map((kind) => ({
    if: { properties: { kind: { const: kind } } },
    then: { properties: { rows: { type: "array", items: rowSchema(kind) } } },
  })),
};
const importProperties = {
  kind: { type: "string", enum: ["accounts", "instruments", "cash", "transactions", "prices", "income"] },
  csv: { type: "string" },
  instrumentTaxMode: { type: "string", enum: ["default", "manual"] },
  choices: { type: "object", maxProperties: 300, additionalProperties: { type: "string", enum: ["keep", "skip"] } },
};
const standardImportSchema = (commit: boolean) => ({
  type: "object", properties: { ...importProperties, ...(commit ? { importId: text, reviewToken: text } : {}) },
  required: commit ? ["kind", "csv", "importId", "reviewToken"] : ["kind", "csv"], additionalProperties: false,
});

const brokerRowLimit = 300;
const brokerChoiceMap = (choice: object) => ({ type: "object", maxProperties: brokerRowLimit, additionalProperties: choice });
const brokerInstrumentChoice = { anyOf: [
  { type: "object", properties: { matchId: text }, required: ["matchId"], additionalProperties: false },
  {
    type: "object",
    properties: { name: text, assetType: fields.instruments.assetType, quotation: fields.instruments.quotation },
    required: ["name", "assetType", "quotation"],
    additionalProperties: false,
  },
] };
const brokerImportSchema = (commit: boolean) => ({
  type: "object",
  properties: {
    kind: { const: "broker" },
    csv: { type: "string" },
    fileName: { type: "string", maxLength: 255 },
    format: { anyOf: [{ const: "directa" }, { type: "object" }] },
    accountId: text,
    openingDate: day,
    quoteDate: day,
    excludedRows: { type: "array", maxItems: brokerRowLimit, uniqueItems: true, items: { type: "integer", minimum: 1 } },
    instruments: brokerChoiceMap(brokerInstrumentChoice),
    duplicates: brokerChoiceMap({ enum: ["keep", "skip"] }),
    quotes: brokerChoiceMap({ type: "string", pattern: "^(?:keep|skip|[1-9][0-9]*)$" }),
    remainingCosts: brokerChoiceMap(decimal),
    ...(commit ? { importId: text, reviewToken: text } : {}),
  },
  required: commit ? ["kind", "csv", "format", "importId", "reviewToken"] : ["kind", "csv", "format"],
  additionalProperties: false,
});
export const importSchema = (commit: boolean) => ({ anyOf: [standardImportSchema(commit), brokerImportSchema(commit)] });
export const brokerInspectSchema = {
  type: "object", required: ["csv"], additionalProperties: false,
  properties: {
    csv: { type: "string" },
    delimiter: { enum: brokerCsvDelimiters },
    headerRow: { type: "integer", minimum: 1 },
  },
};
export const brokerFormatSchema = (patch: boolean) => ({
  type: "object", properties: {
    name: { type: "string", maxLength: 100 },
    format: { type: "object" },
    notes: { anyOf: [
      { type: "null" },
      { type: "object", properties: { en: { type: "string" }, it: { type: "string" } }, required: ["en"], additionalProperties: false },
    ] },
  },
  required: patch ? [] : ["name", "format"], additionalProperties: false, minProperties: 1,
});

export const selectedBody = { type: "object", properties: { date: day, ids: { type: "array", minItems: 1, maxItems: 300, uniqueItems: true, items: text } }, required: ["date", "ids"], additionalProperties: false };
