import { DomainError } from "./contracts.ts";
import { parseDate, parseDecimal } from "./input.ts";
import { Decimal } from "./finance.ts";
export type Amounts = {
  contributions: string;
  value: string;
  withdrawals: string;
};
export type PensionSnapshot = Amounts & { date: string };
export type PensionFund = {
  id: string;
  name: string;
  provider: string;
  notes: string;
  closedOn: string | null;
  snapshots: PensionSnapshot[];
};

export function pensionDifference({
  value,
  withdrawals,
  contributions,
}: Amounts) {
  const difference = new Decimal(value).plus(withdrawals).minus(contributions);
  return {
    difference: difference.toFixed(),
    percentage: new Decimal(contributions).isZero()
      ? null
      : difference.div(contributions).times(100).toFixed(),
  };
}
// Snapshots are always stored in ascending date order.
export function pensionsAt(funds: PensionFund[], date: string) {
  const rows = funds.flatMap((fund) => {
    if (fund.closedOn && fund.closedOn <= date) return [];
    const snapshot = fund.snapshots.findLast((s) => s.date <= date);
    return snapshot ? [{ fund, snapshot, ...pensionDifference(snapshot) }] : [];
  });
  const sum = (field: keyof Amounts) =>
    rows
      .reduce((total, row) => total.plus(row.snapshot[field]), new Decimal(0))
      .toFixed();
  const amounts = {
    value: sum("value"),
    contributions: sum("contributions"),
    withdrawals: sum("withdrawals"),
  };
  return { ...amounts, ...pensionDifference(amounts), rows };
}
export function pensionDraft(fund: PensionFund, date: string) {
  const previous = fund.snapshots.findLast((s) => s.date < date);
  return {
    date,
    contributions: previous?.contributions ?? "",
    withdrawals: previous?.withdrawals ?? "0",
    value: "",
  };
}
function invalid(messageKey: string, message: string): never {
  throw new DomainError(message, 422, [{ messageKey, message }]);
}
function amount(text: string) {
  const n = parseDecimal(text);
  if (n.startsWith("-") || n.length > 100)
    invalid("pensionAmount", "Enter a nonnegative amount");
  return n;
}
export type PensionChange =
  | { kind: "close"; date: string; finalWithdrawal: string }
  | { kind: "reopen" }
  | { kind: "delete"; date: string }
  | {
      kind: "save";
      snapshot: Omit<PensionSnapshot, "withdrawals"> & { withdrawals?: string };
      original?: string;
      confirmed?: boolean;
    };
export function changePension(
  fund: PensionFund,
  change: PensionChange,
  today: string,
): PensionFund {
  if (change.kind === "reopen") return { ...fund, closedOn: null };
  if (change.kind === "delete") {
    if (change.date === fund.closedOn)
      invalid("pensionClosed", "Reopen the fund first");
    return {
      ...fund,
      snapshots: fund.snapshots.filter((s) => s.date !== change.date),
    };
  }
  if (change.kind === "close") {
    const last = fund.snapshots.at(-1);
    const date = parseDate(change.date, true);
    if (fund.closedOn || !last || last.date > date || date > today)
      invalid(
        "pensionCloseDate",
        "Close on or after the last statement, through today",
      );
    const withdrawals = new Decimal(last.withdrawals)
      .plus(amount(change.finalWithdrawal))
      .toFixed();
    const snapshot = {
      date,
      contributions: last.contributions,
      value: "0",
      withdrawals,
    };
    return {
      ...changePension(
        fund,
        {
          kind: "save",
          snapshot,
          original: last.date === date ? date : undefined,
          // Closing only adds to the latest totals, even after an accepted correction.
          confirmed: true,
        },
        today,
      ),
      closedOn: date,
    };
  }
  const { original, snapshot } = change;
  const date = parseDate(snapshot.date, true);
  if (date > today) invalid("pensionDate", "Choose today or an earlier date");
  const history = fund.snapshots.filter((s) => s.date !== original);
  if (original && history.length === fund.snapshots.length)
    invalid("pensionMissing", "Snapshot no longer exists");
  if (history.some((s) => s.date === date))
    invalid("pensionDuplicate", "Edit the existing snapshot");
  const previous = history.findLast((s) => s.date < date);
  const next = history.find((s) => s.date > date);
  const row = {
    date,
    value: amount(snapshot.value),
    contributions: amount(snapshot.contributions),
    withdrawals: amount(
      snapshot.withdrawals?.trim() || previous?.withdrawals || "0",
    ),
  };
  if (
    fund.closedOn &&
    (date > fund.closedOn ||
      (original === fund.closedOn &&
        (date !== original || !new Decimal(row.value).isZero())))
  )
    invalid("pensionClosed", "Reopen the fund first");
  if (change.confirmed !== true) {
    const existing =
      original === date
        ? fund.snapshots.find((s) => s.date === date)
        : undefined;
    for (const field of ["contributions", "withdrawals"] as const) {
      const n = new Decimal(row[field]);
      if (existing && n.eq(existing[field])) continue;
      if ((previous && n.lt(previous[field])) || (next && n.gt(next[field])))
        invalid(
          "pensionDecrease",
          "Cumulative amounts decrease. Confirm the correction.",
        );
    }
  }
  history.splice(next ? history.indexOf(next) : history.length, 0, row);
  return { ...fund, snapshots: history };
}
export type PensionCommand =
  | {
      kind: "fund";
      name: string;
      id?: string;
      provider?: string;
      notes?: string;
    }
  | (PensionChange & { id: string });
