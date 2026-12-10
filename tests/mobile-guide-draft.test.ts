import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '@financial-life/data/node/db';
import { createBackupService, datasetGeneration } from '@financial-life/data/portable/backups';
import { createMetadata, listRecords, mutateRecord, saveBatch, saveManualTransaction } from '@financial-life/data/portable/records';
import { initializeReplica } from '../packages/sync/src/local.ts';
import { initializeSupport, putProperty } from '../packages/sync/src/replica-support.ts';
import { canStartGuide, deleteGuideDraft, guideDatasetGeneration, initializeGuideDraft, readGuideDraft, writeGuideDraft, type GuideDraft } from '../apps/mobile/src/guide-draft.ts';
import { keepGuide, previewGuide } from '../apps/mobile/src/guide-portfolio.ts';

const config = { staleDays: 7, priceDateGapDays: 5 };
const backups = createBackupService(() => openDatabase(':memory:'), '0.1.0');

test('a draft survives restart and stays outside financial backups and the sync journal', t => {
  const directory = mkdtempSync(join(tmpdir(), 'onboarding-'));
  const path = join(directory, 'financial.sqlite');
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const db = openDatabase(path);
  initializeReplica(db);
  initializeGuideDraft(db);
  db.exec('UPDATE sync_state SET enrolled=1');
  const before = backups.createBackup(db, config).data;
  const draft: GuideDraft = { id: 'one', generation: datasetGeneration(db), route: 'cash', cash: { date: '2026-11-01', balance: '500' } };
  writeGuideDraft(db, draft);
  db.close();

  const reopened = openDatabase(path);
  t.after(() => reopened.close());
  initializeGuideDraft(reopened);
  assert.deepEqual(readGuideDraft(reopened), draft);
  assert.deepEqual(backups.createBackup(reopened, config).data, before);
  assert.deepEqual(reopened.prepare('SELECT * FROM sync_journal').all(), []);
  assert.equal(deleteGuideDraft(reopened, draft.id), true);
  assert.equal(readGuideDraft(reopened), null);
  assert.deepEqual(reopened.prepare('SELECT * FROM sync_journal').all(), []);
});

for (const route of ['cash', 'purchase'] as const) {
  test(`guide eligibility ends after the first ${route}, even if the record is future dated`, t => {
    const db = openDatabase(':memory:');
    t.after(() => db.close());
    const account = createMetadata(db, 'accounts', { name: 'Broker', institution: 'Broker', kind: 'broker', holdsCash: true });
    const instrument = createMetadata(db, 'instruments', { name: 'Share', assetType: 'stock', exposure: 'equity', quotation: 'per-unit' });
    assert.equal(canStartGuide(db), true);
    const date = '2040-01-01';
    if (route === 'cash') saveBatch(db, { kind: 'cash', rows: [{ accountId: account.id, date, balance: '0' }] });
    else saveManualTransaction(db, { accountId: account.id, instrumentId: instrument.id, date, action: 'buy', quantity: '5', quote: '100', fee: '0', actualTotal: null });
    assert.equal(canStartGuide(db), false);
  });
}

test('stale draft identity protects the current draft', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initializeGuideDraft(db);
  const draft: GuideDraft = { id: 'current', generation: datasetGeneration(db), route: 'cash' };
  writeGuideDraft(db, draft);
  assert.equal(deleteGuideDraft(db, 'old'), false);
  assert.throws(() => writeGuideDraft(db, { ...draft, id: 'old' }));
  db.exec("UPDATE dataset_generation SET generation='other'");
  assert.throws(() => writeGuideDraft(db, { ...draft, cash: { date: '2026-11-01', balance: '1' } }));
  assert.deepEqual(readGuideDraft(db), draft);
  assert.equal(deleteGuideDraft(db, draft.id), true);
});

const memory = () => openDatabase(':memory:');

function guideDatabase(t: { after: (fn: () => void) => void }) {
  const db = memory();
  t.after(() => db.close());
  initializeReplica(db);
  initializeGuideDraft(db);
  return db;
}

