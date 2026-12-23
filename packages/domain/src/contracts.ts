import type { InstrumentTaxSetting } from "./sale-tax.ts";

export type ISODate = string;
export type DecimalString = string;
export type Action = "buy" | "sell" | "redemption";
export const assetTypes = ["etf", "fund", "stock", "bond", "certificate", "etc", "etn"] as const;
export type AssetType = (typeof assetTypes)[number];
export const exposureLabels = {
  unspecified: "Unspecified",
  equity: "Equity",
  "government-bonds": "Government bonds",
  "corporate-bonds": "Corporate bonds",
  "diversified-bonds": "Diversified bonds",
  "money-market": "Money market",
  commodities: "Commodities",
  mixed: "Mixed",
  other: "Other",
} as const;
export type Exposure = keyof typeof exposureLabels;
const allExposures = Object.keys(exposureLabels) as Exposure[];
export const exposuresByAssetType: Record<AssetType, readonly Exposure[]> = {
  etf: allExposures,
  bond: ["unspecified", "government-bonds", "corporate-bonds", "diversified-bonds", "mixed", "other"],
  stock: ["equity"],
  certificate: allExposures,
  fund: allExposures,
  etc: allExposures,
  etn: allExposures,
};
export type Quotation = "per-unit" | "percentage";
export type EntryKind = "transactions" | "prices" | "cash";
export type Account = {
  id: string;
  name: string;
  institution: string;
  kind: "bank" | "broker";
  trackingStart: ISODate | null;
  trackingEnd: ISODate | null;
  holdsCash: boolean;
};
export type Instrument = {
  id: string;
  name: string;
  isin: string | null;
  assetType: AssetType;
  exposure: Exposure;
  quotation: Quotation;
  defaultBrokerId: string | null;
  market: string | null;
  eodhdTicker: string | null;
  eodhdExchange: string | null;
  eodhdQuotationConfirmed: boolean;
  saleTaxRateOverride?: DecimalString;
  taxHistory?: InstrumentTaxSetting[];
};
export type TransactionInput = {
  cashAdjustment?: boolean;
  accountId: string;
  instrumentId: string;
  date: ISODate;
  action: Action;
  quantity: DecimalString;
  quote: DecimalString;
  fee: DecimalString;
  actualTotal: DecimalString | null;
  grossDisposalProceeds?: DecimalString | null;
  note?: string;
  transactionRef?: string | null;
};
export type Transaction = TransactionInput & {
  id: string;
  withinDayOrder: number;
};
export type OpeningPosition = {
  accountId: string;
  instrumentId: string;
  date: ISODate;
  quantity: DecimalString;
  remainingCost: DecimalString;
  sourceReference: string;
};
export type Price = {
  instrumentId: string;
  date: ISODate;
  quote: DecimalString;
};
export type CashSnapshot = {
  accountId: string;
  date: ISODate;
  balance: DecimalString;
};
export type EntryRow = TransactionInput | Price | CashSnapshot;
export type RowError = {
  row?: number;
  field?: string;
  message: string;
  messageKey?: string;
  messageValues?: Record<string, string | number>;
  conflictingTransactionId?: string;
};
export type ApiFailure = { code: string; errors: RowError[] };
export type Duplicate = { key: string; rows: number[]; existingIds: string[] };
export type BatchRequest = {
  kind: EntryKind;
  rows: EntryRow[];
  acknowledgedDuplicateKeys?: string[];
};
export type BatchPreview = {
  rows: EntryRow[];
  errors: RowError[];
  duplicates: Duplicate[];
};
export type SavedBatch = { records: EntryRow[] };
export class DomainError extends Error {
  status: number;
  code: string;
  errors: RowError[];
  constructor(
    message: string,
    status = 422,
    errors: RowError[] = [{ message }],
    code = "validation",
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}
export type ReportFilter = {
  includePensions?: boolean;
  accountIds?: string[];
  assetTypes?: AssetType[];
  includeCash: boolean;
};
export type Holding = {
  firstTrackedDate?: ISODate;
  accountId: string;
  accountName: string;
  instrumentId: string;
  instrumentName: string;
  assetType: AssetType;
  exposure: Exposure;
  quotation: Quotation;
  quantity: string;
  remainingCost: string;
  averageCost: string | null;
  value: string | null;
  unrealizedProfitLoss: string | null;
  priceDate: string | null;
  quote: string | null;
};
export type CashValuation = {
  accountId: string;
  accountName: string;
  value: string | null;
  sourceDate: string | null;
  snapshotBalance?: string;
  calculated?: boolean;
};
export type WealthPoint = {
  pensionValue?: string;
  pensions?: { id: string; name: string; date: string; value: string }[];
  date: string;
  complete: boolean;
  total: string | null;
  knownSubtotal: string;
  investmentValue: string | null;
  cashValue: string | null;
  sources: { component: string; date: string | null }[];
  missing: string[];
};
export type HoldingsReport = WealthPoint & {
  holdings: Holding[];
  cash: CashValuation[];
  purchaseCost: string;
  unrealizedProfitLoss: string | null;
};
export type PortfolioOverview = {
  state: "setup" | "before-history" | "incomplete" | "complete";
  firstRecordedDate: ISODate | null;
  canStartWithCash: boolean;
  report: HoldingsReport;
};
export type PeriodComparison = {
  from: string;
  to: string;
  startingValue: string | null;
  endingValue: string | null;
  absoluteChange: string | null;
  percentageChange: string | null;
  reason: string | null;
};

export type CashPreview = { effectiveDate: string; change: string; sourceDate: string | null; value: string | null; covered: boolean };
