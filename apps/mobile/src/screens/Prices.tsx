import { appLabel, errorText, formatDate, formatExactDecimal } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import {replicaStatus} from '@financial-life/sync/local';
import { useEffect, useState } from 'react';
import { BackHandler, Keyboard, View } from 'react-native';
import {withFinancialWrite} from '@financial-life/sync/access';
import { Button, Checkbox, Text, useTheme } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import { listRecords, mutateRecord, normalizeEntryRow, saveBatch } from '@financial-life/data/portable/records';
import { fetchPrices, reviewPrices, commitPrices, eodhdProvider } from '@financial-life/data/portable/prices';
import { createPricingSettings } from '@financial-life/data/portable/pricing-settings';
import { DomainError } from "@financial-life/domain/contracts";
import type { Price } from "@financial-life/domain/contracts";
import type { FetchRow } from '@financial-life/data/portable/prices';
import { Action, Page, Section, Field, SearchChoice, Notice, Row, PrimaryAction, ErrorMessage, confirm, EmptyState, styles } from '../components';
import { today } from '../storage';
import type { SignalTheme } from '../theme';
const fetchStatus = { success: "priceFetchSuccess", reused: "priceFetchReused", blocked: "priceFetchBlocked", failed: "priceFetchFailed" } as const;
export type PriceRequest =
  | { kind: 'manual'; observation?: Price; instrumentId?: string; date?: string; fromValuation?: boolean }
  | { kind: 'fetch'; valuation?: { date: string; instrumentIds: string[] } };
export type PriceResult = number | 'deleted';

export function PriceHistory({ db, result, onOpen, onPricingSettings, onOpenInstruments }: {
  db: Database;
  result?: PriceResult;
  onOpen: (request: PriceRequest) => void;
  onPricingSettings: () => void;
  onOpenInstruments: () => void;
}) {
  const { language, t } = useAppLanguage();
  const [instrumentId, setInstrumentId] = useState('');
  const [limit, setLimit] = useState(30);
  const instruments = listRecords(db, 'instruments');
  const instrumentById = new Map(instruments.map(instrument => [instrument.id, instrument]));
  const filter = instrumentById.has(instrumentId) ? instrumentId : '';
  const rows = listRecords(db, 'prices').filter(row => !filter || row.instrumentId === filter).reverse();
  const readOnly = replicaStatus(db).blocked;
  return <>
    {!!instruments.length && <View style={styles.actions}>
      <PrimaryAction icon="plus" disabled={readOnly} onPress={() => onOpen({ kind: 'manual', instrumentId: filter || undefined })}>
        {t("mobileAddPrice")}
      </PrimaryAction>
      <Action onPress={() => onOpen({ kind: 'fetch' })}>{t("mobileFetchQuotes")}</Action>
    </View>}
    {result !== undefined && <Notice tone="success" live>{result === 'deleted' ? t("mobilePriceDeleted") : t("pricesObservationsSaved", { count: result })}</Notice>}
    {instruments.length === 0 ? <EmptyState title={t("mobileNoInstruments")} description={t("mobilePricesEmptyHelp")}>
      <PrimaryAction icon="chart-bar" onPress={onOpenInstruments}>{t("openInstruments")}</PrimaryAction>
    </EmptyState> : <>
      <Text variant="titleLarge" accessibilityRole="header">{t("priceHistory")}</Text>
      <SearchChoice label={t("instrument")} value={filter}
        options={[{ value: '', label: t("mobileAllInstruments") }, ...instruments.map(i => ({ value: i.id, label: i.name }))]}
        onChange={value => { setInstrumentId(value); setLimit(30); }} />
      {rows.length === 0 && <Notice>{t(filter ? "mobileNoPricesForInstrument" : "noSavedPrices")}</Notice>}
      {rows.slice(0, limit).map(observation => {
        const instrument = instrumentById.get(observation.instrumentId);
        const name = instrument?.name ?? observation.instrumentId;
        const date = formatDate(language, observation.date);
        const quote = formatExactDecimal(language, observation.quote);
        const amount = instrument?.quotation === 'percentage' ? quote + '%' : quote + ' ' + t("eurPerUnit");
        return <Row key={observation.instrumentId + ':' + observation.date} title={name} detail={date} detailStyle={styles.amountSmall}>
          <Text selectable style={styles.amount}>{amount}</Text>
          <Action label={t("mobileEditPrice", { name, date })} disabled={readOnly}
            onPress={() => onOpen({ kind: 'manual', observation })}>{t("viewAndEdit")}</Action>
        </Row>;
      })}
      {rows.length > limit && <Action onPress={() => setLimit(limit + 30)}>{t("showMoreRecords")}</Action>}
    </>}
    <Action onPress={onPricingSettings}>{t("pricingOpenSettings")}</Action>
  </>;
}

