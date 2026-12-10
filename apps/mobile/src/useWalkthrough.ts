import { useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import { listRecords, normalizeMetadata } from '@financial-life/data/portable/records';
import { DomainError, type Account, type Instrument } from '@financial-life/domain/contracts';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { appLabel, errorText } from '@financial-life/i18n';
import { useAppLanguage } from './AppLanguage';
import { confirm, ErrorMessage } from './components';
import type { Form } from './forms';
import { deleteGuideDraft, guideDatasetGeneration, readGuideDraft, writeGuideDraft, type GuideDraft, type GuidePosition, type GuideStep } from './guide-draft';
import { GuideEntryError, keepGuide, previewGuide, type GuidePreview } from './guide-portfolio';
import { openLocalDatabase, today } from './storage';
import type { EditRequest } from './screens/Records';
import { entryStep, guideQuotation, guideSections, nextGuidePosition, resumeGuidePosition } from './walkthrough';

const openMemory = () => openLocalDatabase(':memory:');
type Run = { draft: GuideDraft; position: GuidePosition; preview?: GuidePreview };
type Selection = { kind: 'accounts'; row: Account } | { kind: 'instruments'; row: Instrument };

function repairPosition(step: GuideStep): GuidePosition {
  return { step, target: step === 'account' || step === 'instrument' ? 'section' : 'editor' };
}

export function useWalkthrough(db: Database | undefined, { onClose, onChanged, onKept }: {
  onClose: () => void;
  onChanged: () => void;
  onKept: (date: string) => void;
}) {
  const { language, t } = useAppLanguage();
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState('');
  const [exitOpen, setExitOpen] = useState(false);
  const currentForm = useRef<{ form: Form; dirty: boolean }>(undefined);

  function showError(problem: unknown) {
    const detail = problem instanceof GuideEntryError ? problem.cause ?? problem : problem;
    setError(detail instanceof DomainError && detail.errors[0]
      ? errorText(language, t, detail.errors[0]) : appLabel(t, ErrorMessage(detail)));
  }

  function move(next: Run) {
    currentForm.current = undefined;
    setRun(next);
  }

  function close() {
    Keyboard.dismiss();
    currentForm.current = undefined;
    setRun(undefined);
    setExitOpen(false);
    setError('');
    onClose();
  }

  // Sync may have bound this draft to the shared dataset while the guide was open.
  function persist(draft: GuideDraft, position: GuidePosition, editor?: Form) {
    if (!db) return draft;
    const stored = readGuideDraft(db);
    const generation = stored?.id === draft.id ? stored.generation : draft.generation;
    const next = { ...draft, generation, position, editor };
    writeGuideDraft(db, next);
    onChanged();
    return readGuideDraft(db)!;
  }

  function start(route: GuideDraft['route']) {
    if (!db) return;
    setError('');
    move({ draft: { id: Crypto.randomUUID(), generation: guideDatasetGeneration(db), route },
      position: { step: 'account', target: 'records' } });
  }

  function review(draft: GuideDraft) {
    if (!db) return;
    const position = { step: 'preview', target: 'preview' } as const;
    try {
      const preview = previewGuide(db, openMemory, draft);
      move({ draft: draft.position?.target === 'preview' ? draft : persist(draft, position), position, preview });
      setError('');
    } catch (problem) {
      try {
        if (problem instanceof GuideEntryError) {
          const repair = repairPosition(problem.step);
          move({ draft: persist(draft, repair), position: repair });
        } else move({ draft, position });
        showError(problem);
      } catch (failure) {
        move({ draft, position });
        showError(failure);
      }
    }
  }

  function resume(draft: GuideDraft) {
    const position = resumeGuidePosition(draft);
    setError('');
    if (position.target === 'preview') review(draft);
    else move({ draft, position });
  }

  function advance(draft: GuideDraft, editorStep?: GuideStep) {
    if (!db) return;
    let position = nextGuidePosition(draft);
    let issue: GuideEntryError | undefined;
    if (position.target === 'overview' || editorStep === 'purchase') {
      try { previewGuide(db, openMemory, draft); }
      catch (problem) {
        if (!(problem instanceof GuideEntryError) || problem.step === editorStep) {
          throw problem instanceof GuideEntryError ? problem.cause ?? problem : problem;
        }
        issue = problem;
        position = repairPosition(problem.step);
      }
    }
    move({ draft: persist(draft, position), position });
    Keyboard.dismiss();
    if (issue) showError(issue);
    else setError('');
  }

  function navigate() {
    if (!run) return;
    if (run.position.target === 'records') move({ ...run, position: { ...run.position, target: 'section' } });
    else if (run.position.target === 'overview') review(run.draft);
  }

  function openSection() {
    if (!run || run.position.target !== 'section') return;
    move({ ...run, position: { ...run.position, target: 'record' } });
  }

  function openEditor() {
    if (!run || run.position.target !== 'record') return;
    move({ ...run, position: { ...run.position, target: 'editor' } });
  }

  function withInstrument(draft: GuideDraft, instrument: NonNullable<GuideDraft['instrument']>) {
    const purchase = draft.purchase && guideQuotation(draft.instrument) !== guideQuotation(instrument)
      ? { ...draft.purchase, quantity: '', quote: '' } : draft.purchase;
    return { ...draft, instrument, purchase };
  }

  function selectRecord(selection: Selection) {
    if (!db || !run || run.position.target !== 'record' || run.position.step !== entryStep[selection.kind]) return;
    try {
      assertFinancialWrite(db);
      const { draft } = run;
      if (selection.kind === 'accounts') advance({ ...draft, account: { id: selection.row.id } });
      else advance(withInstrument(draft, { id: selection.row.id, quotation: selection.row.quotation }));
    } catch (problem) { showError(problem); }
  }

  function saveEditor(input: Record<string, unknown>) {
    if (!db || !run || run.position.target !== 'editor') return;
    const { draft, position: { step } } = run;
    assertFinancialWrite(db);
    if (step === 'account') {
      const { name, institution, kind, holdsCash } = normalizeMetadata(db, 'accounts', { ...input, id: draft.id });
      advance({ ...draft, account: { create: { name, institution, kind, holdsCash } } }, step);
    } else if (step === 'instrument') {
      const { name, assetType, exposure, quotation } = normalizeMetadata(db, 'instruments', { ...input, id: draft.id });
      advance(withInstrument(draft, { create: { name, assetType, exposure, quotation } }), step);
    } else if (step === 'cash') {
      advance({ ...draft, cash: { date: String(input.date), balance: String(input.balance) } }, step);
    } else {
      const { date, quantity, quote, fee, actualTotal } = input as NonNullable<GuideDraft['purchase']>;
      advance({ ...draft, purchase: { date, quantity, quote, fee, actualTotal } }, step);
    }
  }

  function editRequest(): EditRequest | undefined {
    if (!run || run.position.target !== 'editor') return;
    const { draft, position: { step } } = run;
    let prefill: Form;
    if (step === 'account') {
      prefill = { kind: draft.route === 'cash' ? 'bank' : 'broker',
        ...(draft.account && 'create' in draft.account ? draft.account.create : {}), ...draft.editor };
      if (draft.route === 'purchase') prefill.kind = 'broker';
      if (draft.route === 'cash' || draft.cash) prefill.holdsCash = true;
    } else if (step === 'instrument') {
      prefill = { ...(draft.instrument && 'create' in draft.instrument ? draft.instrument.create : {}), ...draft.editor };
    } else if (step === 'cash') {
      prefill = { date: draft.purchase?.date ?? today(), ...draft.cash, ...draft.editor };
    } else {
      prefill = { ...draft.purchase, actualTotal: draft.purchase?.actualTotal ?? '', ...draft.editor, action: 'buy', cashAdjustment: false };
    }
    return { kind: guideSections[step], prefill };
  }

  function requestExit() {
    if (!run) return;
    const { draft } = run;
    if (draft.account || draft.instrument || draft.cash || draft.purchase || draft.editor || currentForm.current?.dirty) {
      Keyboard.dismiss();
      setExitOpen(true);
    } else {
      if (db && deleteGuideDraft(db, draft.id)) onChanged();
      close();
    }
  }

  function saveAndExit() {
    if (!run) return;
    try {
      const editor = currentForm.current;
      persist(run.draft, run.position, editor?.dirty || run.draft.editor ? editor?.form ?? run.draft.editor : undefined);
      close();
    } catch (problem) { setExitOpen(false); showError(problem); }
  }

  function discard() {
    if (!db || !run) return;
    try {
      deleteGuideDraft(db, run.draft.id);
      onChanged();
      close();
    } catch (problem) { setExitOpen(false); showError(problem); }
  }

  function addCash() {
    if (run?.preview?.cashMissing) move({ draft: run.draft, position: { step: 'cash', target: 'records' } });
  }

  const canSkipCash = run?.draft.route === 'purchase' && run.position.step === 'cash';
  function skipCash() {
    if (!run || !canSkipCash) return;
    const { draft } = run;
    const skip = () => {
      Keyboard.dismiss();
      review({ ...draft, cash: undefined, editor: undefined });
    };
    if (draft.cash || draft.editor || currentForm.current?.dirty) {
      confirm(t, t('guideSkipCash'), t('guideSkipCashPrompt'), skip, true);
    } else skip();
  }

  function keep() {
    if (!db || !run?.preview) return;
    try {
      const result = keepGuide(db, openMemory, run.draft.id, run.preview.token);
      if (result.status === 'preview-changed') {
        setRun({ ...run, preview: result.preview });
        setError(t('guidePreviewChanged'));
      } else {
        close();
        if (result.status === 'kept') onKept(result.date);
      }
    } catch (problem) {
      if (problem instanceof GuideEntryError) {
        const position = repairPosition(problem.step);
        try { move({ draft: persist(run.draft, position), position }); }
        catch (failure) { showError(failure); return; }
      }
      showError(problem);
    }
  }

  const account = run?.draft.account;
  const instrument = run?.draft.instrument;
  return {
    run, error, exitOpen, start, resume, navigate, openSection, openEditor, selectRecord, saveEditor, editRequest,
    requestExit, saveAndExit, discard, addCash, canSkipCash, skipCash, keep, continueGuide: () => setExitOpen(false),
    recordForm: (form: Form, dirty: boolean) => { currentForm.current = { form, dirty }; },
    accountName: account && ('id' in account ? listRecords(db!, 'accounts').find(row => row.id === account.id)?.name : account.create.name),
    instrumentName: instrument && ('id' in instrument ? listRecords(db!, 'instruments').find(row => row.id === instrument.id)?.name : instrument.create.name),
  };
}
