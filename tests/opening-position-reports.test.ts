import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openDatabase } from "@financial-life/data/node/db";
import { bondCalendar, saveBondPayment, saveBondReceipt } from "@financial-life/data/portable/bonds";
import { mutateRecord, saveManualTransaction, saveOpeningPosition } from "@financial-life/data/portable/records";
import {
  comparePeriod,
  historyRange,
  holdingsAt,
  instrumentReport,
  portfolioOverviewAt,
  realizedProfitLoss,
  wealthSeries,
} from "@financial-life/data/portable/reports";
import { investmentReturns } from "@financial-life/data/portable/returns";
import { decideReviewCheck, monthlyReview } from "@financial-life/data/portable/reviews";
import { saleTaxEstimate } from "@financial-life/data/portable/sale-tax-estimate";

const openingDate = "2026-10-10";
const from = "2026-10-11";
const saleDate = "2026-10-20";
const to = "2026-10-31";
const filter = { includeCash: false };

function setup(t: TestContext) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  db.exec(`
    INSERT INTO accounts (id, name, institution, kind, holds_cash)
    VALUES ('a', 'Broker', 'Bank', 'broker', 0);
    INSERT INTO instruments (id, name, asset_type, quotation, exposure)
    VALUES ('i', 'Shares', 'stock', 'per-unit', 'equity'), ('b', 'Bond', 'bond', 'percentage', 'government-bonds');
  `);
  const opening = (instrumentId = "i", quantity = "10", remainingCost = "100") =>
    saveOpeningPosition(db, {
      accountId: "a", instrumentId, date: openingDate, quantity, remainingCost, sourceReference: "Broker snapshot",
    });
  const sale = () => saveManualTransaction(db, {
    accountId: "a", instrumentId: "i", date: saleDate, action: "sell", quantity: "4", quote: "15", fee: "0", actualTotal: null,
  });
  const prices = () => db.prepare(`INSERT INTO prices (instrument_id, date, quote)
    VALUES ('i', ?, '12'), ('i', ?, '15')`).run(openingDate, to);
  return { db, opening, sale, prices };
}

test("an opening position establishes history without a purchase", t => {
  const { db, opening, prices } = setup(t);
  opening();
  prices();
  assert.deepEqual(historyRange(db, filter), { from: openingDate, to });
  assert.equal(portfolioOverviewAt(db, "2026-10-09").state, "before-history");
  assert.equal(portfolioOverviewAt(db, openingDate).report.total, "120");
  assert.equal(holdingsAt(db, openingDate, filter).holdings[0].firstTrackedDate, openingDate);
  assert.deepEqual(wealthSeries(db, "2026-10-09", from, filter).map(point => point.total), ["0", "120", "120"]);
  const details = instrumentReport(db, "i", [], null, to);
  assert.equal(details.from, openingDate);
  assert.deepEqual(details.purchases, []);
});

test("a later sale allocates previously reported remaining cost", t => {
  const { db, opening, sale, prices } = setup(t);
  opening();
  const transaction = sale();
  prices();
  const holding = holdingsAt(db, to, filter).holdings[0];
  assert.equal(holding.quantity, "6");
  assert.equal(holding.remainingCost, "60");
  assert.equal(holding.unrealizedProfitLoss, "30");
  const realized = realizedProfitLoss(db, from, to, filter);
  assert.equal(realized.total.allocatedCost, "40");
  assert.equal(realized.total.profitLoss, "20");
  assert.equal(saleTaxEstimate(db, transaction.id).allocatedCost, "40");
  assert.equal(comparePeriod(db, openingDate, to, filter).endingValue, "90");
});

test("a return that spans the opening date has partial coverage", t => {
  const { db, opening, sale, prices } = setup(t);
  opening();
  sale();
  prices();
  const report = investmentReturns(db, openingDate, to, filter);
  assert.equal(report.total.complete, false);
  assert.equal(report.total.gain, null);
  assert.equal(report.total.xirr, null);
  assert.equal(report.byAccount[0].complete, false);
  assert.equal(report.byInstrument[0].firstTrackedDate, openingDate);
  assert.equal(report.total.purchases, "0");
  assert.equal(report.total.disposals, "60");
});

test("a return that starts the following day uses the opening valuation and actual cash flows", t => {
  const { db, opening, sale, prices } = setup(t);
  opening();
  sale();
  prices();
  const report = investmentReturns(db, from, to, filter);
  assert.equal(report.total.complete, true);
  assert.equal(report.total.opening, "120");
  assert.equal(report.total.closing, "90");
  assert.equal(report.total.gain, "30");
  assert.notEqual(report.total.xirr, null);
  assert.deepEqual(report.flows.map(flow => [flow.source, flow.amount]), [
    ["opening", "-120"], ["sell", "60"], ["closing", "90"],
  ]);
});

test("bond schedules use opening nominal amounts on and after the opening date", t => {
  const { db, opening } = setup(t);
  opening("b", "1000", "980");
  const before = saveBondPayment(db, { instrumentId: "b", date: openingDate, paymentType: "coupon", amount: "2" });
  const after = saveBondPayment(db, { instrumentId: "b", date: from, paymentType: "coupon", amount: "2" });
  const calendar = bondCalendar(db, { today: saleDate, from: openingDate, to });
  assert.equal(calendar.rows.some(row => row.paymentId === before.id), false);
  assert.equal(calendar.rows.find(row => row.paymentId === after.id)?.gross, "20");
});

test("monthly quantity checks invalidate a decision when the opening date changes", t => {
  const { db, opening } = setup(t);
  opening();
  const options = { today: "2026-11-01" };
  const review = () => monthlyReview(db, "2026-10", options).accounts[0];
  assert.equal(review().quantities[0]?.recorded, "10");
  const quantities = review().checks.find(check => check.key === "quantities")!;
  decideReviewCheck(db, "2026-10", "a", "quantities", {
    decision: "exception", reason: "Statement pending", fingerprint: quantities.fingerprint,
  }, options);
  mutateRecord(db, "openingPositions", ["a", "i"], { date: "2026-10-09" });
  assert.equal(review().checks.find(check => check.key === "quantities")?.needsReview, true);
});

test("bond receipts stay flagged after an opening correction is reverted", t => {
  const { db, opening } = setup(t);
  opening("b", "1000", "980");
  const payment = saveBondPayment(db, { instrumentId: "b", date: from, paymentType: "coupon", amount: "2" });
  saveBondReceipt(db, payment.id, "a", { status: "not-expected", note: "Inspected" }, saleDate);
  const review = () => bondCalendar(db, { today: saleDate, from: openingDate, to }).rows.find(row => row.paymentId === payment.id);
  assert.equal(review()?.needsReview, false);
  mutateRecord(db, "openingPositions", ["a", "b"], { quantity: "2000" });
  assert.equal(review()?.needsReview, true);
  mutateRecord(db, "openingPositions", ["a", "b"], { quantity: "1000" });
  assert.equal(review()?.needsReview, true);
});