export function Prices({ db, request, active, onSaved, onReturn, onPricingSettings }: {
  db: Database;
  request: PriceRequest;
  active: boolean;
  onSaved: (result: PriceResult, observations?: Price[]) => void;
  onReturn: () => void;
  onPricingSettings: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  const pricing = createPricingSettings(db);
  const manual = request.kind === 'manual' ? request : undefined;
  const valuation = request.kind === 'fetch' ? request.valuation : undefined;
  const initialInstrument = manual?.observation?.instrumentId ?? manual?.instrumentId ?? '';
  const initialQuote = manual?.observation?.quote ?? '';
  const [initialDate] = useState(() => manual?.observation?.date ?? manual?.date ?? valuation?.date ?? today());
  const [date,setDate]=useState(initialDate);
  const [selected,setSelected]=useState<string[]>([]),[rows,setRows]=useState<FetchRow[]>([]),[review,setReview]=useState<ReturnType<typeof reviewPrices>|null>(null);
  const [toSave, setToSave] = useState<string[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saveId,setSaveId]=useState(Crypto.randomUUID);
  const [manualInstrument,setManualInstrument]=useState(initialInstrument),[quote,setQuote]=useState(initialQuote);
  const instruments=listRecords(db,'instruments').filter(item => !valuation || valuation.instrumentIds.includes(item.id)),readOnly=replicaStatus(db).blocked;
  async function run(action:()=>Promise<void>|void,financial=true){if(busy)return;setBusy(true);setError('');try{if(financial)await withFinancialWrite(db,action);else await action();}catch(e){setError(e instanceof DomainError ? e.errors.map(issue => errorText(appLanguage, appText, issue)).join(" ") : appLabel(appText, ErrorMessage(e)));}finally{setBusy(false);}}
  function runForGeneration(generation: string, action: () => void) {
    return run(() => {
      if (datasetGeneration(db) !== generation)
        throw new Error('Prices changed during synchronization. Review the current quote and try again.');
      action();
    });
  }
  function invalidate(){setReview(null);setRows([]);setToSave([]);}
  const existing = manual && listRecords(db,'prices').find(p => p.instrumentId === manualInstrument && p.date === date);
  const dirty = manual ? quote !== initialQuote || date !== initialDate || manualInstrument !== initialInstrument : !!review?.rows.length;
  function leave() {
    if (busy) return;
    if (dirty) confirm(appText, appText("discardChanges"), appText(manual ? "discardUnsavedPrice" : "mobileDiscardQuoteReview"), onReturn);
    else onReturn();
  }
  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  }, [active, busy, dirty, manual, onReturn, appText]);
  const back = <Button icon="arrow-left" disabled={busy} onPress={leave} contentStyle={styles.touchTarget}>
    {appText(valuation ? "updateBackToList" : manual?.fromValuation ? "backToValuation" : "mobileBackToPrices")}
  </Button>;
  const pricingSettings = !valuation && !manual?.fromValuation && <Action disabled={busy} onPress={() => {
    Keyboard.dismiss();
    onPricingSettings();
  }}>{appText("pricingOpenSettings")}</Action>;
  const dateField = <Field label={appText("priceDateYyyyMmDd")} value={date} date="required" disabled={busy}
    onChange={value => { if (!busy) { setDate(value); invalidate(); } }} />;
  if (manual) return <Page>
    {back}
    <Section title={appText("manualPriceObservation")}>
      {manual.observation ? <>
        <Text variant="titleMedium">{instruments.find(instrument => instrument.id === initialInstrument)?.name ?? initialInstrument}</Text>
        <Text selectable style={styles.amountSmall}>{formatDate(appLanguage, initialDate)}</Text>
      </> : <>
        <SearchChoice label={appText("instrument")} value={manualInstrument} onChange={setManualInstrument} options={instruments.map(i=>({label:i.name,value:i.id}))}/>
        {dateField}
      </>}
      <Field label={appText("quoteInstrumentQuotationConvention")} value={quote} onChange={setQuote} decimal/>
      <Notice>{appText("replacingASavedPriceRequiresConfirmation")}</Notice>
      <PrimaryAction disabled={busy||readOnly||!manualInstrument} onPress={()=>{
        const generation=datasetGeneration(db);
        const save=()=>runForGeneration(generation,()=>{
          if(existing)mutateRecord(db,'prices',[manualInstrument,date],{quote});
          else saveBatch(db,{kind:'prices',rows:[{instrumentId:manualInstrument,date,quote}]});
          Keyboard.dismiss();
          onSaved(1);
        });
        if (existing) {
          try {
            const next = normalizeEntryRow(db, 'prices', { instrumentId: manualInstrument, date, quote }) as Price;
            confirm(appText, appText("replaceSavedPrice"), appText("replaceSavedPriceValues", {
              old: formatExactDecimal(appLanguage, existing.quote), next: formatExactDecimal(appLanguage, next.quote), date: formatDate(appLanguage, date),
            }), save);
          } catch (error) { setError(ErrorMessage(error)); }
        } else save();
      }}>{appText("saveManualPrice")}</PrimaryAction>
      {manual.observation && existing && <Button textColor={colors.error} disabled={busy||readOnly} onPress={()=>{
        const generation=datasetGeneration(db);
        confirm(appText, appText("deletePriceObservation"), appText("deleteSavedQuote", { date: formatDate(appLanguage, existing.date) }), () => runForGeneration(generation,()=>{
          mutateRecord(db,'prices',[existing.instrumentId,existing.date]);
          Keyboard.dismiss();
          onSaved('deleted');
        }),true);
      }} contentStyle={styles.touchTarget}>{appText("deletePrice")}</Button>}
    </Section>
    {pricingSettings}
    {!!error && <Notice error>{error}</Notice>}
  </Page>;
  return <Page>
    {back}
    <Notice>{appText("fetchQuotesDirectlyFromEodhdAFetchUpdates")}</Notice>
    {!pricing.status().configured && <Notice>{appText("pricingKeyMissing")}</Notice>}
    {pricingSettings}
    {!review?.rows.length && <>{dateField}<Section title={appText("instrumentsToFetch")}>
      {instruments.length===0&&<Notice>{appText("addInstrumentsInRecordsIncludingPricingListingsAnd")}</Notice>}
      {instruments.map(i=><Checkbox.Item key={i.id} color={colors.selection} label={appText("nameValue2", { name: i.name, value2: i.eodhdTicker&&i.eodhdExchange?i.eodhdTicker+'.'+i.eodhdExchange:appText("priceNoListing") })} status={selected.includes(i.id)?'checked':'unchecked'} disabled={busy} onPress={()=>{setSelected(ids=>ids.includes(i.id)?ids.filter(id=>id!==i.id):[...ids,i.id]);invalidate();}}/>)}
      <PrimaryAction disabled={busy||readOnly||!selected.length} loading={busy} onPress={()=>run(async()=>{
        invalidate();
        const key = pricing.selectedKey() ?? '';
        const fetched=await fetchPrices(db,selected,date,pricing.gap(),(ticker,exchange,day)=>eodhdProvider(key,ticker,exchange,day));setRows(fetched);
        const successful=fetched.filter(r=>r.status==='success'||r.status==='reused').map(r=>r.instrumentId);
        if(successful.length){setReview(reviewPrices(db,date,successful));setSaveId(Crypto.randomUUID());}
      })}>{appText("fetchAndReviewQuotes")}</PrimaryAction>
      <Button mode="outlined" disabled={busy||!selected.length} onPress={()=>run(()=>{setReview(reviewPrices(db,date,selected));setSaveId(Crypto.randomUUID());},false)} contentStyle={{minHeight:48}}>{appText("reviewCachedQuotesOffline")}</Button>
    </Section></>}
    {rows.map(row=><Notice key={row.instrumentId} error={row.status==='failed'}>{appText("priceFetchedNotice", {
      instrument: instruments.find(i => i.id === row.instrumentId)?.name ?? row.instrumentId,
      status: appText(fetchStatus[row.status]),
      detail: row.message ? errorText(appLanguage, appText, { ...row, message: row.message }) :
        row.quote ? appText("priceFetchQuote", { quote: formatExactDecimal(appLanguage, row.quote) }) : "",
    })}</Notice>)}
    {review&&<Section title={appText("quoteReview")}>
      {!review.rows.length&&<Notice>{appText("noMatchingCachedQuotesFetchQuotesForThis")}</Notice>}
      {review.rows.map(row=><Row key={row.instrumentId} title={row.name} detail={`${row.ticker}.${row.exchange} · ${formatDate(appLanguage, row.date)}`}
        detailStyle={styles.amountSmall}>
        <Text>{appText("quotation_740d4c0")} {row.quotation==='percentage'?appText("percentageOfNominalAmount"):appText("eurPerUnit")}</Text>
        <Text selectable>{appText("existing")} {row.existing == null ? appText("none") : <Text style={styles.amount}>{formatExactDecimal(appLanguage, row.existing)}</Text>} {appText("fetched")} <Text style={styles.amount}>{formatExactDecimal(appLanguage, row.quote)}</Text></Text>
        <Text>{appText("actionAction", { action: appLabel(appText, row.action) })}</Text>
        {valuation && row.action !== 'skip' && <Checkbox.Item color={colors.selection}
          label={appText(row.action === 'replace' ? 'replaceExistingPrice' : 'savePrice')}
          status={toSave.includes(row.instrumentId) ? 'checked' : 'unchecked'} disabled={busy}
          onPress={() => setToSave(previous => previous.includes(row.instrumentId)
            ? previous.filter(id => id !== row.instrumentId) : [...previous, row.instrumentId])} />}
      </Row>)}
      <PrimaryAction disabled={busy||readOnly||!review.rows.length||(!!valuation&&!toSave.length)} onPress={()=>run(()=>{
        const reviewedDate = review.rows[0]?.date;
        if (!reviewedDate) return;
        const shown = valuation ? review.rows.filter(row => toSave.includes(row.instrumentId)) : review.rows;
        const ids = shown.map(row => row.instrumentId);
        const snapshot = valuation ? reviewPrices(db, reviewedDate, ids) : review;
        if (valuation && JSON.stringify(snapshot.rows) !== JSON.stringify(shown)) {
          setReview(reviewPrices(db, reviewedDate, review.rows.map(row => row.instrumentId)));
          setToSave([]);
          throw new Error(appText("pricingReviewChanged"));
        }
        const result = commitPrices(db, reviewedDate, ids, snapshot.token, saveId);
        onSaved(result.saved, valuation ? shown.map(({ instrumentId, date, quote }) => ({ instrumentId, date, quote })) : undefined);
      })}>{appText("saveReviewedPrices")}</PrimaryAction>
      <Button mode="outlined" disabled={busy} onPress={() => {
        if (review.rows.length) confirm(appText, appText("discardChanges"), appText("mobileDiscardQuoteReview"), () => { setReview(null); setToSave([]); });
        else setReview(null);
      }} contentStyle={styles.touchTarget}>{appText("cancelQuoteReview")}</Button>
    </Section>}
    {!!error && <Notice error>{error}</Notice>}
  </Page>;
}
