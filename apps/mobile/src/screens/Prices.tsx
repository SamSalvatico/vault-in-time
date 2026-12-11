import { appLabel, errorText, formatDate, formatExactDecimal } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import {replicaStatus} from '@financial-life/sync/local';
import { useEffect, useState } from 'react';
import { BackHandler, Keyboard } from 'react-native';
import {withFinancialWrite} from '@financial-life/sync/access';
import { Button, Checkbox, Text, useTheme } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import type { BackupConfiguration } from '@financial-life/data/backups';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import { listRecords, mutateRecord, normalizeEntryRow, saveBatch } from '@financial-life/data/portable/records';
import { fetchPrices, reviewPrices, commitPrices, eodhdProvider } from '@financial-life/data/portable/prices';
import { createPricingSettings, parsePriceDateGap } from '@financial-life/data/portable/pricing-settings';
import { DomainError } from "@financial-life/domain/contracts";
import type { Price } from "@financial-life/domain/contracts";
import type { FetchRow } from '@financial-life/data/portable/prices';
import { Page, Section, Field, Choice, Notice, Row, PrimaryAction, ErrorMessage, confirm, EmptyState } from '../components';
import { today, saveConfiguration } from '../storage';
import type { SignalTheme } from '../theme';
const fetchStatus = { success: "priceFetchSuccess", reused: "priceFetchReused", blocked: "priceFetchBlocked", failed: "priceFetchFailed" } as const;
export function Prices({ db, config, onChanged, initialInstrument, initialDate, onReturn, onPricingSettings, onOpenRecords }: {
  db: Database;
  config: BackupConfiguration;
  onChanged: () => void;
  initialInstrument?: string;
  initialDate?: string;
  onReturn?: () => void;
  onPricingSettings?: () => void;
  onOpenRecords?: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  const pricing = createPricingSettings(db);
  const [date,setDate]=useState(initialDate??today());
  const [stale,setStale]=useState(String(config.staleDays));
  const [selected,setSelected]=useState<string[]>(initialInstrument?[initialInstrument]:[]),[rows,setRows]=useState<FetchRow[]>([]),[review,setReview]=useState<ReturnType<typeof reviewPrices>|null>(null);
  const [savedCount, setSavedCount] = useState<number>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[saveId,setSaveId]=useState(Crypto.randomUUID);
  const [manualInstrument,setManualInstrument]=useState(initialInstrument??''),[quote,setQuote]=useState('');
  const instruments=listRecords(db,'instruments'),readOnly=replicaStatus(db).blocked;
  async function run(action:()=>Promise<void>|void,financial=true){if(busy)return;setBusy(true);setError('');setMessage('');setSavedCount(undefined);try{if(financial)await withFinancialWrite(db,action);else await action();}catch(e){setError(e instanceof DomainError ? e.errors.map(issue => errorText(appLanguage, appText, issue)).join(" ") : appLabel(appText, ErrorMessage(e)));}finally{setBusy(false);}}
  function runForGeneration(generation: string, action: () => void) {
    return run(() => {
      if (datasetGeneration(db) !== generation)
        throw new Error('Prices changed during synchronization. Review the current quote and try again.');
      action();
    });
  }
  function invalidate(){setReview(null);setRows([]);}
  const prices=listRecords(db,'prices').filter(p=>p.instrumentId===manualInstrument).slice().reverse();
  const dirty = quote !== '' || date !== initialDate || manualInstrument !== initialInstrument;
  function returnToValuation() {
    if (!onReturn || busy) return;
    if (dirty) confirm(appText, appText("discardChanges"), appText("discardUnsavedPrice"), onReturn);
    else onReturn();
  }
  useEffect(() => {
    if (!onReturn) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      returnToValuation();
      return true;
    });
    return () => subscription.remove();
  }, [busy, dirty, onReturn]);
  const dateField = <Field label={appText("priceDateYyyyMmDd")} value={date} date="required" onChange={value=>{setDate(value);invalidate();}}/>;
  const manualObservation = <Section title={appText("manualPriceObservation")}>
      <Choice label={appText("instrument")} value={manualInstrument} onChange={setManualInstrument} options={instruments.map(i=>({label:i.name,value:i.id}))}/>
      <Field label={appText("quoteInstrumentQuotationConvention")} value={quote} onChange={setQuote} decimal/>
      <Notice>{appText("replacingASavedPriceRequiresConfirmation")}</Notice>
      <PrimaryAction disabled={busy||readOnly||!manualInstrument} onPress={()=>{
        const existing=prices.find(p=>p.date===date);
        const generation=datasetGeneration(db);
        const save=()=>runForGeneration(generation,()=>{if(existing)mutateRecord(db,'prices',[manualInstrument,date],{quote});else saveBatch(db,{kind:'prices',rows:[{instrumentId:manualInstrument,date,quote}]});invalidate();setMessage('Price observation saved.');onChanged();
          if (onReturn) {
            Keyboard.dismiss();
            onReturn();
          }});
        if (existing) {
          try {
            const next = normalizeEntryRow(db, 'prices', { instrumentId: manualInstrument, date, quote }) as Price;
            confirm(appText, appText("replaceSavedPrice"), appText("replaceSavedPriceValues", {
              old: formatExactDecimal(appLanguage, existing.quote), next: formatExactDecimal(appLanguage, next.quote), date: formatDate(appLanguage, date),
            }), save);
          } catch (error) { setError(ErrorMessage(error)); }
        } else save();
      }}>{appText("saveManualPrice")}</PrimaryAction>
      {!onReturn && prices.slice(0,20).map(p=><Row key={p.date} title={formatDate(appLanguage, p.date)} detail={appText("savedQuoteValue", { quote: formatExactDecimal(appLanguage, p.quote) })}><Button textColor={colors.error} disabled={busy||readOnly} onPress={()=>{
        const generation=datasetGeneration(db);
        confirm(appText, appText("deletePriceObservation"), appText("deleteSavedQuote", { date: formatDate(appLanguage, p.date) }), () => runForGeneration(generation,()=>{mutateRecord(db,'prices',[p.instrumentId,p.date]);invalidate();onChanged();}),true);
      }} contentStyle={{minHeight:48}}>{appText("deletePrice")}</Button></Row>)}
    </Section>;
  if (onReturn) return <Page>
    <Button icon="arrow-left" disabled={busy} onPress={returnToValuation} contentStyle={{minHeight:48}}>{appText("backToValuation")}</Button>
    {dateField}
    {manualObservation}
    {!!error && <Notice error>{error}</Notice>}
  </Page>;
  const pricingSettings = !pricing.status().configured && onPricingSettings &&
    <Button mode="outlined" onPress={onPricingSettings} contentStyle={{ minHeight: 48 }}>{appText("pricingOpenSettings")}</Button>;
  const localConfiguration = <Section title={appText("localConfiguration")}>
    <Field label={appText("reviewStalePriceThresholdDays")} value={stale} onChange={setStale} decimal/>
    <Notice>{appText("theseSettingsStayOnThisPhoneDuringImport")}</Notice>
    <Button mode="outlined" disabled={busy} onPress={()=>run(()=>{saveConfiguration(db,{priceDateGapDays:pricing.gap(),staleDays:parsePriceDateGap(stale)});setMessage(appText("pricingSaved"));onChanged();},false)} contentStyle={{minHeight:48}}>{appText("saveLocalConfiguration")}</Button>
  </Section>;
  const feedback = <>
    {(message || savedCount !== undefined) && <Notice tone="success" live>{savedCount === undefined ? appLabel(appText, message) : appText("pricesObservationsSaved", { count: savedCount })}</Notice>}
    {!!error && <Notice error>{error}</Notice>}
  </>;
  if (!instruments.length && onOpenRecords) return <Page>
    <EmptyState title={appText("mobilePricesEmptyTitle")} description={appText("mobilePricesEmptyHelp")}>
      <PrimaryAction onPress={onOpenRecords} icon="format-list-bulleted">{appText("openRecords")}</PrimaryAction>
    </EmptyState>
    {pricingSettings}
    {localConfiguration}
    {feedback}
  </Page>;
  return <Page>
    <Notice>{appText("fetchQuotesDirectlyFromEodhdAFetchUpdates")}</Notice>
    {pricingSettings && <>
      <Notice>{appText("pricingKeyMissing")}</Notice>
      {pricingSettings}
    </>}
    {dateField}
    <Section title={appText("instrumentsToFetch")}>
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
      {rows.map(row=><Notice key={row.instrumentId} error={row.status==='failed'}>{appText("priceFetchedNotice", {
        instrument: instruments.find(i => i.id === row.instrumentId)?.name ?? row.instrumentId,
        status: appText(fetchStatus[row.status]),
        detail: row.message ? errorText(appLanguage, appText, { ...row, message: row.message }) :
          row.quote ? appText("priceFetchQuote", { quote: formatExactDecimal(appLanguage, row.quote) }) : "",
      })}</Notice>)}
    </Section>
    {review&&<Section title={appText("quoteReview")}>
      {!review.rows.length&&<Notice>{appText("noMatchingCachedQuotesFetchQuotesForThis")}</Notice>}
      {review.rows.map(row=><Row key={row.instrumentId} title={row.name} detail={`${row.ticker}.${row.exchange} · ${formatDate(appLanguage, row.date)}`}>
        <Text>{appText("quotation_740d4c0")} {row.quotation==='percentage'?appText("percentageOfNominalAmount"):appText("eurPerUnit")}</Text>
        <Text selectable>{appText("existing")} {row.existing == null ? appText("none") : formatExactDecimal(appLanguage, row.existing)} {appText("fetched")} {formatExactDecimal(appLanguage, row.quote)}</Text><Text>{appText("actionAction", { action: appLabel(appText, row.action) })}</Text>
      </Row>)}
      <PrimaryAction disabled={busy||readOnly||!review.rows.length} onPress={()=>run(()=>{
        const result=commitPrices(db,date,review.rows.map(r=>r.instrumentId),review.token,saveId);
        setSavedCount(result.saved);setReview(null);onChanged();
      })}>{appText("saveReviewedPrices")}</PrimaryAction>
      <Button mode="outlined" disabled={busy} onPress={()=>setReview(null)} contentStyle={{minHeight:48}}>{appText("cancelQuoteReview")}</Button>
    </Section>}
    {manualObservation}
    {localConfiguration}
    {feedback}
  </Page>;
}
