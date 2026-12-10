import type { GuideDraft, GuidePosition, GuideStep } from './guide-draft.ts';

export const guideSections = {
  account: 'accounts', instrument: 'instruments', cash: 'cash', purchase: 'transactions',
} as const;

export function nextGuidePosition(draft: GuideDraft): GuidePosition {
  if (!draft.account) return { step: 'account', target: 'section' };
  if (draft.route === 'cash' && !draft.cash) return { step: 'cash', target: 'section' };
  if (draft.route === 'purchase' && !draft.instrument) return { step: 'instrument', target: 'section' };
  if (draft.route === 'purchase' && (!draft.purchase?.quantity || !draft.purchase.quote)) {
    return { step: 'purchase', target: 'section' };
  }
  return { step: 'preview', target: 'overview' };
}

export function resumeGuidePosition(draft: GuideDraft): GuidePosition {
  const position = draft.position ?? nextGuidePosition(draft);
  return !draft.position && position.target === 'section' ? { ...position, target: 'records' } : position;
}

export function guideTab(position: GuidePosition) {
  if (position.target === 'records') return 'records';
  if (position.target === 'overview') return 'overview';
  return undefined;
}

export function guideScreen(position: GuidePosition) {
  return position.target === 'records' || position.target === 'preview' ? 'overview' : 'records';
}

export function guideQuotation(instrument: GuideDraft['instrument']) {
  return !instrument ? undefined : 'id' in instrument ? instrument.quotation : instrument.create.quotation;
}

export const entryStep = {
  accounts: 'account', instruments: 'instrument', cash: 'cash', transactions: 'purchase',
} as const satisfies Record<string, GuideStep>;
