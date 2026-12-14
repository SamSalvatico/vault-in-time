import { Decimal as BaseDecimal } from "decimal.js";
import { DomainError } from "./contracts.ts";
import type {
  OpeningPosition,
  Transaction,
  TransactionInput,
  Quotation,
} from "./contracts.ts";
export const Decimal = BaseDecimal.clone({
  precision: 40,
  rounding: BaseDecimal.ROUND_HALF_UP,
  toExpNeg: -100000,
  toExpPos: 100000,
});
export function settlementTotal(
  transaction: TransactionInput,
  quotation: Quotation,
): string {
  if (transaction.actualTotal !== null)
    return new Decimal(transaction.actualTotal).toString();
  return new Decimal(transaction.quantity)
    .times(transaction.quote)
    .div(quotation === "percentage" ? 100 : 1)
    .plus(new Decimal(transaction.fee).times(transaction.action === "buy" ? 1 : -1))
    .toString();
}
// Actual totals already include fees; zero is authoritative for every action.
export function purchaseCost(transaction: TransactionInput, quotation: Quotation): string {
  return settlementTotal({ ...transaction, action: "buy" }, quotation);
}
export type HoldingState = {
  quantity: string;
  remainingCost: string;
  averageCost: string | null;
};

export function disposalAmounts(before: HoldingState, after: HoldingState, transaction: TransactionInput, quotation: Quotation) {
  const allocatedCost = new Decimal(before.remainingCost).minus(after.remainingCost).toString();
  const netProceeds = settlementTotal(transaction, quotation);
  const profitLoss = new Decimal(netProceeds).minus(allocatedCost).toString();
  return { allocatedCost, netProceeds, profitLoss };
}

export const emptyHolding = (): HoldingState => ({
  quantity: "0",
  remainingCost: "0",
  averageCost: null,
});
export function openingHolding(opening?: Pick<OpeningPosition, "quantity" | "remainingCost">): HoldingState {
  return opening ? {
    quantity: opening.quantity,
    remainingCost: opening.remainingCost,
    averageCost: new Decimal(opening.remainingCost).div(opening.quantity).toString(),
  } : emptyHolding();
}
export function advanceHolding(
  state: HoldingState,
  t: Transaction,
  quotation: Quotation,
): HoldingState {
  let quantity = new Decimal(state.quantity),
    cost = new Decimal(state.remainingCost);
  const amount = new Decimal(t.quantity);
  if (t.action === "buy") {
    quantity = quantity.plus(amount);
    cost = cost.plus(purchaseCost(t, quotation));
  } else {
    if (amount.gt(quantity))
      throw new DomainError(
        `Transaction ${t.id} on ${t.date} disposes of ${t.quantity}, but only ${quantity} is available`,
        422,
        [
          {
            field: "quantity",
            message: `Transaction ${t.id} on ${t.date} exceeds the available quantity (${quantity})`,
            conflictingTransactionId: t.id,
          },
        ],
      );
    if (amount.eq(quantity)) {
      quantity = new Decimal(0);
      cost = new Decimal(0);
    } else {
      cost = cost.minus(cost.div(quantity).times(amount));
      quantity = quantity.minus(amount);
    }
  }
  return {
    quantity: quantity.toString(),
    remainingCost: cost.toString(),
    averageCost: quantity.isZero() ? null : cost.div(quantity).toString(),
  };
}
export function replayHolding(
  transactions: Transaction[],
  quotation: Quotation,
  asOf: string,
  opening?: OpeningPosition,
): HoldingState {
  return transactions
    .filter((t) => t.date <= asOf)
    .slice().sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.withinDayOrder - b.withinDayOrder ||
        a.id.localeCompare(b.id),
    )
    .reduce((state, t) => advanceHolding(state, t, quotation), openingHolding(opening && opening.date <= asOf ? opening : undefined));
}
