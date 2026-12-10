import { useEffect, useState } from 'react';
import { BackHandler, Keyboard, View } from 'react-native';
import { Button, Checkbox, Text } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import { listRecords, normalizeMetadata } from '@financial-life/data/portable/records';
import { assetTypes, DomainError, exposureLabels, exposuresByAssetType, type AssetType, type ISODate, type Quotation } from '@financial-life/domain/contracts';
import { appLabel, errorText, formatDate, formatMoney } from '@financial-life/i18n';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { useAppLanguage } from '../AppLanguage';
import { Action, Choice, confirm, ErrorMessage, Field, Notice, Page, PrimaryAction, SearchChoice, Section, styles } from '../components';
import { assetTypeLabels } from '../forms';
import { deleteGuideDraft, guideDatasetGeneration, isGuideDraftCurrent, readGuideDraft, writeGuideDraft, type GuideDraft } from '../guide-draft';
import { GuideEntryError, keepGuide, previewGuide, type GuidePreview } from '../guide-portfolio';
import { openLocalDatabase, today } from '../storage';

type Step = 'start' | GuideEntryError['step'] | 'preview';
const memory = () => openLocalDatabase(':memory:');

function nextStep(draft: GuideDraft): Step {
  if (!draft.account) return 'account';
  if (draft.route === 'cash') return draft.cash ? 'preview' : 'cash';
  if (!draft.instrument) return 'instrument';
  return draft.purchase?.quantity && draft.purchase.quote ? 'preview' : 'purchase';
}

export function GetStarted({ db, onClose, onChanged, onKept }: {
  db: Database;
  onClose: () => void;
  onChanged: () => void;
  onKept: (date: ISODate) => void;
}) {
  const { t, language } = useAppLanguage();
  const [draft, setDraft] = useState(() => readGuideDraft(db));
  const [step, setStep] = useState<Step>(() => draft ? nextStep(draft) : 'start');
  const [preview, setPreview] = useState<GuidePreview>();
  const [error, setError] = useState('');
  const obsolete = draft && !isGuideDraftCurrent(db, draft);

  function showError(problem: unknown) {
    setError(problem instanceof DomainError && problem.errors[0]
      ? errorText(language, t, problem.errors[0]) : appLabel(t, ErrorMessage(problem)));
    if (problem instanceof GuideEntryError) setStep(problem.step);
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => subscription.remove();
  }, [onClose]);

  useEffect(() => {
    if (step !== 'preview' || !draft || preview || obsolete) return;
    try { setPreview(previewGuide(db, memory, draft)); }
    catch (problem) { showError(problem); }
  }, [db, draft, obsolete, preview, step]);

  function advance(next: GuideDraft, requestPreview = false) {
    try {
      const step = requestPreview ? 'preview' : nextStep(next);
      const result = requestPreview ? previewGuide(db, memory, next) : undefined;
      writeGuideDraft(db, next);
      Keyboard.dismiss();
      setDraft(next);
      setPreview(result);
      setStep(step);
      setError('');
      onChanged();
    } catch (problem) { showError(problem); }
  }

  function finish() {
    if (!draft || !preview) return;
    try {
      const result = keepGuide(db, memory, draft.id, preview.token);
      if (result.status === 'preview-changed') {
        setPreview(result.preview);
        setError(t('guidePreviewChanged'));
      } else if (result.status === 'kept') onKept(result.date);
      else onClose();
    } catch (problem) { showError(problem); }
  }

  function discard() {
    if (!draft) return;
    confirm(t, t('guideDelete'), t('guideDeletePrompt'), () => {
      try {
        deleteGuideDraft(db, draft.id);
        onChanged();
        onClose();
      } catch (problem) { showError(problem); }
    }, true);
  }

  function openStep(next: Step) { setStep(next); setError(''); }

  function start(route: GuideDraft['route']) {
    try {
      assertFinancialWrite(db);
      advance({ id: Crypto.randomUUID(), generation: guideDatasetGeneration(db), route });
    } catch (problem) { showError(problem); }
  }
  const dateText = (date: ISODate) => formatDate(language, date);
  const money = (value: string) => formatMoney(language, value);

  return <Page>
    {obsolete && <Notice error>{t('guideDatasetReplaced')}</Notice>}
    {error && <Notice error>{error}</Notice>}
    {!draft && <Section title={t('startWithMyData')}>
      <Notice>{t('guidePromise')}</Notice>
      <PrimaryAction onPress={() => start('cash')}>{t('guideRecordCash')}</PrimaryAction>
      <Action onPress={() => start('purchase')}>{t('guideRecordPurchase')}</Action>
    </Section>}
    {draft && !obsolete && <>
      {step === 'account' && <GuideAccountForm db={db} draft={draft} onSave={account => {
        try {
          if ('create' in account) normalizeMetadata(db, 'accounts', { ...account.create, id: draft.id });
          advance({ ...draft, account });
        } catch (problem) { showError(problem); }
      }}/>}
      {step === 'instrument' && <GuideInstrumentForm db={db} draft={draft} onSave={instrument => {
        try {
          if ('create' in instrument) normalizeMetadata(db, 'instruments', { ...instrument.create, id: draft.id });
          const purchase = draft.purchase && quotationOf(draft.instrument) !== quotationOf(instrument)
            ? { ...draft.purchase, quantity: '', quote: '' } : draft.purchase;
          advance({ ...draft, instrument, purchase });
        } catch (problem) { showError(problem); }
      }}/>}
      {step === 'cash' && <GuideCashForm draft={draft} onSave={cash => advance({ ...draft, cash }, true)}/>}
      {step === 'purchase' && <GuidePurchaseForm draft={draft} onSave={purchase => advance({ ...draft, purchase }, true)}/>}
      {step === 'preview' && preview && <Section title={t('preview')}>
        <Notice>{t('guidePreviewHint')}</Notice>
        <Text variant="titleMedium">{preview.accountName}</Text>
        <Text>{t('valuationDate')} {dateText(preview.date)}</Text>
        {preview.purchaseDate && preview.report.investmentValue !== null && <View>
          <Text variant="labelLarge">{t('investments')}</Text>
          <Text variant="headlineSmall" selectable style={styles.amount}>{money(preview.report.investmentValue)}</Text>
          <Text>{t('guidePurchaseSource', { date: dateText(preview.purchaseDate) })}</Text>
          {preview.report.holdings[0]?.priceDate && <Text>{t('guidePriceSource', { date: dateText(preview.report.holdings[0].priceDate) })}</Text>}
        </View>}
        {preview.cashDate && preview.report.cashValue !== null && <View>
          <Text variant="labelLarge">{t('cash')}</Text>
          <Text variant="headlineSmall" selectable style={styles.amount}>{money(preview.report.cashValue)}</Text>
          <Text>{t('guideCashSource', { date: dateText(preview.cashDate) })}</Text>
        </View>}
        {preview.report.cashValue === null && <Notice tone="warning" live>{t('guideCashMissing')}</Notice>}
        <PrimaryAction onPress={finish}>{t('guideKeep')}</PrimaryAction>
        {preview.report.cashValue === null && <Action onPress={() => openStep('cash')}>{t('guideAddCash')}</Action>}
        {draft.cash && <Action onPress={() => openStep('cash')}>{t('guideEditCash')}</Action>}
        {draft.purchase && <Action onPress={() => openStep('purchase')}>{t('guideEditPurchase')}</Action>}
      </Section>}
    </>}
    {draft && <Action onPress={discard}>{t('guideDelete')}</Action>}
    <Button onPress={onClose} contentStyle={styles.touchTarget}>{t('guideClose')}</Button>
  </Page>;
}

