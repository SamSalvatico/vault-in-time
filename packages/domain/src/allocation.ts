import { Decimal } from "./finance.ts";
import { exposureLabels } from "./contracts.ts";
import type { HoldingsReport } from "./contracts.ts";

export type AllocationGrouping = "exposure" | "assetType" | "account" | "instrument";
export type AllocationGroup = {
  id: string;
  label: string;
  value: string | null;
  knownSubtotal: string;
  percentage: string | null;
};

export function allocationGroups(report: HoldingsReport, grouping: AllocationGrouping): AllocationGroup[] {
  const items = report.holdings.filter(h => !new Decimal(h.quantity).isZero()).map(h => ({
    id: grouping === "account" ? h.accountId : grouping === "instrument" ? h.instrumentId : h[grouping],
    label: grouping === "account" ? h.accountName : grouping === "instrument" ? h.instrumentName : grouping === "exposure" ? exposureLabels[h.exposure] : h.assetType.toUpperCase(),
    value: h.value,
  }));
  for (const cash of report.cash) items.push({
    id: grouping === "account" ? cash.accountId : "cash",
    label: grouping === "account" ? cash.accountName : "Cash",
    value: cash.value,
  });
  if (report.pensions?.length) items.push({ id: "pensions", label: "Pension funds", value: report.pensionValue! });
  const percentages = report.complete && report.total !== null && new Decimal(report.total).gt(0)
    && items.every(item => item.value !== null && !new Decimal(item.value).isNegative());
  const groups = new Map<string, AllocationGroup>();
  for (const item of items) {
    const group = groups.get(item.id) ?? { id: item.id, label: item.label, value: "0", knownSubtotal: "0", percentage: null };
    if (item.value === null) group.value = null;
    else {
      group.knownSubtotal = new Decimal(group.knownSubtotal).plus(item.value).toString();
      if (group.value !== null) group.value = group.knownSubtotal;
    }
    groups.set(item.id, group);
  }
  return [...groups.values()].map(group => ({
    ...group,
    percentage: percentages ? new Decimal(group.value!).div(report.total!).times(100).toString() : null,
  })).sort((a, b) => new Decimal(b.knownSubtotal).comparedTo(a.knownSubtotal) || a.label.localeCompare(b.label));
}

