import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, View } from 'react-native';
import { Appbar, Button, Text, useTheme } from 'react-native-paper';
import { errorText, formatDate, formatExactDecimal } from '@financial-life/i18n';
import type { Database } from '@financial-life/data/database';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import { createPricingSettings } from '@financial-life/data/portable/pricing-settings';
import { listRecords, mutateRecord, saveBatch } from '@financial-life/data/portable/records';
import { portfolioOverviewAt } from '@financial-life/data/portable/reports';
import { DomainError, type CashSnapshot, type EntryRow, type Price } from '@financial-life/domain/contracts';
import { parseDate, parseDecimal } from '@financial-life/domain/input';
import { observationAmount, observationDraft, valuationUpdateGroups, type ValuationInput } from '@financial-life/domain/valuation-updates';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { useAppLanguage } from '../AppLanguage';
import { Action, confirm, ErrorMessage, Field, Notice, Page, PrimaryAction, Row, Section, styles } from '../components';

import { Pensions } from './Pensions';

type Observation = CashSnapshot | Price;

export function UpdateValues({ db, date, revision, saved, active, readOnly, onExit, onSaved, onQuotes, onTransaction }: {
  db: Database;
  date: string;
  revision: number;
  saved: ReadonlyMap<string, EntryRow>;
  active: boolean;
  readOnly: boolean;
  onExit: () => void;
  onSaved: (records: Observation[]) => void;
  onQuotes: (instrumentIds: string[]) => void;
  onTransaction: () => void;
}) {
  const { t, language } = useAppLanguage();
  const theme = useTheme();
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<ValuationInput>();
  const groups = useMemo(() => valuationUpdateGroups(portfolioOverviewAt(db, date).report, skipped, saved), [db, date, revision, skipped, saved]);
  const showList = active && !editing;
  useEffect(() => {
    if (!showList) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onExit(); return true; });
    return () => subscription.remove();
  }, [showList, onExit]);
  const priceIds = [...groups.missing, ...groups.prices].filter(item => item.kind === 'prices').map(item => item.id);
  const fetch = priceIds.length > 0 && createPricingSettings(db).status().configured;
  const sections = [
    { key: 'updateMissing', items: groups.missing },
    { key: 'updateCashBalances', items: groups.cash },
    { key: 'prices', items: groups.prices, fetch },
    { key: 'updateSavedThisVisit', items: groups.saved },
    { key: 'updateSkippedThisVisit', items: groups.skipped },
  ] as const;

  function skip(item: ValuationInput, value: boolean) {
    setSkipped(previous => {
      const next = new Set(previous);
      if (value) next.add(item.key);
      else next.delete(item.key);
      return next;
    });
  }

  return <>
    <View style={[styles.grow, !showList && { opacity: 0 }]} pointerEvents={showList ? 'auto' : 'none'}
      importantForAccessibility={showList ? 'auto' : 'no-hide-descendants'}>
      <Appbar.Header mode="small" elevated={false} style={{ backgroundColor: theme.colors.background }}>
        <Appbar.BackAction onPress={onExit} accessibilityLabel={t('backToOverview')} />
        <Appbar.Content title={t('updateValues')} />
      </Appbar.Header>
      <Page>
        <Text accessibilityRole="header" variant="titleLarge">{t('updateValuesFor', { date: formatDate(language, date) })}</Text>
        <Notice live>{t('updateMissingCount', { count: groups.missingCount })}</Notice>
        <Pensions db={db} updateDate={date} readOnly={readOnly} onChanged={()=>onSaved([])}
          emptyUpdates={!sections.some(section => section.items.length)}/>
        {sections.map(section => (section.items.length > 0 || ('fetch' in section && section.fetch)) &&
          <Section key={section.key} title={t(section.key)}>
            {'fetch' in section && section.fetch && <Action onPress={() => onQuotes(priceIds)}>{t('fetchQuotes')}</Action>}
            {section.items.map(item => {
              const recorded = saved.get(item.key);
              const actionable = section.key !== 'updateSavedThisVisit' && section.key !== 'updateSkippedThisVisit';
              const label = t(item.kind === 'cash' ? 'updateAddBalance' : 'mobileAddPrice');
              return <Row key={item.key} title={item.name}>
                <ValueReference item={item} />
                {actionable && recorded && <Notice>{t('updateSavedNotUsed', { date: formatDate(language, recorded.date) })}</Notice>}
                {actionable && <View style={styles.row}>
                  <Action disabled={readOnly} label={`${label} · ${item.name}`} onPress={() => setEditing(item)}>{label}</Action>
                  <Button onPress={() => skip(item, true)} accessibilityLabel={`${t('updateSkip')} · ${item.name}`} contentStyle={styles.touchTarget}>{t('updateSkip')}</Button>
                </View>}
                {section.key === 'updateSkippedThisVisit' && <Action onPress={() => skip(item, false)}>{t('updateReopen')}</Action>}
              </Row>;
            })}
          </Section>)}
        <Action disabled={readOnly} onPress={onTransaction}>{t('addTransaction')}</Action>
      </Page>
    </View>
    {editing && <View style={{ position: 'absolute', inset: 0, backgroundColor: theme.colors.background }}>
      <ValueEditor db={db} item={editing} valuationDate={date} active={active} readOnly={readOnly}
        onClose={() => setEditing(undefined)} onSave={records => { setEditing(undefined); onSaved(records); }} />
    </View>}
  </>;
}

