import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {replicaStatus} from '@financial-life/sync/local';
import {assertFinancialWrite} from '@financial-life/sync/access';
import { BackHandler, Keyboard, View, KeyboardAvoidingView, Platform, ScrollView, useWindowDimensions } from 'react-native';
import { Appbar, Button, Checkbox, Text, SegmentedButtons, useTheme } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import { createMetadata, listInstrumentsWithTaxSettings, listRecords, mutateRecord, previewTransactionCash, saveBatch, saveManualTransaction } from '@financial-life/data/portable/records';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import { saleTaxEstimate } from '@financial-life/data/portable/sale-tax-estimate';
import type { TransactionInput, AssetType, Exposure, Transaction, RowError } from '@financial-life/domain/contracts';
import { assetTypes, exposuresByAssetType, exposureLabels, DomainError } from '@financial-life/domain/contracts';
import { parseDecimal } from '@financial-life/domain/input';
import { sharedTaxRules, type InstrumentTaxSetting } from '@financial-life/domain/sale-tax';
import { Field, Choice, SearchChoice, Notice, confirm, ErrorMessage, money, styles } from '../components';
import { today } from '../storage';
import type { EditRequest } from './Records';
import { updateForm } from '../forms';
import type { Form } from '../forms';
import { InstrumentGuide } from './InstrumentGuide';
import { SharedTaxRules } from './SharedTaxRules';

const assetTypeLabels: Record<AssetType, string> = {
  etf: 'ETF', fund: 'Fund', stock: 'Stock', bond: 'Bond', certificate: 'Certificate', etc: 'ETC', etn: 'ETN',
};
const transactionActions = [
  { value: 'buy', label: 'Buy' },
  { value: 'sell', label: 'Sell' },
  { value: 'redemption', label: 'Redemption' },
];
const optionalTransactionFields = ['fee', 'actualTotal', 'transactionRef', 'note'];
const transactionFields = ['action', 'instrumentId', 'quantity', 'quote', 'date', 'accountId', 'grossDisposalProceeds', 'cashAdjustment', ...optionalTransactionFields];

function taxFields(effectiveDate: string, setting?: InstrumentTaxSetting) {
  return {
    taxEffectiveDate: effectiveDate,
    taxMode: setting?.mode ?? 'default',
    manualRate: setting?.manualRate ?? '',
    bondEligibility: setting?.bondEligibility ?? '',
    qualifyingPublicDebtShare: setting?.qualifyingPublicDebtShare ?? '',
  };
}