function purchaseDraft(db: ReturnType<typeof memory>): GuideDraft {
  return {
    id: 'purchase-guide', generation: datasetGeneration(db), route: 'purchase',
    account: { create: { name: 'Brokerage', institution: 'Example', kind: 'broker', holdsCash: true } },
    instrument: { create: { name: 'ETF', assetType: 'etf', exposure: 'equity', quotation: 'per-unit' } },
    purchase: { date: '2026-11-01', quantity: '5', quote: '100', fee: '0', actualTotal: null },
  };
}

test('cash preview shows the dated balance, including zero', t => {
  const db = guideDatabase(t);
  const draft: GuideDraft = {
    id: 'cash-guide', generation: datasetGeneration(db), route: 'cash',
    account: { create: { name: 'Savings', institution: 'Example', kind: 'bank', holdsCash: true } },
    cash: { date: '2026-11-01', balance: '500' },
  };
  const preview = previewGuide(db, memory, draft);
  assert.equal(preview.report.cashValue, '500');
  assert.equal(preview.date, '2026-11-01');
  assert.equal(previewGuide(db, memory, { ...draft, cash: { ...draft.cash!, balance: '0' } }).report.cashValue, '0');
  assert.deepEqual(listRecords(db, 'cash'), []);
  writeGuideDraft(db, draft);
  assert.deepEqual(keepGuide(db, memory, draft.id, preview.token), { status: 'kept', date: preview.date });
  assert.equal(listRecords(db, 'cash')[0].balance, '500');
});

test('purchase preview values unit and percentage quotations and distinguishes missing cash', t => {
  const db = guideDatabase(t);
  const draft = purchaseDraft(db);
  const perUnit = previewGuide(db, memory, draft);
  assert.equal(perUnit.report.investmentValue, '500');
  assert.equal(perUnit.report.cashValue, null);
  const percentage = previewGuide(db, memory, {
    ...draft, instrument: { create: { name: 'Bond', assetType: 'bond', exposure: 'government-bonds', quotation: 'percentage' } },
    purchase: { ...draft.purchase!, quantity: '1000', quote: '98' },
    cash: { date: '2026-11-05', balance: '15' },
  });
  assert.equal(percentage.report.investmentValue, '980');
  assert.equal(percentage.report.cashValue, '15');
  assert.equal(percentage.date, '2026-11-05');
  assert.equal(percentage.report.holdings[0].priceDate, '2026-11-01');
});

test('an existing price takes precedence and an updated price requires another Keep decision', t => {
  const db = guideDatabase(t);
  const instrument = createMetadata(db, 'instruments', { name: 'ETF', assetType: 'etf', exposure: 'equity', quotation: 'per-unit' });
  const draft: GuideDraft = { ...purchaseDraft(db), instrument: { id: instrument.id, quotation: 'per-unit' } };
  const date = '2026-11-01';
  saveBatch(db, { kind: 'prices', rows: [{ instrumentId: instrument.id, date, quote: '110' }] });
  writeGuideDraft(db, draft);
  const preview = previewGuide(db, memory, draft);
  assert.equal(preview.report.investmentValue, '550');
  mutateRecord(db, 'prices', [instrument.id, date], { quote: '120' });
  const result = keepGuide(db, memory, draft.id, preview.token);
  assert.equal(result.status, 'preview-changed');
  assert.equal(result.preview.report.investmentValue, '600');
  assert.deepEqual(listRecords(db, 'transactions'), []);
  assert.equal(deleteGuideDraft(db, draft.id), true);
  assert.equal(listRecords(db, 'prices')[0].quote, '120');
  assert.equal(listRecords(db, 'instruments')[0].id, instrument.id);
});

