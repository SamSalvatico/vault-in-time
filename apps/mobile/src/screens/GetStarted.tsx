import { useState } from 'react';
import type { Database } from '@financial-life/data/database';
import { useAppLanguage } from '../AppLanguage';
import { ErrorMessage, Notice, Page, Section } from '../components';
import { WalkthroughAction } from '../WalkthroughUI';
import { deleteGuideDraft, isGuideDraftCurrent, readGuideDraft, type GuideDraft } from '../guide-draft';

export function GetStarted({ db, onClose, onChanged, onStart, onResume }: {
  db: Database;
  onClose: () => void;
  onChanged: () => void;
  onStart: (route: GuideDraft['route']) => void;
  onResume: (draft: GuideDraft) => void;
}) {
  const { t } = useAppLanguage();
  const draft = readGuideDraft(db);
  const obsolete = draft && !isGuideDraftCurrent(db, draft);
  const [switchTo, setSwitchTo] = useState<GuideDraft['route']>();
  const [error, setError] = useState('');
  const guideName = (route: GuideDraft['route']) => t(route === 'cash' ? 'guideRecordCash' : 'guideRecordPurchase');

  function select(route: GuideDraft['route']) {
    if (!draft) onStart(route);
    else if (!obsolete && draft.route === route) onResume(draft);
    else setSwitchTo(route);
  }

  function replaceDraft() {
    if (!draft || !switchTo) return;
    try {
      if (!deleteGuideDraft(db, draft.id)) throw new Error(t('guideClearFailed'));
      onChanged();
      onStart(switchTo);
    } catch (problem) { setError(ErrorMessage(problem)); }
  }

  return <Page><Section title={t('guideGetStarted')}>
    <Notice>{t('guidePromise')}</Notice>
    {obsolete && <Notice error>{t('guideDatasetReplaced')}</Notice>}
    {error && <Notice error>{error}</Notice>}
    {switchTo && draft ? <>
      <Notice>{t('guideSwitchDraft', { guide: guideName(draft.route) })}</Notice>
      {!obsolete && <WalkthroughAction mode="primary" onPress={() => onResume(draft)}>{t('guideResume')}</WalkthroughAction>}
      <WalkthroughAction onPress={replaceDraft}>{t('guideDeleteAndStart')}</WalkthroughAction>
      <WalkthroughAction onPress={() => setSwitchTo(undefined)}>{t('cancel')}</WalkthroughAction>
    </> : <>
      {draft && !obsolete && <WalkthroughAction mode="primary" onPress={() => onResume(draft)}>{t('guideResumeNamed', { guide: guideName(draft.route) })}</WalkthroughAction>}
      <WalkthroughAction onPress={() => select('cash')}>{guideName('cash')}</WalkthroughAction>
      <WalkthroughAction onPress={() => select('purchase')}>{guideName('purchase')}</WalkthroughAction>
      <WalkthroughAction onPress={onClose}>{t('back')}</WalkthroughAction>
    </>}
  </Section></Page>;
}
