import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WealthPoint } from '@financial-life/domain/contracts';
import { allocationSegments, historyStart, historyPlot } from '../apps/mobile/src/overview-data.ts';

test('mobile history uses calendar months, clamps month ends, and respects available records', () => {
  assert.equal(historyStart('2026-12-01', '3M', '2020-01-01'), '2026-09-01');
  assert.equal(historyStart('2026-12-01', '6M', '2020-01-01'), '2026-06-01');
  assert.equal(historyStart('2026-03-31', '1M', '2020-01-01'), '2026-02-28');
  assert.equal(historyStart('2024-03-31', '1M', '2020-01-01'), '2024-02-29');
  assert.equal(historyStart('2024-02-29', '1Y', '2020-01-01'), '2023-02-28');
  assert.equal(historyStart('2026-12-01', '3M', '2026-11-15'), '2026-11-15');
  assert.equal(historyStart('2026-12-01', 'All', '2020-01-01'), '2020-01-01');
  assert.equal(historyStart('2026-12-01', '3M', null), null);
  assert.equal(historyStart('2026-12-01', 'All', '2026-12-02'), null);
});

function point(date: string, total: string | null, investmentValue: string | null, cashValue: string | null): WealthPoint {
  return { date, total, investmentValue, cashValue, complete: total !== null, knownSubtotal: '0', missing: [], sources: [] };
}

test('mobile history leaves gaps for unknown totals while retaining known component values', () => {
  const plot = historyPlot([
    point('2026-11-01', '110', '100', '10'),
    point('2026-11-02', null, '105', null),
    point('2026-11-03', '130', '115', '15'),
  ]);
  assert.deepEqual(plot.series.total, [[{ index: 0, value: 110 }], [{ index: 2, value: 130 }]]);
  assert.deepEqual(plot.series.investmentValue, [[{ index: 0, value: 100 }, { index: 1, value: 105 }, { index: 2, value: 115 }]]);
  assert.deepEqual(plot.series.cashValue, [[{ index: 0, value: 10 }], [{ index: 2, value: 15 }]]);
  assert.equal(plot.min, 0);
  assert.equal(plot.max, 130);
});

test('mobile history keeps negative cash visible and provides a nonzero scale for zero or missing history', () => {
  const negative = historyPlot([point('2026-11-01', '75', '100', '-25')]);
  assert.equal(negative.min, -25);
  assert.equal(negative.max, 100);
  const zero = historyPlot([point('2026-11-01', '0', '0', '0')]);
  assert.ok(zero.max > zero.min);
  const missing = historyPlot([point('2026-11-01', null, null, null)]);
  assert.deepEqual(missing.series, { total: [], investmentValue: [], cashValue: [] });
  assert.ok(missing.max > missing.min);
});

test('native chart input preserves missing values and exact source amounts', () => {
  const source = [
    point('2026-11-01', '100.1234567890123456789', '125.1234567890123456789', '-25'),
    point('2026-11-02', null, '125', null),
  ];
  assert.deepEqual(historyPlot(source).data, [
    { index: 0, total: 100.12345678901235, investmentValue: 125.12345678901235, cashValue: -25 },
    { index: 1, total: null, investmentValue: 125, cashValue: null },
  ]);
  assert.equal(source[0].total, '100.1234567890123456789');
  assert.equal(source[1].total, null);
});

test('allocation proportions keep each exposure ID and omit zero-width segments', () => {
  assert.deepEqual(allocationSegments([
    { id: 'government-bonds', percentage: '25' },
    { id: 'corporate-bonds', percentage: '0' },
    { id: 'cash', percentage: '75' },
  ]), [{ id: 'government-bonds', share: 25 }, { id: 'cash', share: 75 }]);
});

test('allocation draws no proportions when a share is unknown or the total is zero', () => {
  assert.deepEqual(allocationSegments([{ id: 'equity', percentage: '25' }, { id: 'cash', percentage: null }]), []);
  assert.deepEqual(allocationSegments([{ id: 'cash', percentage: '0' }]), []);
});