test('a stale account or quotation and an out-of-range date preserve the guide draft', t => {
  const db = guideDatabase(t);
  const account = createMetadata(db, 'accounts', { name: 'Brokerage', institution: 'Example', kind: 'broker', holdsCash: true });
  const instrument = createMetadata(db, 'instruments', { name: 'ETF', assetType: 'etf', exposure: 'equity', quotation: 'per-unit' });
  const draft: GuideDraft = { ...purchaseDraft(db), account: { id: account.id }, instrument: { id: instrument.id, quotation: 'per-unit' } };
  writeGuideDraft(db, draft);
  const { token } = previewGuide(db, memory, draft);
  mutateRecord(db, 'accounts', [account.id], { trackingStart: '2026-11-02' });
  assert.throws(() => keepGuide(db, memory, draft.id, token), /tracked dates/);
  mutateRecord(db, 'accounts', [account.id], { trackingStart: null });
  mutateRecord(db, 'instruments', [instrument.id], { quotation: 'percentage' });
  assert.throws(() => keepGuide(db, memory, draft.id, token), /quotation/);
  mutateRecord(db, 'instruments', [instrument.id], { quotation: 'per-unit' });
  mutateRecord(db, 'accounts', [account.id]);
  assert.throws(() => keepGuide(db, memory, draft.id, token), /account/);
  assert.deepEqual(readGuideDraft(db), draft);
  assert.deepEqual(listRecords(db, 'transactions'), []);
});

test('Keep rolls back metadata, purchase and price if clearing the draft fails, then saves once on retry', t => {
  const db = guideDatabase(t);
  const draft = purchaseDraft(db);
  writeGuideDraft(db, draft);
  const { token, date } = previewGuide(db, memory, draft);
  const before = backups.createBackup(db, config).data;
  db.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON mobile_guide_draft BEGIN SELECT RAISE(ABORT, 'delete failed'); END");
  assert.throws(() => keepGuide(db, memory, draft.id, token), /delete failed/);
  assert.deepEqual(backups.createBackup(db, config).data, before);
  assert.deepEqual(readGuideDraft(db), draft);
  db.exec('DROP TRIGGER fail_delete');
  assert.deepEqual(keepGuide(db, memory, draft.id, token), { status: 'kept', date });
  assert.deepEqual(keepGuide(db, memory, draft.id, token), { status: 'draft-missing' });
  assert.equal(listRecords(db, 'accounts').length, 1);
  assert.equal(listRecords(db, 'instruments').length, 1);
  assert.equal(listRecords(db, 'transactions').length, 1);
  assert.equal(listRecords(db, 'prices')[0].quote, '100');
  assert.equal(readGuideDraft(db), null);
});

test('ordinary sync keeps the draft usable, while joining a different shared generation does not', t => {
  const db = guideDatabase(t);
  initializeSupport(db);
  db.exec("UPDATE sync_state SET enrolled=1, dataset_id='shared', generation_id='first'");
  putProperty(db, 'instanceEpoch', datasetGeneration(db));
  const draft = { ...purchaseDraft(db), generation: guideDatasetGeneration(db) };
  writeGuideDraft(db, draft);
  const { token } = previewGuide(db, memory, draft);

  db.exec("UPDATE dataset_generation SET generation='synced'");
  putProperty(db, 'instanceEpoch', 'synced');
  assert.equal(previewGuide(db, memory, draft).token, token);
  db.exec("UPDATE sync_state SET generation_id='replacement'");
  assert.throws(() => keepGuide(db, memory, draft.id, token), /dataset was replaced/);
  assert.deepEqual(readGuideDraft(db), draft);
});

test('a later exchange can bind a local draft left behind by interrupted enrollment', async t => {
  const { bindGuideDraftToSharedDataset } = await import('../apps/mobile/src/guide-draft.ts');
  const db = guideDatabase(t);
  initializeSupport(db);
  const draft = purchaseDraft(db);
  writeGuideDraft(db, draft);
  db.exec("UPDATE sync_state SET enrolled=1, dataset_id='shared', generation_id='first'");
  putProperty(db, 'instanceEpoch', datasetGeneration(db));
  bindGuideDraftToSharedDataset(db);
  const bound = readGuideDraft(db)!;
  assert.notEqual(bound.generation, draft.generation);
  db.exec("UPDATE dataset_generation SET generation='synced'");
  putProperty(db, 'instanceEpoch', 'synced');
  const { token, date } = previewGuide(db, memory, bound);
  assert.deepEqual(keepGuide(db, memory, bound.id, token), { status: 'kept', date });
});