function quotationOf(instrument: GuideDraft['instrument']): Quotation {
  return !instrument ? 'per-unit' : 'id' in instrument ? instrument.quotation : instrument.create.quotation;
}

function GuideAccountForm({ db, draft, onSave }: {
  db: Database; draft: GuideDraft; onSave: (account: NonNullable<GuideDraft['account']>) => void;
}) {
  const { t } = useAppLanguage();
  const initial = draft.account && 'create' in draft.account ? draft.account.create : undefined;
  const [name, setName] = useState(initial?.name ?? '');
  const [institution, setInstitution] = useState(initial?.institution ?? '');
  const [kind, setKind] = useState(initial?.kind ?? (draft.route === 'cash' ? 'bank' : 'broker'));
  const [holdsCash, setHoldsCash] = useState(initial?.holdsCash ?? true);
  const accounts = listRecords(db, 'accounts').filter(account => draft.route === 'cash' ? account.holdsCash : account.kind === 'broker');
  return <Section title={t('account')}>
    {accounts.length > 0 && <SearchChoice label={t('account')} value={draft.account && 'id' in draft.account ? draft.account.id : ''}
      options={accounts.map(account => ({ value: account.id, label: account.name }))} onChange={id => onSave({ id })}/>}
    <Text variant="titleMedium">{t('createAccount')}</Text>
    <Field label={appLabel(t, 'Name')} value={name} onChange={setName}/>
    <Field label={appLabel(t, 'Institution')} value={institution} onChange={setInstitution}/>
    {draft.route === 'cash' ? <Choice label={t('accountKind')} value={kind} options={[
      { value: 'bank', label: t('bank') }, { value: 'broker', label: t('broker') },
    ]} onChange={value => setKind(value === 'bank' ? 'bank' : 'broker')}/> :
      <Checkbox.Item label={t('editorTrackCash')} status={holdsCash ? 'checked' : 'unchecked'} onPress={() => setHoldsCash(!holdsCash)} style={styles.touchTarget}/>}
    <PrimaryAction onPress={() => onSave({ create: { name, institution, kind, holdsCash } })}>{t('guideNext')}</PrimaryAction>
  </Section>;
}

