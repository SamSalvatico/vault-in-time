import type { Database } from '@financial-life/data/database';
import { checksum } from '@financial-life/data/portable/backups';
import { createMetadata, listRecords, saveBatch, saveManualTransaction, validateBatch } from '@financial-life/data/portable/records';
import { holdingsAt } from '@financial-life/data/portable/reports';
import type { HoldingsReport, ISODate, TransactionInput } from '@financial-life/domain/contracts';
import { parseDate } from '@financial-life/domain/input';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { deleteGuideDraft, isGuideDraftCurrent, readGuideDraft, type GuideDraft } from './guide-draft.ts';

export type GuidePreview = { accountName: string; date: ISODate; cashDate?: ISODate; purchaseDate?: ISODate; report: HoldingsReport; token: string };

export class GuideEntryError extends Error {
  readonly step: 'account' | 'instrument' | 'cash' | 'purchase';

  constructor(step: GuideEntryError['step'], message: string) {
    super(message);
    this.step = step;
  }
}

function guideInputs(db: Database, draft: GuideDraft) {
  if (!isGuideDraftCurrent(db, draft)) throw new Error('The dataset was replaced. Delete this draft to start again.');
  const accountChoice = draft.account;
  const account = accountChoice && ('id' in accountChoice
    ? listRecords(db, 'accounts').find(row => row.id === accountChoice.id)
    : { ...accountChoice.create, trackingStart: null, trackingEnd: null });
  if (!account) throw new GuideEntryError('account', 'Select an account for the guide.');
  if (draft.route === 'purchase' && account.kind !== 'broker') throw new GuideEntryError('account', 'Select a broker account.');
  if ((draft.route === 'cash' || draft.cash) && !account.holdsCash) throw new GuideEntryError('account', 'Select an account that tracks cash.');

  const instrumentChoice = draft.instrument;
  const instrument = instrumentChoice && ('id' in instrumentChoice
    ? listRecords(db, 'instruments').find(row => row.id === instrumentChoice.id)
    : instrumentChoice.create);
  if (draft.route === 'purchase' && !instrument) throw new GuideEntryError('instrument', 'Select an instrument for the purchase.');
  if (instrument && instrumentChoice && 'id' in instrumentChoice && instrument.quotation !== instrumentChoice.quotation) {
    throw new GuideEntryError('instrument', 'The instrument quotation changed. Check the quantity and price.');
  }

  const cash = draft.cash && { ...draft.cash, date: parseDate(draft.cash.date, true) };
  const purchase = draft.purchase && { ...draft.purchase, date: parseDate(draft.purchase.date, true) };
  const primary = draft.route === 'cash' ? cash : purchase;
  if (!primary) throw new GuideEntryError(draft.route, 'Enter the record to see its value.');
  for (const [step, record] of [['cash', cash], ['purchase', purchase]] as const) {
    if (record && ((account.trackingStart && record.date < account.trackingStart) || (account.trackingEnd && record.date > account.trackingEnd))) {
      throw new GuideEntryError(step, 'Choose a date within this account’s tracked dates.');
    }
  }
  const date = cash && cash.date > primary.date ? cash.date : primary.date;
  return { account, instrument, date, entries: { ...draft, cash, purchase } };
}

function saveEntries(db: Database, draft: GuideDraft, accountId: string, instrumentId?: string, saveId?: string) {
  if (draft.route === 'purchase' && draft.purchase && instrumentId) {
    const purchase: TransactionInput = { ...draft.purchase, accountId, instrumentId, action: 'buy' };
    if (saveId && validateBatch(db, { kind: 'transactions', rows: [purchase] }).duplicates.length) {
      throw new GuideEntryError('purchase', 'A matching purchase already exists. Review it in Records.');
    }
    saveManualTransaction(db, { ...purchase, saveId });
  }
  if (draft.cash) saveBatch(db, { kind: 'cash', rows: [{ ...draft.cash, accountId }] });
}

export function previewGuide(db: Database, openMemory: () => Database, draft: GuideDraft): GuidePreview {
  const { account, instrument, date, entries } = guideInputs(db, draft);
  const memory = openMemory();
  try {
    const accountId = createMetadata(memory, 'accounts', account).id;
    const instrumentId = instrument && createMetadata(memory, 'instruments', { ...instrument, defaultBrokerId: null }).id;
    if (instrument && 'id' in instrument && instrumentId) {
      const prices = listRecords(db, 'prices').filter(row => row.instrumentId === instrument.id && row.date <= date);
      if (prices.length) saveBatch(memory, { kind: 'prices', rows: prices.map(row => ({ ...row, instrumentId })) });
    }
    saveEntries(memory, entries, accountId, instrumentId);
    const report = holdingsAt(memory, date, { accountIds: [accountId], includeCash: true });
    const token = checksum({ entries, account, instrument, date, sources: report.sources,
      values: [report.total, report.cashValue, report.investmentValue, report.holdings[0]?.quote ?? null] });
    return { accountName: account.name, date, cashDate: entries.cash?.date, purchaseDate: entries.purchase?.date, report, token };
  } finally {
    memory.close();
  }
}

type KeepResult = { status: 'kept'; date: ISODate } | { status: 'preview-changed'; preview: GuidePreview } | { status: 'draft-missing' };

export function keepGuide(db: Database, openMemory: () => Database, id: string, previewToken: string): KeepResult {
  assertFinancialWrite(db);
  return db.transaction((): KeepResult => {
    const draft = readGuideDraft(db);
    if (!draft || draft.id !== id) return { status: 'draft-missing' };
    const preview = previewGuide(db, openMemory, draft);
    if (preview.token !== previewToken) return { status: 'preview-changed', preview };
    const { account, instrument, entries } = guideInputs(db, draft);
    const accountId = 'id' in account ? account.id : createMetadata(db, 'accounts', account).id;
    const instrumentId = instrument && ('id' in instrument ? instrument.id : createMetadata(db, 'instruments', instrument).id);
    saveEntries(db, entries, accountId, instrumentId, draft.id);
    if (!deleteGuideDraft(db, draft.id)) throw new Error('The guide draft could not be cleared. Try again.');
    return { status: 'kept', date: preview.date };
  }).immediate();
}