function useValueLabels() {
  const { t, language } = useAppLanguage();
  return {
    unit: (item: ValuationInput) => t(item.quotation === 'percentage' ? 'percentageOfNominal' : 'eurPerUnit'),
    dated: (item: ValuationInput, date: string, amount: string) => t('updateDatedValue', {
      date: formatDate(language, date),
      amount: formatExactDecimal(language, amount, 2) + (item.kind === 'cash' ? ' EUR' : item.quotation === 'percentage' ? '%' : ` ${t('eurPerUnit')}`),
    }),
  };
}

function ValueReference({ item }: { item: ValuationInput }) {
  const { t, language } = useAppLanguage();
  const { dated } = useValueLabels();
  const observation = item.date && item.amount !== null ? dated(item, item.date, item.amount) : null;
  return <>
    {item.accounts.length > 0 && <Text variant="bodyMedium">{t('updateHeldAt', { accounts: item.accounts.join(', ') })}</Text>}
    <Text selectable variant="bodyMedium">{observation === null ? t(item.kind === 'cash' ? 'missingCashSnapshot' : 'missingPrice')
      : item.calculatedValue === undefined ? observation
        : t('updateCalculatedCash', { value: formatExactDecimal(language, item.calculatedValue, 2) + ' EUR', observation })}</Text>
  </>;
}

