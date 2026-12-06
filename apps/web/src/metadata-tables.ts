import { assetTypes, exposureLabels } from "@financial-life/domain/contracts";
import type { Account, Instrument } from "@financial-life/domain/contracts";
import { UNAVAILABLE } from "./table-query.ts";
import type { TableDefinition } from "./table-query.ts";

export type ObservationContext = {
  loading: boolean; failed: boolean;
  snapshots: Readonly<Record<string, string>>;
  prices: Readonly<Record<string, string>>;
};
export function accountTable(accounts: readonly Account[], observations: ObservationContext): TableDefinition<Account> {
  return { id: "accounts", label: "Accounts", search: row => [row.id, row.name, row.institution], fields: [
    { id: "name", label: "Name", type: "text", filterable: false, value: row => row.name },
    { id: "institution", label: "Institution", type: "text", filterable: false, value: row => row.institution },
    { id: "kind", label: "Kind", type: "choice", value: row => row.kind, options: ["bank", "broker"].map(value => ({ value, label: value, localize: true })) },
    { id: "holdsCash", label: "Holds cash", type: "choice", value: row => row.holdsCash, options: [{ value: "true", label: "Yes", localize: true }, { value: "false", label: "No", localize: true }] },
    { id: "trackingStart", label: "Tracking start", type: "date", nullable: true, value: row => row.trackingStart },
    { id: "trackingEnd", label: "Tracking end", type: "date", nullable: true, value: row => row.trackingEnd },
    { id: "latestSnapshot", label: "Latest snapshot", type: "date", nullable: true,
      value: row => !row.holdsCash || observations.loading || observations.failed ? UNAVAILABLE : observations.snapshots[row.id] ?? null },
  ] };
}
export function instrumentTable(instruments: readonly Instrument[], accounts: readonly Account[], observations: ObservationContext): TableDefinition<Instrument> {
  const brokers = accounts.filter(account => account.kind === "broker");
  return { id: "instruments", label: "Instruments", search: row => [row.id, row.name, row.isin, row.eodhdTicker, row.eodhdExchange, accounts.find(a => a.id === row.defaultBrokerId)?.name], fields: [
    { id: "name", label: "Name", type: "text", filterable: false, value: row => row.name },
    { id: "isin", label: "ISIN", type: "text", nullable: true, value: row => row.isin },
    { id: "eodhdTicker", label: "Ticker", type: "text", nullable: true, value: row => row.eodhdTicker },
    { id: "eodhdExchange", label: "Exchange", type: "text", nullable: true, value: row => row.eodhdExchange },
    { id: "assetType", label: "Type", type: "choice", value: row => row.assetType, options: assetTypes.map(value => ({ value, label: value.toUpperCase(), localize: true })) },
    { id: "exposure", label: "Exposure", type: "choice", value: row => row.exposure, sortValue: row => exposureLabels[row.exposure], options: Object.entries(exposureLabels).map(([value, label]) => ({ value, label, localize: true })) },
    { id: "defaultBrokerId", label: "Default broker", type: "choice", nullable: true, value: row => row.defaultBrokerId,
      sortValue: row => accounts.find(a => a.id === row.defaultBrokerId)?.name ?? null, options: brokers.map(a => ({ value: a.id, label: a.name })) },
    { id: "quotation", label: "Quotation", type: "choice", value: row => row.quotation, options: [{ value: "per-unit", label: "EUR per unit", localize: true }, { value: "percentage", label: "Percentage of nominal", localize: true }] },
    { id: "latestPrice", label: "Latest price", type: "date", nullable: true, value: row => observations.loading || observations.failed ? UNAVAILABLE : observations.prices[row.id] ?? null },
  ] };
}
