import { appLabel, errorText } from "@financial-life/i18n";
import { formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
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
import type { TransactionInput, AssetType, Exposure, Transaction, RowError, Quotation } from '@financial-life/domain/contracts';
import { assetTypes, exposuresByAssetType, exposureLabels, DomainError } from '@financial-life/domain/contracts';
import { parseDecimal } from '@financial-life/domain/input';
import type { InstrumentTaxSetting } from '@financial-life/domain/sale-tax';
import { Field, Choice, SearchChoice, Notice, PrimaryAction, confirm, ErrorMessage, styles } from '../components';
import { today } from '../storage';
import type { SignalTheme } from '../theme';
import type { EditRequest } from './Records';
import { assetTypeLabels, updateForm } from '../forms';
import type { Form } from '../forms';
import { InstrumentGuide } from './InstrumentGuide';
import { SharedTaxRules } from './SharedTaxRules';
import { WalkthroughHighlight } from '../WalkthroughUI';

type GuidedEditor = {
  accountName?: string;
  instrumentName?: string;
  quotation?: Quotation;
  chooseAccountKind: boolean;
  chooseCashTracking: boolean;
  onChange: (form: Form, dirty: boolean) => void;
  onSave: (input: Record<string, unknown>) => void;
  onExit: () => void;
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
export function Editor({ db, request, onClose, onSaved, guide }: {
  db: Database;
  request: EditRequest;
  onClose: () => void;
  onSaved: (recordId?: string) => void;
  guide?: GuidedEditor;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value, appLanguage === "it" ? "Sconosciuto" : "Unknown");
  const {kind,row}=request;
  const [taxHistory]=useState(() => kind === 'instruments' && row && 'id' in row
    ? listInstrumentsWithTaxSettings(db).find(instrument => instrument.id === row.id)?.taxHistory ?? []
    : []);
  const [initial]=useState(()=>initialForm(request,taxHistory)),[form,setForm]=useState(initial),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [saveId]=useState(Crypto.randomUUID),[generation]=useState(()=>datasetGeneration(db));const submitting=useRef(false);
  const theme=useTheme<SignalTheme>(),readOnly=replicaStatus(db).blocked;
  const [optionalOpen,setOptionalOpen]=useState(() => !!guide && (String(initial.fee || '0') !== '0' || !!initial.actualTotal));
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
    }else cashPreviewMessage=appText("fillTransactionForCash");
  }
  const title=kind==='cash'?'cash snapshot':kind==='transactions'?'transaction':kind==='accounts'?'account':'instrument';
  const recordName = appLanguage === "en" ? title : appText(({ cash: "cashSnapshot", transactions: "transaction", accounts: "account", instruments: "instrument" } as const)[kind]).toLowerCase();
  const actionTitle = appLabel(appText, row ? "Edit" : "Add");
  const dirty=JSON.stringify(initial)!==JSON.stringify(form);
  function close(){if(submitting.current)return;if(dirty)confirm(appText, appText("discardChanges"), appText("discardUnsaved"), onClose);else onClose();}
  function back() {
    if (reference) setReference(null);
    else close();
  }
  useEffect(() => {
    if (guide) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => sub.remove();
  }, [dirty, reference, onClose, !!guide]);
  useEffect(() => { guide?.onChange(form, dirty); }, [guide, form, dirty]);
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
  const highlight = (control: ReactNode) => guide ? <WalkthroughHighlight>{control}</WalkthroughHighlight> : control;
  const field=(key:string,label:string,decimal=false)=>withTransactionError(key,highlight(<Field key={key} label={appLabel(appText, label)} value={String(form[key]??'')} decimal={decimal} date={key==='date'||key==='taxEffectiveDate'?'required':key==='trackingStart'||key==='trackingEnd'?'optional':undefined} onChange={value=>set(key,value)}/>));
  const choice=(key:string,label:string,options:{value:string;label:string}[])=>(key==='accountId'||key==='instrumentId')?<SearchChoice label={appLabel(appText, label)} value={String(form[key])} options={options} onChange={value=>set(key,value)}/>:<Choice label={appLabel(appText, label)} value={String(form[key])} options={key === "defaultBrokerId" ? options.map(option => option.value ? option : { ...option, label: appLabel(appText, option.label) }) : options.map(option => ({ ...option, label: appLabel(appText, option.label) }))} onChange={value=>set(key,value)}/>;
  const check=(key:string,label:string,disabled=false)=>highlight(<Checkbox.Item color={theme.colors.selection} label={appLabel(appText, label)} status={form[key]?'checked':'unchecked'} disabled={disabled} onPress={()=>set(key,!form[key])} style={{minHeight:48}}/>);
  const fixedValue = (label: string, value: string | undefined) => <View>
    <Text variant="labelLarge">{appLabel(appText, label)}</Text>
    <Text variant="bodyLarge">{value}</Text>
  </View>;
  const percentageQuote = (guide?.quotation ?? instruments.find(i=>i.id===form.instrumentId)?.quotation) === 'percentage';
  const formError = error && <Text accessibilityRole="alert" style={{color:theme.colors.error}}>{error}</Text>;
  const saveButton = <PrimaryAction onPress={()=>apply()} disabled={busy||readOnly} loading={busy}>{appText("saveTitle", { title: recordName })}</PrimaryAction>;
  function apply(remove=false){
    if(submitting.current)return;submitting.current=true;setBusy(true);setError('');setFieldError(undefined);
    try {
      assertFinancialWrite(db);
      if(!guide&&generation!==datasetGeneration(db))throw new Error('The dataset was replaced. Close this form and open the current record.');
      const input={...form} as Record<string,unknown>;
      const nullable=kind==='accounts'?['trackingStart','trackingEnd']:kind==='instruments'?['isin','market','defaultBrokerId','eodhdTicker','eodhdExchange']:kind==='transactions'?['actualTotal','transactionRef']:[];
      for(const key of nullable)if(input[key]==='')input[key]=null;
      if (guide) {
        guide.onSave(input);
        return;
      }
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
        } else setError(errorText(appLanguage, appText, e.errors[0] ?? { message: e.message }));
      } else setError(guide ? appLabel(appText, ErrorMessage(e)) : ErrorMessage(e));
    }finally{submitting.current=false;setBusy(false);}
  }
  if(reference) return <View style={[styles.grow,{backgroundColor:theme.colors.background}]}>
    <Appbar.Header elevated={false} style={{backgroundColor:theme.colors.background}}>
      <Appbar.BackAction accessibilityLabel={appText("backToInstrument")} onPress={back}/>
      <Appbar.Content title={reference === 'instrument-guide' ? appText("instrumentGuide") : appText("sharedTaxRules")}/>
    </Appbar.Header>
    {reference === 'instrument-guide' ? <InstrumentGuide/> : <SharedTaxRules/>}
  </View>;
  const heading = appText("value1Title", { value1: actionTitle, title: recordName });
  return <KeyboardAvoidingView style={[styles.grow,{backgroundColor:theme.colors.background}]} behavior={Platform.OS==='ios'?'padding':guide?undefined:'height'}>
    {!guide && <Appbar.Header elevated={false} style={{backgroundColor:theme.colors.background}}><Appbar.BackAction accessibilityLabel={appText("back")} onPress={close}/><Appbar.Content title={heading}/></Appbar.Header>}
    <ScrollView ref={scroll} innerViewRef={scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.page}>
    {guide && <Text variant="titleLarge" accessibilityRole="header">{heading}</Text>}
    {kind==='transactions'&&(guide ? fixedValue('Action', appText('tradeBuy')) : withTransactionError('action',stackActions
      ? choice('action','Action',transactionActions)
      : <SegmentedButtons value={String(form.action)} onValueChange={value=>set('action',value)} buttons={transactionActions.map(action=>({ ...action, label: appLabel(appText, action.label), style: { minHeight: 48 } }))} style={{marginBottom:4}}/>))}
    {row&&kind!=='transactions'&&<Text selectable variant="bodySmall">{appText("recordId")} {'id' in row?row.id:row.accountId+' / '+row.date}</Text>}
    {(kind==='accounts'||kind==='instruments')&&field('name','Name')}
    {kind==='accounts'&&<>
      {field('institution','Institution')}
      {guide && !guide.chooseAccountKind ? fixedValue('Account kind',appText('broker')) : highlight(choice('kind','Account kind',[{value:'bank',label:'Bank'},{value:'broker',label:'Broker'}]))}
      {(!guide || guide.chooseCashTracking) && check('holdsCash','Track cash in this account')}
      {!guide && <>{field('trackingStart','Tracking start (optional YYYY-MM-DD)')}{field('trackingEnd','Tracking end (optional YYYY-MM-DD)')}</>}
    </>}
    {kind==='instruments'&&<>
      {!guide && field('isin','ISIN (optional)')}
      <View style={{gap:4}}>
        {!guide && <Button mode="text" icon="book-open-variant-outline" textColor={theme.colors.onSurface} onPress={()=>{Keyboard.dismiss();setReference('instrument-guide');}} style={{alignSelf:'flex-start'}} contentStyle={{minHeight:48}}>{appText("instrumentGuide")}</Button>}
        {highlight(<SearchChoice onExitWalkthrough={guide?.onExit} label={appText("assetType")} value={String(form.assetType)} options={assetTypes.map(value=>({value,label:assetTypeLabels[value]}))} onChange={value=>setForm(current=>{
          const exposures=exposuresByAssetType[value as AssetType];
          return {...current,assetType:value,exposure:exposures.includes(current.exposure as Exposure)?current.exposure:exposures[0]};
        })}/>)}
      </View>
      {(!guide || exposuresByAssetType[form.assetType as AssetType].length > 1) && highlight(<SearchChoice
        onExitWalkthrough={guide?.onExit} label={appText("exposure")} value={String(form.exposure)}
        options={exposuresByAssetType[form.assetType as AssetType].map(value=>({value,label:exposureLabels[value]}))} onChange={value=>set('exposure',value)}/>)}
      {!guide && <View style={styles.section}>
        <Text variant="titleMedium" accessibilityRole="header">{appText("disposalTax")}</Text>
        <Notice>{appText("vaultInTimeUsesThisSettingToEstimate")}</Notice>
        <Button mode="text" icon="percent-outline" textColor={theme.colors.onSurface} onPress={()=>{Keyboard.dismiss();setReference('shared-tax-rules');}} style={{alignSelf:'flex-start'}} contentStyle={{minHeight:48}}>{appText("sharedTaxRules")}</Button>
        {choice('taxMode','Tax treatment',[{value:'default',label:'Use default tax rules'},{value:'manual',label:'Set tax manually'}])}
        {form.taxMode==='manual'
          ? <>{field('manualRate','Manual tax rate (%)',true)}<Notice>{appText("leaveTheRateBlankIfItIsUnknown")}</Notice></>
          : <>
            {form.assetType==='bond'&&choice('bondEligibility','Bond tax eligibility',[
              {value:'',label:'Unknown'},{value:'qualifying',label:'Qualifies for the reduced rate'},{value:'standard',label:'Standard rate'},
            ])}
            {fundTax&&<>{field('qualifyingPublicDebtShare','Qualifying public-debt share (%)',true)}<Notice>{appText("enterTheReportedShareIfTheItalianDefault")}</Notice></>}
            {['certificate','etc','etn'].includes(String(form.assetType))&&<Notice>{appText("setTaxManuallyToEstimateTaxForThis")}</Notice>}
          </>}
        {field('taxEffectiveDate','Tax effective date')}
        {taxHistory.length>0&&<>
          <Text variant="labelLarge">{appText("savedTaxSettings")}</Text>
          {taxHistory.slice().reverse().map(setting=><Button
            key={setting.effectiveDate}
            mode="outlined"
            contentStyle={{minHeight:48}}
            labelStyle={{flexShrink:1}}
            onPress={()=>setForm(current=>({...current,...taxFields(setting.effectiveDate,setting)}))}
          >{setting.effectiveDate} · {setting.mode==='default'?appText("defaultTaxRules"):setting.manualRate===null?appText("manualRateMissing"):appText("manualRateManualrate", { manualRate: setting.manualRate })}</Button>)}
        </>}
      </View>}
      {highlight(choice('quotation','Quotation convention',[{value:'per-unit',label:'Money per unit'},{value:'percentage',label:'Percentage of nominal amount'}]))}
      {!guide && <>
        {field('market','Market (optional description)')}{choice('defaultBrokerId','Default broker (optional)',[{value:'',label:'None'},...accounts.filter(a=>a.kind==='broker').map(a=>({value:a.id,label:a.name}))])}
        {field('eodhdTicker','EODHD ticker (optional)')}{field('eodhdExchange','EODHD exchange (optional)')}
        {check('eodhdQuotationConfirmed','I verified that the listing uses this quotation convention')}
      </>}
    </>}
    {kind==='cash'&&<>
      {guide ? fixedValue('Account',guide.accountName) : choice('accountId','Account',accounts.map(a=>({value:a.id,label:a.name})))}
      {field('date','Financial date (YYYY-MM-DD)')}
    </>}
    {kind==='cash'&&<>{field('balance','End-of-day cash balance (EUR)',true)}<Notice>{appText("cashSnapshotsAreIndependentOfInvestmentTransactions")}</Notice></>}
    {kind==='transactions'&&<>
      {guide ? fixedValue('Instrument',guide.instrumentName) : withTransactionError('instrumentId',choice('instrumentId','Instrument',instruments.map(i=>({value:i.id,label:i.name}))))}
      {field('quantity',percentageQuote?'Nominal amount':'Quantity',true)}
      {field('quote',percentageQuote?'Price (% of nominal amount)':'Unit price (EUR)',true)}
      {field('date','Transaction date (YYYY-MM-DD)')}
      {guide ? fixedValue('Account',guide.accountName) : withTransactionError('accountId',choice('accountId','Account',accounts.map(a=>({value:a.id,label:a.name}))))}
      {estimate&&<View style={styles.section}>
        <Text variant="titleMedium" accessibilityRole="header">{appText("estimatedDisposalTax")}</Text>
        {estimate.missingInput
          ? <Notice>{estimate.missingInput}</Notice>
          : <Text variant="titleMedium" selectable>{money(estimate.estimatedTax)}</Text>}
        {estimate.taxableGain!==null&&<Text selectable>{appText("taxableGainValue1", { value1: money(estimate.taxableGain) })}</Text>}
        {estimate.grossProceeds!==null&&<Text selectable>{appText("disposalProceedsBeforeWithholdingValue1", { value1: money(estimate.grossProceeds) })}</Text>}
        {estimate.actualSettlement!==null&&<Text selectable>{appText("actualSettlementTotalValue1", { value1: money(estimate.actualSettlement) })}</Text>}
      </View>}
      {disposal&&<View>
        {field('grossDisposalProceeds','Disposal proceeds before withholding (EUR)',true)}
        <Notice>{appText("enterTheAmountBeforeFeesAndAnyTax")}</Notice>
      </View>}
      {!guide && <View>
        {withTransactionError('cashAdjustment',check('cashAdjustment','Adjust broker cash',busy||readOnly||(!canAdjustCash&&!adjustsCash)))}
        <Text variant="bodySmall">{eligibleCash
          ? appText("includesThisTradeInCalculatedCashCashSnapshots")
          : retainedAdjustment
            ? appText("cashTrackingIsOffYouCanKeepOr")
            : adjustsCash
              ? appText("clearTheAdjustmentOrSelectABrokerWith")
              : appText("selectABrokerWithCashTrackingEnabledTo")}</Text>
        {Boolean(cashPreviewMessage)&&<Text variant="bodySmall" accessibilityLiveRegion="polite">{cashPreviewMessage}</Text>}
        {cashPreview&&<View accessibilityLiveRegion="polite">
          <Text variant="bodySmall">{appText("cashChangeOn")} {cashPreview.effectiveDate}: {appText("value1Value2", { value1: cashPreview.change.startsWith('-')?'':'+', value2: money(cashPreview.change) })}.</Text>
          <Text variant="bodySmall">{appText("calculatedBalanceValue1", { value1: money(cashPreview.value) })}</Text>
          {cashPreview.sourceDate&&<Text variant="bodySmall">{appText("startingSnapshotSourcedate", { sourceDate: cashPreview.sourceDate })}</Text>}
          {cashPreview.covered&&<Text variant="bodySmall">{appText("theEndOfDaySnapshotAlreadyCoversThis_e05f3f9")}</Text>}
          {cashPreview.value===null&&<Text variant="bodySmall">{appText("addAnEarlierCashSnapshotToCalculateThe")}</Text>}
          {cashPreview.value?.startsWith('-')&&<Text variant="bodySmall">{appText("theCalculatedCashBalanceIsNegative")}</Text>}
        </View>}
      </View>}
      {highlight(<Button mode="contained-tonal" textColor={theme.colors.onSurface} buttonColor={theme.colors.surfaceVariant} icon={optionalOpen?'chevron-up':'chevron-down'} onPress={()=>setOptionalOpen(!optionalOpen)} accessibilityState={{expanded:optionalOpen}} contentStyle={{minHeight:48}} labelStyle={{flexShrink:1}}>{appText("optionalFeesAndSettlementDetails")}</Button>)}
      {optionalOpen&&<>
      {field('fee','Fee (EUR)',true)}{field('actualTotal','Actual settlement total (optional EUR)',true)}
      {!guide && <>{field('transactionRef','Transaction reference (optional)')}{field('note','Note (optional)')}</>}
      <Notice>{appText("aPurchaseSavesItsTransactionQuoteAsA")}</Notice>
      {row&&<Text selectable variant="bodySmall">{appText("recordIdId", { id: (row as Transaction).id })}</Text>}
      {row&&<Notice>{appText("withinDayOrderWithindayorderUseDesktopToReorder", { withinDayOrder: (row as Transaction).withinDayOrder })}</Notice>}
      </>}
      <Notice>{appText("recordedValuesStayAvailableOffline")}</Notice>
    </>}
    {!guide && readOnly&&<Notice>{appText("readOnlyResolveConflictsInSyncBeforeSaving")}</Notice>}
    {!guide && <Button mode="outlined" onPress={close} disabled={busy} contentStyle={{minHeight:48}}>{appText("cancel")}</Button>}
    {row&&<Button textColor={theme.colors.error} onPress={()=>confirm(appText, appText("deleteNamed", { name: recordName }), appText("deleteRecordHelp"), () => apply(true), true)} disabled={busy||readOnly} contentStyle={{minHeight:48}}>{appText("deleteTitle", { title: recordName })}</Button>}
    {guide && <>{formError}{highlight(saveButton)}</>}
  </ScrollView>{!guide && <View style={[styles.item, {backgroundColor:theme.colors.surface}]}>
    {formError}
    {saveButton}
  </View>}</KeyboardAvoidingView>;
}