function initialForm({kind,row,prefill}:EditRequest, taxHistory: InstrumentTaxSetting[]):Form {
  const date = today();
  const currentTax = taxHistory.findLast(setting => setting.effectiveDate <= date);
  const defaults:Form=kind==='accounts'?{name:'',institution:'',kind:'broker',holdsCash:true,trackingStart:'',trackingEnd:''}:kind==='instruments'?{name:'',isin:'',assetType:'etf',exposure:'unspecified',quotation:'per-unit',market:'',defaultBrokerId:'',eodhdTicker:'',eodhdExchange:'',eodhdQuotationConfirmed:false,...taxFields(date,currentTax)}:kind==='cash'?{accountId:'',date,balance:''}:{accountId:'',instrumentId:'',date,action:'buy',quantity:'',quote:'',fee:'0',actualTotal:'',grossDisposalProceeds:'',note:'',transactionRef:'',cashAdjustment:false};
  return {...defaults,...prefill,...Object.fromEntries(Object.entries(row??{}).filter(([,value])=>value==null||typeof value==='boolean'||typeof value==='string'||typeof value==='number').map(([key,value])=>[key,value??'']))} as Form;
}
export function Editor({ db, request, onClose, onSaved, active = true, onCreateInstrument, createdInstrumentId }: {
  db: Database;
  request: EditRequest;
  onClose: () => void;
  onSaved: (recordId?: string) => void;
  active?: boolean;
  onCreateInstrument?: () => void;
  createdInstrumentId?: string;
}) {
  const {kind,row}=request;
  const [taxHistory]=useState(() => kind === 'instruments' && row && 'id' in row
    ? listInstrumentsWithTaxSettings(db).find(instrument => instrument.id === row.id)?.taxHistory ?? []
    : []);
  const [initial]=useState(()=>initialForm(request,taxHistory)),[form,setForm]=useState(initial),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [saveId]=useState(Crypto.randomUUID),[generation]=useState(()=>datasetGeneration(db));const submitting=useRef(false);
  const theme=useTheme(),readOnly=replicaStatus(db).blocked;
  const [optionalOpen,setOptionalOpen]=useState(false);
  const [fieldError, setFieldError] = useState<RowError>();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollContent = useRef<ComponentRef<typeof View>>(null);
  const invalidField = useRef<ComponentRef<typeof View>>(null);
  const { width, fontScale } = useWindowDimensions();
  const stackActions = width < 360 * fontScale;
  const [reference, setReference] = useState<'instrument-guide' | 'shared-tax-rules' | null>(null);
  const [estimate]=useState(() => row && 'action' in row && row.action !== 'buy' ? saleTaxEstimate(db, row.id) : null);
  const accounts=listRecords(db,'accounts'),instruments=listRecords(db,'instruments');
  const fundTax = form.assetType === 'etf' || form.assetType === 'fund';
  const disposal = kind === 'transactions' && form.action !== 'buy';
  const grossDisposalProceeds = disposal ? String(form.grossDisposalProceeds).trim() || null : null;
  const account=accounts.find(a=>a.id===form.accountId);
  const eligibleCash=account?.kind==='broker'&&account.holdsCash;
  const retainedAdjustment=row&&'cashAdjustment' in row&&row.cashAdjustment&&row.accountId===form.accountId;
  const adjustsCash=Boolean(form.cashAdjustment);
  const canAdjustCash=eligibleCash||retainedAdjustment;
  let cashPreview: ReturnType<typeof previewTransactionCash> | undefined;
  let cashPreviewMessage='';
  if(kind==='transactions'&&canAdjustCash&&adjustsCash){
    if(form.instrumentId&&form.date&&form.quantity&&form.quote){
      try {
        const transaction={...form,actualTotal:form.actualTotal||null,grossDisposalProceeds} as TransactionInput;
        cashPreview=previewTransactionCash(db,{...transaction,transactionId:row&&'id' in row?row.id:undefined});
      }catch(e){cashPreviewMessage=ErrorMessage(e);}
    }else cashPreviewMessage='Complete the transaction fields to preview broker cash.';
  }
  const title=kind==='cash'?'cash snapshot':kind==='transactions'?'transaction':kind==='accounts'?'account':'instrument';
  const dirty=JSON.stringify(initial)!==JSON.stringify(form);
  function close(){if(submitting.current)return;if(dirty)confirm('Discard changes?','Your unsaved changes will be lost.',onClose);else onClose();}
  function back() {
    if (reference) setReference(null);
    else close();
  }
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => sub.remove();
  }, [active, dirty, reference, onClose]);
  useEffect(() => {
    if (!createdInstrumentId) return;
    setForm(current => ({ ...current, instrumentId: createdInstrumentId }));
    setFieldError(current => current?.field === 'instrumentId' ? undefined : current);
  }, [createdInstrumentId]);
  const set=(key:string,value:string|boolean)=>{
    setForm(f=>updateForm(f,key,value));
    if (fieldError?.field === key) setFieldError(undefined);
  };
  function withTransactionError(key: string, control: ReactNode) {
    if (kind !== 'transactions') return control;
    const message = fieldError?.field === key ? fieldError.message : undefined;
    return <View key={key} ref={message ? invalidField : undefined} collapsable={!message}>
      {control}
      {message && <Text accessibilityRole="alert" style={{color:theme.colors.error}} onLayout={() => {
        const content = scrollContent.current;
        if (content) invalidField.current?.measureLayout(content, (_x, y) => {
          scroll.current?.scrollTo({ y: Math.max(0, y - 16), animated: false });
        });
      }}>{message}</Text>}
    </View>;
  }
  const field=(key:string,label:string,decimal=false)=>withTransactionError(key,<Field key={key} label={label} value={String(form[key]??'')} decimal={decimal} date={key==='date'||key==='taxEffectiveDate'?'required':key==='trackingStart'||key==='trackingEnd'?'optional':undefined} onChange={value=>set(key,value)}/>);
  const choice=(key:string,label:string,options:{value:string;label:string}[])=>(key==='accountId'||key==='instrumentId')?<SearchChoice label={label} value={String(form[key])} options={options} onChange={value=>set(key,value)}/>:<Choice label={label} value={String(form[key])} options={options} onChange={value=>set(key,value)}/>;
  const check=(key:string,label:string,disabled=false)=><Checkbox.Item label={label} status={form[key]?'checked':'unchecked'} disabled={disabled} onPress={()=>set(key,!form[key])} style={{minHeight:48}}/>;
  function apply(remove=false){
    if(submitting.current)return;submitting.current=true;setBusy(true);setError('');setFieldError(undefined);
    try {
      assertFinancialWrite(db);
      if(generation!==datasetGeneration(db))throw new Error('The dataset was replaced. Close this form and open the current record.');
      const input={...form} as Record<string,unknown>;
      const nullable=kind==='accounts'?['trackingStart','trackingEnd']:kind==='instruments'?['isin','market','defaultBrokerId','eodhdTicker','eodhdExchange']:kind==='transactions'?['actualTotal','transactionRef']:[];
      for(const key of nullable)if(input[key]==='')input[key]=null;
      if(kind==='instruments') {
        const fields = Object.keys(taxFields(''));
        for (const key of fields) delete input[key];
        const changed = !row || fields.some(key => form[key] !== initial[key]);
        if (!remove && changed) {
          const percentage = (value: string | boolean) => String(value).trim() ? parseDecimal(String(value)) : null;
          const manual = form.taxMode === 'manual';
          input.taxSetting = {
            effectiveDate: String(form.taxEffectiveDate),
            mode: manual ? 'manual' : 'default',
            manualRate: manual ? percentage(form.manualRate) : null,
            bondEligibility: form.assetType === 'bond' ? (form.bondEligibility || null) as InstrumentTaxSetting['bondEligibility'] : null,
            qualifyingPublicDebtShare: fundTax ? percentage(form.qualifyingPublicDebtShare) : null,
          } satisfies InstrumentTaxSetting;
        }
      }
      if(kind==='transactions')input.grossDisposalProceeds=grossDisposalProceeds;
      let recordId: string | undefined;
      if(row){
        const key='id' in row?[row.id]:[row.accountId,row.date];
        mutateRecord(db,kind,key,remove?undefined:input);
        if (!remove && 'action' in row) recordId = row.id;
      }
      else if(kind==='accounts'||kind==='instruments')recordId = createMetadata(db,kind,input).id;
      else if(kind==='cash')saveBatch(db,{kind:'cash',rows:[input as any]});
      else recordId = saveManualTransaction(db,{...input as TransactionInput,saveId}).id;
      onSaved(recordId);
    }catch(e){
      if (kind === 'transactions' && !remove && e instanceof DomainError) {
        const detail = e.errors.find(issue => transactionFields.includes(issue.field ?? ''));
        if (detail) {
          setFieldError(detail);
          if (optionalTransactionFields.includes(detail.field ?? '')) setOptionalOpen(true);
        } else setError(e.errors[0]?.message ?? e.message);
      } else setError(ErrorMessage(e));
    }finally{submitting.current=false;setBusy(false);}
  }
  if(reference) return <View style={[styles.grow,{backgroundColor:theme.colors.background}]}>
    <Appbar.Header elevated={false} style={{backgroundColor:theme.colors.background}}>
      <Appbar.BackAction accessibilityLabel="Back to instrument" onPress={back}/>
      <Appbar.Content title={reference === 'instrument-guide' ? 'Instrument guide' : sharedTaxRules.title}/>
    </Appbar.Header>
    {reference === 'instrument-guide' ? <InstrumentGuide/> : <SharedTaxRules/>}
  </View>;
  return <KeyboardAvoidingView style={[styles.grow,{backgroundColor:theme.colors.background}]} behavior={Platform.OS==='ios'?'padding':'height'}><Appbar.Header elevated={false} style={{backgroundColor:theme.colors.background}}><Appbar.BackAction onPress={close}/><Appbar.Content title={`${row?'Edit':'Add'} ${title}`}/></Appbar.Header><ScrollView ref={scroll} innerViewRef={scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.page}>
    {kind==='transactions'&&withTransactionError('action',stackActions
      ? choice('action','Action',transactionActions)
      : <SegmentedButtons value={String(form.action)} onValueChange={value=>set('action',value)} buttons={transactionActions.map(action=>({...action,style:{minHeight:48}}))} style={{marginBottom:4}}/>)}
    {row&&kind!=='transactions'&&<Text selectable variant="bodySmall">Record ID: {'id' in row?row.id:row.accountId+' / '+row.date}</Text>}
    {(kind==='accounts'||kind==='instruments')&&field('name','Name')}
    {kind==='accounts'&&<>
      {field('institution','Institution')}{choice('kind','Account kind',[{value:'bank',label:'Bank'},{value:'broker',label:'Broker'}])}
      {check('holdsCash','Track cash in this account')}{field('trackingStart','Tracking start (optional YYYY-MM-DD)')}{field('trackingEnd','Tracking end (optional YYYY-MM-DD)')}
    </>}
    {kind==='instruments'&&<>
      {field('isin','ISIN (optional)')}
      <View style={{gap:4}}>
        <Button mode="text" icon="book-open-variant-outline" textColor={theme.colors.onSurface} onPress={()=>{Keyboard.dismiss();setReference('instrument-guide');}} style={{alignSelf:'flex-start'}} contentStyle={{minHeight:48}}>Instrument guide</Button>
        <SearchChoice label="Asset type" value={String(form.assetType)} options={assetTypes.map(value=>({value,label:assetTypeLabels[value]}))} onChange={value=>setForm(current=>{
          const exposures=exposuresByAssetType[value as AssetType];
          return {...current,assetType:value,exposure:exposures.includes(current.exposure as Exposure)?current.exposure:exposures[0]};
        })}/>
      </View>
      <SearchChoice label="Exposure" value={String(form.exposure)} options={exposuresByAssetType[form.assetType as AssetType].map(value=>({value,label:exposureLabels[value]}))} onChange={value=>set('exposure',value)}/>
      <View style={styles.section}>
        <Text variant="titleMedium" accessibilityRole="header">Disposal tax</Text>
        <Notice>Vault In Time uses this setting to estimate tax on gains when you sell an instrument or it is redeemed. Record dividends and coupons separately as net income.</Notice>
        <Button mode="text" icon="percent-outline" textColor={theme.colors.onSurface} onPress={()=>{Keyboard.dismiss();setReference('shared-tax-rules');}} style={{alignSelf:'flex-start'}} contentStyle={{minHeight:48}}>{sharedTaxRules.title}</Button>
        {choice('taxMode','Tax treatment',[{value:'default',label:'Use default tax rules'},{value:'manual',label:'Set tax manually'}])}
        {form.taxMode==='manual'
          ? <>{field('manualRate','Manual tax rate (%)',true)}<Notice>Leave the rate blank if it is unknown.</Notice></>
          : <>
            {form.assetType==='bond'&&choice('bondEligibility','Bond tax eligibility',[
              {value:'',label:'Unknown'},{value:'qualifying',label:'Qualifies for the reduced rate'},{value:'standard',label:'Standard rate'},
            ])}
            {fundTax&&<>{field('qualifyingPublicDebtShare','Qualifying public-debt share (%)',true)}<Notice>Enter the reported share if the Italian default fund rule applies. Enter 0 for a reported zero share. Leave it blank if unknown. Use manual tax for other funds.</Notice></>}
            {['certificate','etc','etn'].includes(String(form.assetType))&&<Notice>Set tax manually to estimate tax for this asset type.</Notice>}
          </>}
        {field('taxEffectiveDate','Tax effective date')}
        {taxHistory.length>0&&<>
          <Text variant="labelLarge">Saved tax settings</Text>
          {taxHistory.slice().reverse().map(setting=><Button
            key={setting.effectiveDate}
            mode="outlined"
            contentStyle={{minHeight:48}}
            labelStyle={{flexShrink:1}}
            onPress={()=>setForm(current=>({...current,...taxFields(setting.effectiveDate,setting)}))}
          >{setting.effectiveDate} · {setting.mode==='default'?'Default tax rules':setting.manualRate===null?'Manual rate missing':`Manual rate ${setting.manualRate}%`}</Button>)}
        </>}
      </View>
      {choice('quotation','Quotation convention',[{value:'per-unit',label:'Money per unit'},{value:'percentage',label:'Percentage of nominal amount'}])}
      {field('market','Market (optional description)')}{choice('defaultBrokerId','Default broker (optional)',[{value:'',label:'None'},...accounts.filter(a=>a.kind==='broker').map(a=>({value:a.id,label:a.name}))])}
      {field('eodhdTicker','EODHD ticker (optional)')}{field('eodhdExchange','EODHD exchange (optional)')}
      {check('eodhdQuotationConfirmed','I verified that the listing uses this quotation convention')}
    </>}
    {kind==='cash'&&<>
      {choice('accountId','Account',accounts.map(a=>({value:a.id,label:a.name})))}
      {field('date','Financial date (YYYY-MM-DD)')}
    </>}
    {kind==='cash'&&<>{field('balance','End-of-day cash balance (EUR)',true)}<Notice>Cash snapshots are independent of investment transactions.</Notice></>}
    {kind==='transactions'&&<>
      {withTransactionError('instrumentId',choice('instrumentId','Instrument',instruments.map(i=>({value:i.id,label:i.name}))))}
      {onCreateInstrument && <Button mode="outlined" disabled={busy || readOnly} onPress={() => {
        Keyboard.dismiss();
        onCreateInstrument();
      }} contentStyle={{minHeight:48}}>Create instrument</Button>}
      {field('quantity',instruments.find(i=>i.id===form.instrumentId)?.quotation==='percentage'?'Nominal amount':'Quantity',true)}
      {field('quote',instruments.find(i=>i.id===form.instrumentId)?.quotation==='percentage'?'Price (% of nominal amount)':'Unit price (EUR)',true)}
      {field('date','Transaction date (YYYY-MM-DD)')}
      {withTransactionError('accountId',choice('accountId','Account',accounts.map(a=>({value:a.id,label:a.name}))))}
      {estimate&&<View style={styles.section}>
        <Text variant="titleMedium" accessibilityRole="header">Estimated disposal tax</Text>
        {estimate.missingInput
          ? <Notice>{estimate.missingInput}</Notice>
          : <Text variant="titleMedium" selectable>{money(estimate.estimatedTax)}</Text>}
        {estimate.taxableGain!==null&&<Text selectable>Taxable gain {money(estimate.taxableGain)}</Text>}
        {estimate.grossProceeds!==null&&<Text selectable>Disposal proceeds before withholding {money(estimate.grossProceeds)}</Text>}
        {estimate.actualSettlement!==null&&<Text selectable>Actual settlement total {money(estimate.actualSettlement)}</Text>}
      </View>}
      {disposal&&<View>
        {field('grossDisposalProceeds','Disposal proceeds before withholding (EUR)',true)}
        <Notice>Enter the amount before fees and any tax withheld. Use principal proceeds for a combined bond redemption.</Notice>
      </View>}
      <View>
        {withTransactionError('cashAdjustment',check('cashAdjustment','Adjust broker cash',busy||readOnly||(!canAdjustCash&&!adjustsCash)))}
        <Text variant="bodySmall">{eligibleCash
          ? 'Includes this trade in calculated cash. Cash snapshots remain independent.'
          : retainedAdjustment
            ? 'Cash tracking is off. You can keep or remove the saved adjustment. Reports hide this account’s cash.'
            : adjustsCash
              ? 'Clear the adjustment or select a broker with cash tracking enabled.'
              : 'Select a broker with cash tracking enabled to add a cash adjustment.'}</Text>
        {Boolean(cashPreviewMessage)&&<Text variant="bodySmall" accessibilityLiveRegion="polite">{cashPreviewMessage}</Text>}
        {cashPreview&&<View accessibilityLiveRegion="polite">
          <Text variant="bodySmall">Cash change on {cashPreview.effectiveDate}: {`${cashPreview.change.startsWith('-')?'':'+'}${money(cashPreview.change)}`}.</Text>
          <Text variant="bodySmall">Calculated balance: {money(cashPreview.value)}.</Text>
          {cashPreview.sourceDate&&<Text variant="bodySmall">Starting snapshot: {cashPreview.sourceDate}.</Text>}
          {cashPreview.covered&&<Text variant="bodySmall">The end-of-day snapshot already covers this adjustment.</Text>}
          {cashPreview.value===null&&<Text variant="bodySmall">Add an earlier cash snapshot to calculate the balance.</Text>}
          {cashPreview.value?.startsWith('-')&&<Text variant="bodySmall">The calculated cash balance is negative.</Text>}
        </View>}
      </View>
      <Button mode="contained-tonal" textColor={theme.colors.onSurface} buttonColor={theme.colors.surfaceVariant} icon={optionalOpen?'chevron-up':'chevron-down'} onPress={()=>setOptionalOpen(!optionalOpen)} accessibilityState={{expanded:optionalOpen}} contentStyle={{minHeight:48}} labelStyle={{flexShrink:1}}>Optional fees and settlement details</Button>
      {optionalOpen&&<>
      {field('fee','Fee (EUR)',true)}{field('actualTotal','Actual settlement total (optional EUR)',true)}
      {field('transactionRef','Transaction reference (optional)')}{field('note','Note (optional)')}
      <Notice>A purchase saves its transaction quote as a price only if that date has no saved price.</Notice>
      {row&&<Text selectable variant="bodySmall">Record ID: {(row as Transaction).id}</Text>}
      {row&&<Notice>Within-day order: {(row as Transaction).withinDayOrder}. Use desktop to reorder same-day transactions.</Notice>}
      </>}
      <Notice>Recorded values stay available offline.</Notice>
    </>}
    {readOnly&&<Notice>Read only. Resolve conflicts in Sync before saving or deleting records.</Notice>}
    <Button mode="outlined" onPress={close} disabled={busy} contentStyle={{minHeight:48}}>Cancel</Button>
    {row&&<Button textColor={theme.colors.error} onPress={()=>confirm('Delete '+title+'?','This removes the record. Financial history and dependency checks must still pass.',()=>apply(true),true)} disabled={busy||readOnly} contentStyle={{minHeight:48}}>Delete {title}</Button>}
  </ScrollView><View style={{padding:16,gap:8,backgroundColor:theme.colors.surface}}>
    {error&&<Text accessibilityRole="alert" style={{color:theme.colors.error}}>{error}</Text>}
    <Button mode="contained" buttonColor={theme.colors.primaryContainer} textColor={theme.colors.onPrimaryContainer} onPress={()=>apply()} disabled={busy||readOnly} loading={busy} contentStyle={{minHeight:48}}>Save {title}</Button>
  </View></KeyboardAvoidingView>;
}
