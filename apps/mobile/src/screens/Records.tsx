import { appLabel, formatDate, formatExactDecimal } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import {replicaStatus} from '@financial-life/sync/local';
import { useRef, useState, type ComponentRef } from 'react';
import { View, type ScrollView } from 'react-native';
import { Button, Text, Searchbar, useTheme } from 'react-native-paper';
import type { Database } from '@financial-life/data/database';
import { listRecords } from '@financial-life/data/portable/records';
import type { Collection, RecordMap } from '@financial-life/data/portable/records';
import { Page, Row, Action, PrimaryAction, styles, Notice, EmptyState } from '../components';
import type { Account, Instrument } from '@financial-life/domain/contracts';
import type { GuideDraft } from '../guide-draft';
import type { Form } from '../forms';
import { WalkthroughHighlight } from '../WalkthroughUI';
export type Editable = Exclude<Collection,'prices'>;
export type EditRequest={kind:Editable;row?:RecordMap[Editable];prefill?:Form};
const labels={accounts:'Accounts',instruments:'Instruments',cash:'Cash',transactions:'Transactions'};
const emptyCopy = {
  accounts: ['mobileNoAccounts', 'mobileEmptyAccountsHelp'],
  instruments: ['mobileNoInstruments', 'mobileEmptyInstrumentsHelp'],
  cash: ['mobileNoCashBalances', 'mobileEmptyCashHelp'],
  transactions: ['mobileNoTransactions', 'mobileEmptyTransactionsHelp'],
} as const;
type GuidedRecords = {
  draft: GuideDraft;
  section: Editable;
  choosing: boolean;
  onOpenSection: () => void;
  onAdd: () => void;
  onSelect: (selection: { kind: 'accounts'; row: Account } | { kind: 'instruments'; row: Instrument }) => void;
};

