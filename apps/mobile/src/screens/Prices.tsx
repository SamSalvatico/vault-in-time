import {replicaStatus} from '@financial-life/sync/local';
import { useEffect, useState } from 'react';
import { BackHandler, Keyboard } from 'react-native';
import {withFinancialWrite} from '@financial-life/sync/access';
import { Button, Checkbox, Text } from 'react-native-paper';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import type { BackupConfiguration } from '@financial-life/data/backups';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import { listRecords, mutateRecord, saveBatch } from '@financial-life/data/portable/records';
import { fetchPrices, reviewPrices, commitPrices, eodhdProvider } from '@financial-life/data/portable/prices';
import type { FetchRow } from '@financial-life/data/portable/prices';
import { Page, Section, Field, Choice, Notice, Row, ErrorMessage, confirm } from '../components';
import { today, saveConfiguration } from '../storage';
const credentialKey='financial-life-eodhd-key';
export function Prices({ db, config, onChanged, initialInstrument, initialDate, onReturn }: {
  db: Database;
  config: BackupConfiguration;
  onChanged: () => void;
  initialInstrument?: string;
  initialDate?: string;
  onReturn?: () => void;
}) {
  const [key,setKey]=useState(''),[keyStatus,setKeyStatus]=useState('Credentials are stored only on this phone.'),[date,setDate]=useState(initialDate??today());
  const [gap,setGap]=useState(String(config.priceDateGapDays)),[stale,setStale]=useState(String(config.staleDays));
  const [selected,setSelected]=useState<string[]>(initialInstrument?[initialInstrument]:[]),[rows,setRows]=useState<FetchRow[]>([]),[review,setReview]=useState<ReturnType<typeof reviewPrices>|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[saveId,setSaveId]=useState(Crypto.randomUUID);
  const [manualInstrument,setManualInstrument]=useState(initialInstrument??''),[quote,setQuote]=useState('');
  const instruments=listRecords(db,'instruments'),readOnly=replicaStatus(db).blocked;
  async function run(action:()=>Promise<void>|void,financial=true){if(busy)return;setBusy(true);setError('');setMessage('');try{if(financial)await withFinancialWrite(db,action);else await action();}catch(e){setError(ErrorMessage(e));}finally{setBusy(false);}}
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
    if (dirty) confirm('Discard changes?', 'Your unsaved price will be lost.', onReturn);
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
  const dateField = <Field label="Price date (YYYY-MM-DD)" value={date} date="required" onChange={value=>{setDate(value);invalidate();}}/>;
  const manualObservation = <Section title="Manual price observation">
      <Choice label="Instrument" value={manualInstrument} onChange={setManualInstrument} options={instruments.map(i=>({label:i.name,value:i.id}))}/>
      <Field label="Quote (instrument quotation convention)" value={quote} onChange={setQuote} decimal/>
      <Notice>Replacing a saved price requires confirmation.</Notice>
      <Button mode="outlined" disabled={busy||readOnly||!manualInstrument} onPress={()=>{
        const existing=prices.find(p=>p.date===date);
        const generation=datasetGeneration(db);
        const save=()=>runForGeneration(generation,()=>{if(existing)mutateRecord(db,'prices',[manualInstrument,date],{quote});else saveBatch(db,{kind:'prices',rows:[{instrumentId:manualInstrument,date,quote}]});invalidate();setMessage('Price observation saved.');onChanged();
          if (onReturn) {
            Keyboard.dismiss();
            onReturn();
          }});
        if(existing)confirm('Replace saved price?',`Existing ${existing.quote}; new ${quote} for ${date}.`,save);else save();
      }} contentStyle={{minHeight:48}}>Save manual price</Button>
      {!onReturn && prices.slice(0,20).map(p=><Row key={p.date} title={p.date} detail={`Saved quote: ${p.quote}`}><Button disabled={busy||readOnly} onPress={()=>{
        const generation=datasetGeneration(db);
        confirm('Delete price observation?',`Delete the saved quote for ${p.date}?`,()=>runForGeneration(generation,()=>{mutateRecord(db,'prices',[p.instrumentId,p.date]);invalidate();onChanged();}),true);
      }} contentStyle={{minHeight:48}}>Delete price</Button></Row>)}
    </Section>;
  if (onReturn) return <Page>
    <Button icon="arrow-left" disabled={busy} onPress={returnToValuation} contentStyle={{minHeight:48}}>Back to valuation</Button>
    {dateField}
    {manualObservation}
    {!!error && <Notice error>{error}</Notice>}
  </Page>;
  return <Page>
    <Text variant="headlineSmall" accessibilityRole="header">Saved prices</Text>
    <Notice>Fetch quotes directly from EODHD. A fetch updates quote history but does not save a price observation. Review each quote before saving.</Notice>
    {dateField}
    <Section title="Instruments to fetch">
      {instruments.length===0&&<Notice>Add instruments in Records, including pricing listings and quotation confirmation.</Notice>}
      {instruments.map(i=><Checkbox.Item key={i.id} label={`${i.name} · ${i.eodhdTicker&&i.eodhdExchange?i.eodhdTicker+'.'+i.eodhdExchange:'No pricing listing'}`} status={selected.includes(i.id)?'checked':'unchecked'} disabled={busy} onPress={()=>{setSelected(ids=>ids.includes(i.id)?ids.filter(id=>id!==i.id):[...ids,i.id]);invalidate();}}/>)}
      <Button mode="contained" disabled={busy||readOnly||!selected.length} loading={busy} onPress={()=>run(async()=>{
        invalidate();
        const fetched=await fetchPrices(db,selected,date,config.priceDateGapDays,async(ticker,exchange,day)=>eodhdProvider(await SecureStore.getItemAsync(credentialKey)??'',ticker,exchange,day));setRows(fetched);
        const successful=fetched.filter(r=>r.status==='success'||r.status==='reused').map(r=>r.instrumentId);
        if(successful.length){setReview(reviewPrices(db,date,successful));setSaveId(Crypto.randomUUID());}
      })} contentStyle={{minHeight:48}}>Fetch and review quotes</Button>
      <Button mode="outlined" disabled={busy||!selected.length} onPress={()=>run(()=>{setReview(reviewPrices(db,date,selected));setSaveId(Crypto.randomUUID());},false)} contentStyle={{minHeight:48}}>Review cached quotes offline</Button>
      {rows.map(row=><Notice key={row.instrumentId} error={row.status==='failed'}>{instruments.find(i=>i.id===row.instrumentId)?.name??row.instrumentId}: {row.status}. {row.message??(row.quote?'Quote '+row.quote:'')}</Notice>)}
    </Section>
    {review&&<Section title="Quote review">
      {!review.rows.length&&<Notice>No matching cached quotes. Fetch quotes for this date first.</Notice>}
      {review.rows.map(row=><Row key={row.instrumentId} title={row.name} detail={`${row.ticker}.${row.exchange} · ${row.date}`}>
        <Text>Quotation: {row.quotation==='percentage'?'Percentage of nominal amount':'EUR per unit'}</Text>
        <Text selectable>Existing: {row.existing??'None'} · Fetched: {row.quote}</Text><Text>Action: {row.action}</Text>
      </Row>)}
      <Button mode="contained" disabled={busy||readOnly||!review.rows.length} onPress={()=>run(()=>{
        const result=commitPrices(db,date,review.rows.map(r=>r.instrumentId),review.token,saveId);
        setMessage(`${result.saved} price observations saved.`);setReview(null);onChanged();
      })} contentStyle={{minHeight:48}}>Save reviewed prices</Button>
      <Button mode="outlined" disabled={busy} onPress={()=>setReview(null)} contentStyle={{minHeight:48}}>Cancel quote review</Button>
    </Section>}
    {manualObservation}
    <Section title="Provider credentials">
      <Field label="EODHD API key" value={key} onChange={setKey} secret/>
      <Notice>{keyStatus}</Notice>
      <Button mode="outlined" disabled={busy||!key.trim()} onPress={()=>run(async()=>{await SecureStore.setItemAsync(credentialKey,key.trim());setKey('');setKeyStatus('API key saved in Android secure storage.');},false)} contentStyle={{minHeight:48}}>Save local API key</Button>
      <Button mode="text" disabled={busy} onPress={()=>run(async()=>{await SecureStore.deleteItemAsync(credentialKey);setKey('');setKeyStatus('Local API key removed.');},false)} contentStyle={{minHeight:48}}>Clear local API key</Button>
    </Section>
    <Section title="Local configuration">
      <Field label="Minimum price-date gap (days)" value={gap} onChange={setGap} decimal/>
      <Field label="Review stale-price threshold (days)" value={stale} onChange={setStale} decimal/>
      <Notice>These settings stay on this phone during import. The review threshold affects retained desktop review comparisons.</Notice>
      <Button mode="outlined" disabled={busy} onPress={()=>run(()=>{if(!/^\d+$/.test(gap)||!/^\d+$/.test(stale))throw new Error('Enter nonnegative whole numbers.');saveConfiguration(db,{priceDateGapDays:Number(gap),staleDays:Number(stale)});setMessage('Local configuration saved.');onChanged();},false)} contentStyle={{minHeight:48}}>Save local configuration</Button>
    </Section>
    {!!message&&<Text accessibilityLiveRegion="polite">{message}</Text>}{!!error&&<Notice error>{error}</Notice>}
  </Page>;
}