function ValueEditor({ db, item, valuationDate, active, readOnly, onClose, onSave }: {
  db: Database;
  item: ValuationInput;
  valuationDate: string;
  active: boolean;
  readOnly: boolean;
  onClose: () => void;
  onSave: (records: Observation[]) => void;
}) {
  const { t, language } = useAppLanguage();
  const { colors } = useTheme();
  const { unit, dated } = useValueLabels();
  const [date, setDate] = useState(valuationDate);
  const [amount, setAmount] = useState('');
  const [correction, setCorrection] = useState<{ record: Observation; amount: string; stale?: boolean }>();
  const [error, setError] = useState('');
  const [generation] = useState(() => datasetGeneration(db));
  const submitting = useRef(false);
  const cash = item.kind === 'cash';
  let day: string | undefined;
  try { day = parseDate(date, true); } catch { /* Keep partial dates editable. */ }
  const existing = cash
    ? listRecords(db, 'cash').find(row => row.accountId === item.id && row.date === day)
    : listRecords(db, 'prices').find(row => row.instrumentId === item.id && row.date === day);
  const dirty = correction ? correction.amount !== observationAmount(correction.record) : amount !== '' || date !== valuationDate;
  function close() {
    if (submitting.current) return;
    if (dirty) confirm(t, t('discardChanges'), t('discardUnsaved'), onClose);
    else onClose();
  }
  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => subscription.remove();
  }, [active, dirty, onClose]);

  function save() {
    if (submitting.current || correction?.stale) return;
    submitting.current = true;
    setError('');
    try {
      assertFinancialWrite(db);
      if (generation !== datasetGeneration(db)) throw new Error(t('updateObservationChanged'));
      const edit = correction?.record;
      const row = observationDraft(item, edit?.date ?? parseDate(date, true), parseDecimal(correction?.amount ?? amount));
      const saved = edit
        ? mutateRecord(db, item.kind, [item.id, edit.date], row, observationAmount(edit)) as Observation
        : saveBatch(db, { kind: item.kind, rows: [row] }).records[0] as Observation;
      Keyboard.dismiss();
      onSave([saved]);
    } catch (failure) {
      if (failure instanceof DomainError) {
        if (correction && failure.code === 'observation_changed') setCorrection({ ...correction, stale: true });
        setError(failure.errors.map(issue => errorText(language, t, issue)).join(' '));
      } else setError(ErrorMessage(failure));
    } finally { submitting.current = false; }
  }

  const fieldLabel = t(cash ? 'updateBalanceAmount' : 'updateQuoteAmount', { unit: unit(item) });
  return <KeyboardAvoidingView style={styles.grow} behavior="height">
    <Appbar.Header mode="small" elevated={false} style={{ backgroundColor: colors.background }}>
      <Appbar.BackAction onPress={close} accessibilityLabel={t('updateBackToList')} />
      <Appbar.Content title={t(correction ? 'updateEditExisting' : cash ? 'updateAddBalance' : 'mobileAddPrice')} />
    </Appbar.Header>
    <Page>
      <Text variant="titleLarge" accessibilityRole="header">{item.name}</Text>
      {correction ? <>
        <Notice>{t('updatePrevious', { observation: dated(item, correction.record.date, observationAmount(correction.record)) })}</Notice>
        <Field label={fieldLabel} value={correction.amount} decimal onChange={value => setCorrection({ ...correction, amount: value })} />
        {correction.stale && <Action disabled={readOnly} onPress={() => {
          if (existing) setCorrection({ ...correction, record: existing, stale: false });
          else {
            setAmount(correction.amount);
            setCorrection(undefined);
          }
          setError('');
        }}>{t('updateReviewCurrent')}</Action>}
        <Action onPress={() => {
          const revert = () => { setCorrection(undefined); setError(''); };
          if (dirty) confirm(t, t('discardChanges'), t('discardUnsaved'), revert);
          else revert();
        }}>{t('cancel')}</Action>
      </> : <>
        <ValueReference item={item} />
        <Notice>{t('updateUseActualDate')}</Notice>
        <Field label={t('updateObservationDate')} value={date} date="required" onChange={value => { setDate(value); setError(''); }} />
        <Field label={fieldLabel} value={amount} decimal onChange={value => { setAmount(value); setError(''); }} />
        {existing && <>
          <Notice>{t('updateExistingValue', { observation: dated(item, existing.date, observationAmount(existing)) })}</Notice>
          <Action disabled={readOnly} onPress={() => { setError(''); setCorrection({ record: existing, amount: observationAmount(existing) }); }}>{t('updateEditExisting')}</Action>
        </>}
      </>}
      {error && <Notice error>{error}</Notice>}
    </Page>
    <View style={{ padding: 16, backgroundColor: colors.background }}>
      <PrimaryAction onPress={save} disabled={readOnly || (correction ? !!correction.stale || !correction.amount.trim() : !!existing || !amount.trim())}>
        {t(correction ? 'saveChanges' : 'save')}
      </PrimaryAction>
    </View>
  </KeyboardAvoidingView>;
}