export function Records({db,onEdit,savedTransactionId,onDismissSave,guide}:{db:Database;onEdit:(request:EditRequest)=>void;savedTransactionId?:string;onDismissSave:()=>void;guide?:GuidedRecords}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const theme=useTheme(),readOnly=replicaStatus(db).blocked;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [selected,setKind]=useState<Editable>('accounts'),[search,setSearch]=useState(''),[limit,setLimit]=useState(30);
  const kind = guide?.choosing ? guide.section : selected;
  const canChoose = !!guide?.choosing && (kind === 'accounts' || kind === 'instruments');
  const accounts=listRecords(db,'accounts'),instruments=listRecords(db,'instruments');
  const name=(id:string)=>accounts.find(a=>a.id===id)?.name??instruments.find(i=>i.id===id)?.name??id;
  const records = listRecords(db, kind);
  const empty = records.length === 0;
  const rows=records.slice().reverse().map(row=>{
    if('institution' in row)return {row,title:row.name,detail:`${row.institution} · ${appLanguage === "en" ? row.kind : appText(row.kind === "bank" ? "bank" : "broker")}${row.holdsCash ? " · " + appText("recordCashEnabled") : ""}`};
    if('assetType' in row)return {row,title:row.name,detail:`${appLanguage === "en" ? row.assetType : appText(({ stock: "assetStock", bond: "assetBond", etf: "assetEtf", fund: "assetFund", certificate: "assetCertificate", etc: "assetEtc", etn: "assetEtn" } as const)[row.assetType])} · ${appLanguage === "en" ? row.quotation : appText(row.quotation === "percentage" ? "quotationPercent" : "quotationPerUnit")}${row.isin?' · '+row.isin:''}`};
    if('balance' in row)return {row,title:name(row.accountId),detail:`${formatDate(appLanguage, row.date)} · ${formatExactDecimal(appLanguage, row.balance)} EUR`};
    return {row,title:name(row.instrumentId),detail:`${formatDate(appLanguage, row.date)} · ${appLanguage === "en" ? row.action : appText(({ buy:"tradeBuy", sell:"tradeSell", redemption:"tradeRedemption" } as const)[row.action])} ${formatExactDecimal(appLanguage, row.quantity)} · ${name(row.accountId)}`};
  }).filter(item=>JSON.stringify(item).toLowerCase().includes(search.toLowerCase()));
  const saved = kind === 'transactions' && !!savedTransactionId;
  const hiddenBySearch = saved && !!search && !rows.some(({row}) => 'id' in row && row.id === savedTransactionId);
  function changeSearch(value: string) {
    setSearch(value);
    onDismissSave();
  }
  function selection(row: RecordMap[Editable]) {
    if (!guide || !canChoose || readOnly) return;
    if ('assetType' in row) return { kind: 'instruments', row } as const;
    if ('institution' in row && (guide.draft.route === 'cash' ? row.holdsCash
      : row.kind === 'broker' && (!guide.draft.cash || row.holdsCash))) return { kind: 'accounts', row } as const;
  }
  function addLabel() {
    return `${appText("add")} ${kind==='cash'?appText("cashSnapshot"):kind==='transactions'?appText("transaction"):kind==='accounts'?appText("account_ca20728"):appText("instrument_2f342f5")}`;
  }
  const addAction = <PrimaryAction icon="plus" disabled={readOnly || (!!guide && !guide.choosing)}
    onPress={guide ? guide.choosing ? guide.onAdd : undefined : () => onEdit({ kind })}>{addLabel()}</PrimaryAction>;
  const addControl = guide?.choosing ? <WalkthroughHighlight>{addAction}</WalkthroughHighlight> : addAction;
  const [emptyTitle, emptyDescription] = emptyCopy[kind];
  return <Page scrollRef={scroll}>
    <View style={styles.row}>{(['accounts','instruments','cash','transactions'] as Editable[]).map(key => {
      const target = guide?.section === key && !guide.choosing;
      const disabled = !!guide && !target;
      const button = <Button key={key} mode={kind===key?'contained-tonal':'text'} disabled={disabled}
        onPress={disabled ? undefined : () => { setKind(key); setLimit(30); changeSearch(''); guide?.onOpenSection(); }}
        contentStyle={{minHeight:48}}>{appLabel(appText, labels[key])}</Button>;
      return target ? <WalkthroughHighlight key={key}>{button}</WalkthroughHighlight> : button;
    })}</View>
    {(!guide || canChoose) && (!empty || !!search) && <Searchbar style={{backgroundColor:theme.colors.surfaceVariant}} placeholder={appText("searchValue1", { value1: appLabel(appText, labels[kind]).toLowerCase() })} accessibilityLabel={appText("searchRecords")} clearAccessibilityLabel={appText("clearSearch")} value={search} onChangeText={changeSearch}/>}
    {!empty && addControl}
    {saved && <View onLayout={hiddenBySearch ? ({nativeEvent}) => {
      scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 16), animated: false });
    } : undefined}>
      <Notice tone="success" live>{hiddenBySearch ? appText("savedThisTransactionIsHiddenByTheSearch") : appText("savedTransaction")}</Notice>
      {hiddenBySearch && <View style={styles.actions}><Action onPress={()=>changeSearch('')}>{appText("clearSearch")}</Action></View>}
    </View>}
    {empty && <EmptyState title={appText(emptyTitle)} description={appText(emptyDescription)}>{addControl}</EmptyState>}
    {!empty && rows.length === 0 && <EmptyState title={appText("noRecordsMatchThisSearch")} description={appText("mobileRecordsSearchHelp")}>
      {!hiddenBySearch && <Action onPress={() => changeSearch('')}>{appText("clearSearch")}</Action>}
    </EmptyState>}
    {rows.length > 0 && <Text variant="titleLarge" accessibilityRole="header">{appLabel(appText, labels[kind])} · {rows.length}</Text>}
    {rows.slice(0,limit).map(({row,title,detail}) => {
      const candidate = selection(row);
      return <Row key={'id' in row?row.id:row.accountId+row.date} title={title} detail={detail} selectable={!guide}>
        {candidate && guide ? <WalkthroughHighlight><Action onPress={() => guide.onSelect(candidate)}
          label={appText('guideUseNamed', { name: title })}>{appText('guideUseRecord')}</Action></WalkthroughHighlight>
          : <Action disabled={!!guide} onPress={guide ? undefined : () => onEdit({kind,row})}>{appText("viewAndEdit")}</Action>}
      </Row>;
    })}
    {rows.length>limit&&(!guide||canChoose)&&<Action onPress={()=>setLimit(limit+30)}>{appText("showMoreRecords")}</Action>}
  </Page>;
}