function GuideInstrumentForm({ db, draft, onSave }: {
  db: Database; draft: GuideDraft; onSave: (instrument: NonNullable<GuideDraft['instrument']>) => void;
}) {
  const { t } = useAppLanguage();
  const initial = draft.instrument && 'create' in draft.instrument ? draft.instrument.create : undefined;
  const [name, setName] = useState(initial?.name ?? '');
  const [assetType, setAssetType] = useState<AssetType>(initial?.assetType ?? 'etf');
  const [exposure, setExposure] = useState(initial?.exposure ?? 'unspecified');
  const [quotation, setQuotation] = useState<Quotation>(initial?.quotation ?? 'per-unit');
  const instruments = listRecords(db, 'instruments');
  return <Section title={appLabel(t, 'Instrument')}>
    {instruments.length > 0 && <SearchChoice label={appLabel(t, 'Instrument')} value={draft.instrument && 'id' in draft.instrument ? draft.instrument.id : ''}
      options={instruments.map(instrument => ({ value: instrument.id, label: instrument.name }))} onChange={id => {
        const instrument = instruments.find(row => row.id === id);
        if (instrument) onSave({ id, quotation: instrument.quotation });
      }}/>}
    <Text variant="titleMedium">{appLabel(t, 'Create instrument')}</Text>
    <Field label={appLabel(t, 'Name')} value={name} onChange={setName}/>
    <SearchChoice label={t('assetType')} value={assetType} options={assetTypes.map(value => ({ value, label: appLabel(t, assetTypeLabels[value]) }))}
      onChange={value => { const type = value as AssetType; setAssetType(type); setExposure(exposuresByAssetType[type][0]); }}/>
    {exposuresByAssetType[assetType].length > 1 && <SearchChoice label={t('exposure')} value={exposure}
      options={exposuresByAssetType[assetType].map(value => ({ value, label: appLabel(t, exposureLabels[value]) }))}
      onChange={value => setExposure(value as keyof typeof exposureLabels)}/>}
    <Choice label={appLabel(t, 'Quotation convention')} value={quotation} options={[
      { value: 'per-unit', label: appLabel(t, 'Money per unit') }, { value: 'percentage', label: appLabel(t, 'Percentage of nominal amount') },
    ]} onChange={value => setQuotation(value === 'percentage' ? 'percentage' : 'per-unit')}/>
    <PrimaryAction onPress={() => onSave({ create: { name, assetType, exposure, quotation } })}>{t('guideNext')}</PrimaryAction>
  </Section>;
}

function GuideCashForm({ draft, onSave }: { draft: GuideDraft; onSave: (cash: NonNullable<GuideDraft['cash']>) => void }) {
  const { t } = useAppLanguage();
  const [date, setDate] = useState(draft.cash?.date ?? draft.purchase?.date ?? today());
  const [balance, setBalance] = useState(draft.cash?.balance ?? '');
  return <Section title={t('guideRecordCash')}>
    <Notice>{t('guideCashHint')}</Notice>
    <Field label={appLabel(t, 'End-of-day cash balance (EUR)')} value={balance} onChange={setBalance} decimal/>
    <Field label={appLabel(t, 'Financial date (YYYY-MM-DD)')} value={date} onChange={setDate} date="required"/>
    <PrimaryAction onPress={() => onSave({ date, balance })}>{t('preview')}</PrimaryAction>
  </Section>;
}

function GuidePurchaseForm({ draft, onSave }: { draft: GuideDraft; onSave: (purchase: NonNullable<GuideDraft['purchase']>) => void }) {
  const { t } = useAppLanguage();
  const [date, setDate] = useState(draft.purchase?.date ?? today());
  const [quantity, setQuantity] = useState(draft.purchase?.quantity ?? '');
  const [quote, setQuote] = useState(draft.purchase?.quote ?? '');
  const [fee, setFee] = useState(draft.purchase?.fee ?? '0');
  const [total, setTotal] = useState(draft.purchase?.actualTotal ?? '');
  const [optional, setOptional] = useState(fee !== '0' || Boolean(total));
  const percentage = quotationOf(draft.instrument) === 'percentage';
  return <Section title={t('guideRecordPurchase')}>
    <Notice>{t('guidePurchaseHint')}</Notice>
    <Field label={appLabel(t, 'Transaction date (YYYY-MM-DD)')} value={date} onChange={setDate} date="required"/>
    <Field label={appLabel(t, percentage ? 'Nominal amount' : 'Quantity')} value={quantity} onChange={setQuantity} decimal/>
    <Field label={appLabel(t, percentage ? 'Price (% of nominal amount)' : 'Unit price (EUR)')} value={quote} onChange={setQuote} decimal/>
    <Button onPress={() => setOptional(!optional)} accessibilityState={{ expanded: optional }} contentStyle={styles.touchTarget}>{t('optionalFeesAndSettlementDetails')}</Button>
    {optional && <>
      <Field label={t('fee')} value={fee} onChange={setFee} decimal/>
      <Field label={t('actualSettlementTotal')} value={total} onChange={setTotal} decimal/>
    </>}
    <PrimaryAction onPress={() => onSave({ date, quantity, quote, fee, actualTotal: total || null })}>{t('preview')}</PrimaryAction>
  </Section>;
}
