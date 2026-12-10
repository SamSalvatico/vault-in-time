import type { Database } from '@financial-life/data/database';
import { checksum } from '@financial-life/data/portable/backups';
import { createMetadata, listRecords, saveBatch, saveManualTransaction, validateBatch } from '@financial-life/data/portable/records';
import { holdingsAt } from '@financial-life/data/portable/reports';
import { DomainError, type Account, type HoldingsReport, type ISODate, type TransactionInput } from '@financial-life/domain/contracts';
import { parseDate } from '@financial-life/domain/input';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { canStartGuide, deleteGuideDraft, isGuideDraftCurrent, readGuideDraft, type GuideDraft, type GuideStep } from './guide-draft.ts';

export type GuidePreview = {
  accountName: string;
  date: ISODate;
  cashDate?: ISODate;
  purchaseDate?: ISODate;
  cashMissing: boolean;
  runValue: string;
  liveValue?: string;
  liveIncomplete: boolean;
  report: HoldingsReport;
  token: string;
};

export class GuideEntryError extends Error {
  readonly step: GuideStep;

  constructor(step: GuideStep, message: string, cause?: DomainError) {
    super(message, { cause });
    this.step = step;
  }
}

function checkEntry<T>(step: GuideStep, run: () => T): T {
  try { return run(); }
  catch (error) {
    if (error instanceof DomainError) throw new GuideEntryError(step, error.errors[0]?.message ?? error.message, error);
    throw error;
  }
}

function guideInputs(db: Database, draft: GuideDraft) {
  if (!isGuideDraftCurrent(db, draft)) throw new Error('The dataset was replaced. Delete this draft to start again.');
  const accountChoice = draft.account;
  const account: Account | Omit<Account, 'id'> | undefined = accountChoice && ('id' in accountChoice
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

  const purchase = draft.purchase && { ...draft.purchase, date: checkEntry('purchase', () => parseDate(draft.purchase!.date, true)) };
  const cash = draft.cash && { ...draft.cash, date: checkEntry('cash', () => parseDate(draft.cash!.date, true)) };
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
    checkEntry('purchase', () => saveManualTransaction(db, { ...purchase, saveId }));
  }
  const cash = draft.cash;
  if (cash) checkEntry('cash', () => saveBatch(db, { kind: 'cash', rows: [{ ...cash, accountId }] }));
}

export function previewGuide(db: Database, openMemory: () => Database, draft: GuideDraft): GuidePreview {
  const { account, instrument, date, entries } = guideInputs(db, draft);
  if (draft.account && 'id' in draft.account) {
    const accountId = draft.account.id;
    if (entries.purchase && draft.instrument && 'id' in draft.instrument) {
      const checked = validateBatch(db, { kind: 'transactions', rows: [{
        ...entries.purchase, accountId, instrumentId: draft.instrument.id, action: 'buy',
      }] });
      if (checked.errors.length) {
        throw new GuideEntryError('purchase', checked.errors[0].message, new DomainError('Purchase not saved', 422, checked.errors));
      }
      if (checked.duplicates.length) throw new GuideEntryError('purchase', 'A matching purchase already exists. Review it in Records.');
    }
    if (entries.cash && listRecords(db, 'cash').some(row => row.accountId === accountId && row.date === entries.cash?.date)) {
      throw new GuideEntryError('cash', 'A cash balance already exists for this account and date. Choose another date, or exit to edit it in Records.');
    }
  }
  const live = holdingsAt(db, date, { includeCash: true });
  const liveValue = canStartGuide(db) ? undefined : live.knownSubtotal;
  const cashMissing = draft.route === 'purchase' && account.holdsCash && !entries.cash &&
    !('id' in account && live.cash.some(row => row.accountId === account.id && row.sourceDate !== null));
  const memory = openMemory();
  try {
    const accountId = checkEntry('account', () => createMetadata(memory, 'accounts', account).id);
    const instrumentId = instrument && checkEntry('instrument', () => createMetadata(memory, 'instruments', { ...instrument, defaultBrokerId: null }).id);
    if (instrument && 'id' in instrument && instrumentId) {
      const prices = listRecords(db, 'prices').filter(row => row.instrumentId === instrument.id && row.date <= date);
      if (prices.length) saveBatch(memory, { kind: 'prices', rows: prices.map(row => ({ ...row, instrumentId })) });
    }
    saveEntries(memory, entries, accountId, instrumentId);
    const report = holdingsAt(memory, date, { accountIds: [accountId], includeCash: true });
    const token = checksum({ cash: entries.cash, purchase: entries.purchase, account, instrument, date,
      sources: report.sources, runValue: report.knownSubtotal, cashMissing, liveValue,
      liveIncomplete: !live.complete, liveSources: liveValue === undefined ? undefined : live.sources });
    return { accountName: account.name, date, cashDate: entries.cash?.date, purchaseDate: entries.purchase?.date,
      cashMissing, runValue: report.knownSubtotal, liveValue, liveIncomplete: !live.complete, report, token };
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