test('local-format entry dates use the same normalized source and valuation dates at preview and Keep', t => {
  const db = guideDatabase(t);
  const draft: GuideDraft = { ...purchaseDraft(db), cash: { date: '05/11/2026', balance: '200' } };
  const preview = previewGuide(db, memory, draft);
  assert.equal(preview.date, '2026-11-05');
  assert.equal(preview.cashDate, '2026-11-05');
  assert.equal(preview.report.cashValue, '200');
  writeGuideDraft(db, draft);
  assert.deepEqual(keepGuide(db, memory, draft.id, preview.token), { status: 'kept', date: '2026-11-05' });
  assert.equal(listRecords(db, 'cash')[0].date, '2026-11-05');

  const cash: GuideDraft = { ...draft, route: 'cash', instrument: undefined, purchase: undefined };
  assert.equal(previewGuide(db, memory, cash).date, '2026-11-05');
});

test('a recorded zero cash balance satisfies the purchase guide without adding live cash to the run', t => {
  const db = guideDatabase(t);
  const account = createMetadata(db, 'accounts', { name: 'Brokerage', institution: 'Example', kind: 'broker', holdsCash: true });
  saveBatch(db, { kind: 'cash', rows: [{ accountId: account.id, date: '2026-10-31', balance: '0' }] });
  const preview = previewGuide(db, memory, { ...purchaseDraft(db), account: { id: account.id } });
  assert.equal(preview.cashMissing, false);
  assert.equal(preview.liveValue, '0');
  assert.equal(preview.report.investmentValue, '500');
  assert.equal(preview.cashDate, undefined);
});

test('a live cash snapshot for the same date must be corrected before preview or Keep', t => {
  const db = guideDatabase(t);
  const account = createMetadata(db, 'accounts', { name: 'Bank', institution: 'Example', kind: 'bank', holdsCash: true });
  const date = '2026-11-01';
  const draft: GuideDraft = { id: 'cash', generation: datasetGeneration(db), route: 'cash', account: { id: account.id }, cash: { date, balance: '40' } };
  writeGuideDraft(db, draft);
  const { token } = previewGuide(db, memory, draft);
  saveBatch(db, { kind: 'cash', rows: [{ accountId: account.id, date, balance: '15' }] });
  const chooseDate = { step: 'cash', message: /another date/ };
  assert.throws(() => previewGuide(db, memory, draft), chooseDate);
  assert.throws(() => keepGuide(db, memory, draft.id, token), chooseDate);
  assert.equal(readGuideDraft(db)?.cash?.balance, '40');
  assert.equal(listRecords(db, 'cash')[0].balance, '15');
});

test('a matching live purchase must be corrected before preview or Keep', t => {
  const db = guideDatabase(t);
  const account = createMetadata(db, 'accounts', { name: 'Brokerage', institution: 'Example', kind: 'broker', holdsCash: false });
  const instrument = createMetadata(db, 'instruments', { name: 'ETF', assetType: 'etf', exposure: 'equity', quotation: 'per-unit' });
  const draft: GuideDraft = { ...purchaseDraft(db), account: { id: account.id }, instrument: { id: instrument.id, quotation: 'per-unit' } };
  writeGuideDraft(db, draft);
  const { token } = previewGuide(db, memory, draft);
  saveManualTransaction(db, { ...draft.purchase!, action: 'buy', accountId: account.id, instrumentId: instrument.id });
  assert.throws(() => previewGuide(db, memory, draft), { step: 'purchase', message: /matching purchase/ });
  assert.throws(() => keepGuide(db, memory, draft.id, token), { step: 'purchase', message: /matching purchase/ });
  assert.equal(listRecords(db, 'transactions').length, 1);
});

test('a previous guide resumes at its first incomplete step and keeps any saved values', async t => {
  const { resumeGuidePosition } = await import('../apps/mobile/src/walkthrough.ts');
  const db = guideDatabase(t);
  const draft = purchaseDraft(db);
  const partial = { ...draft, purchase: { ...draft.purchase!, quantity: '' } };
  writeGuideDraft(db, partial);
  assert.deepEqual(resumeGuidePosition(readGuideDraft(db)!), { step: 'purchase', target: 'records' });
  assert.equal(readGuideDraft(db)?.purchase?.date, '2026-11-01');
});
