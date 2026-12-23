import { appLabel, formatDate, formatExactDecimal } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import {replicaStatus} from '@financial-life/sync/local';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, BackHandler, StyleSheet, View, useWindowDimensions, type ScrollView } from 'react-native';
import { Icon, Text, Searchbar, TouchableRipple, useTheme } from 'react-native-paper';
import { setStringAsync } from 'expo-clipboard';
import type { Database } from '@financial-life/data/database';
import { listRecords } from '@financial-life/data/portable/records';
import type { RecordMap } from '@financial-life/data/portable/records';
import { Page, Row, Action, PrimaryAction, styles, Notice, EmptyState } from '../components';
import type { Account, Instrument } from '@financial-life/domain/contracts';
import type { GuideDraft } from '../guide-draft';
import type { Form } from '../forms';
import { WalkthroughHighlight } from '../WalkthroughUI';
import { signal, space } from '../theme';
import { PriceHistory, type PriceRequest, type PriceResult } from './Prices';
import { Pensions } from './Pensions';
const recordTypes = {
  accounts: { label: 'Accounts', icon: 'bank-outline' },
  instruments: { label: 'Instruments', icon: 'chart-bar' },
  cash: { label: 'Cash', icon: 'wallet-outline' },
  transactions: { label: 'Transactions', icon: 'swap-horizontal' },
  pensions: { label: 'Pension funds', icon: 'piggy-bank-outline' },
  prices: { label: 'Prices', icon: 'tag-outline' },
} as const;
type RecordTab = keyof typeof recordTypes;
export type Editable = Exclude<RecordTab,'prices'|'pensions'>;
export type EditRequest={kind:Editable;row?:RecordMap[Editable];prefill?:Form};
const typeKeys = Object.keys(recordTypes) as RecordTab[];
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

export function Records({ db, onChanged, onPensionEditing, onEdit, savedTransactionId, onDismissSave, guide, priceResult, onOpenPrice, onPricingSettings }: {
  db: Database;
  onChanged: () => void;
  onPensionEditing: (editing:boolean)=>void;
  onEdit: (request: EditRequest) => void;
  savedTransactionId?: string;
  onDismissSave: () => void;
  guide?: GuidedRecords;
  priceResult?: PriceResult;
  onOpenPrice: (request: PriceRequest) => void;
  onPricingSettings: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const theme=useTheme(),readOnly=replicaStatus(db).blocked;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [selected,setKind]=useState<RecordTab>('accounts'),[search,setSearch]=useState(''),[limit,setLimit]=useState(30);
  const [selectorWidth, setSelectorWidth] = useState(0);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const { fontScale } = useWindowDimensions();
  const gap = space('2');
  const columns = selectorWidth ? Math.max(1, Math.floor((selectorWidth + gap) / (120 * fontScale + gap))) : 2;
  const typeRows = Array.from({ length: Math.ceil(typeKeys.length / columns) },
    (_, row) => typeKeys.slice(row * columns, (row + 1) * columns));
  const kind = guide?.choosing ? guide.section : selected;
  const kindLabel = appLabel(appText, recordTypes[kind].label);
  const compact = selectorWidth / fontScale < 280;
  const showTransactions = kind === 'transactions' && !guide;
  useEffect(() => {
    if (!selectorOpen || guide) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectorOpen(false);
      return true;
    });
    return () => back.remove();
  }, [selectorOpen, guide]);

  function changeSearch(value: string) {
    setSearch(value);
    onDismissSave();
  }
  function changeSection(section: RecordTab) {
    setKind(section);
    setSelectorOpen(false);
    setLimit(30);
    changeSearch('');
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function recordContents(kind: Editable) {
    const canChoose = !!guide?.choosing && (kind === 'accounts' || kind === 'instruments');
    const accounts=listRecords(db,'accounts'),instruments=listRecords(db,'instruments');
    const name=(id:string)=>accounts.find(a=>a.id===id)?.name??instruments.find(i=>i.id===id)?.name??id;
    const records = listRecords(db, kind);
    const empty = records.length === 0;
    const rows=records.slice().reverse().map(row=>{
      if('institution' in row)return {row,title:row.name,detail:`${row.institution} · ${appLanguage === "en" ? row.kind : appText(row.kind === "bank" ? "bank" : "broker")}${row.holdsCash ? " · " + appText("recordCashEnabled") : ""}`};
      if('assetType' in row)return {row,title:row.name,detail:`${appLanguage === "en" ? row.assetType : appText(({ stock: "assetStock", bond: "assetBond", etf: "assetEtf", fund: "assetFund", certificate: "assetCertificate", etc: "assetEtc", etn: "assetEtn" } as const)[row.assetType])} · ${appLanguage === "en" ? row.quotation : appText(row.quotation === "percentage" ? "quotationPercent" : "quotationPerUnit")}${row.isin?' · '+row.isin:''}`};
      if('balance' in row)return {row,title:name(row.accountId),detail:`${formatDate(appLanguage, row.date)} · ${formatExactDecimal(appLanguage, row.balance)} EUR`};
      const trade = {
        day: row.date,
        date: formatDate(appLanguage, row.date),
        action: appLanguage === "en" ? row.action : appText(({ buy:"tradeBuy", sell:"tradeSell", redemption:"tradeRedemption" } as const)[row.action]),
        quantity: formatExactDecimal(appLanguage, row.quantity),
        account: accounts.find(account => account.id === row.accountId)?.name ?? row.accountId,
        unit: appText(instruments.find(instrument => instrument.id === row.instrumentId)?.quotation === 'percentage' ? 'eurNominal' : 'units').trim(),
      };
      return {row,title:instruments.find(instrument => instrument.id === row.instrumentId)?.name ?? row.instrumentId,detail:`${trade.date} · ${trade.action} ${trade.quantity} · ${trade.account}`,trade};
    }).filter(({row,title,detail}) => JSON.stringify({row,title,detail}).toLowerCase().includes(search.toLowerCase()));
    const displayedRows = rows.slice(0, limit);
    const saved = kind === 'transactions' && !!savedTransactionId;
    const hiddenBySearch = saved && !!search && !rows.some(({row}) => 'id' in row && row.id === savedTransactionId);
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
    return <>
      {(!guide || canChoose) && (!empty || !!search) && <Searchbar style={{backgroundColor:theme.colors.surfaceVariant}} placeholder={appText("searchValue1", { value1: kindLabel.toLowerCase() })} accessibilityLabel={appText("searchRecords")} clearAccessibilityLabel={appText("clearSearch")} value={search} onChangeText={changeSearch}/>}
      {!empty && !showTransactions && addControl}
      {saved && <View onLayout={hiddenBySearch ? ({nativeEvent}) => {
        scroll.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 16), animated: false });
      } : undefined}>
        <Notice tone="success" live>{hiddenBySearch ? appText("savedThisTransactionIsHiddenByTheSearch") : appText("savedTransaction")}</Notice>
        {hiddenBySearch && <View style={styles.actions}><Action onPress={()=>changeSearch('')}>{appText("clearSearch")}</Action></View>}
      </View>}
      {empty && <EmptyState title={appText(emptyTitle)} description={appText(emptyDescription)}>{!showTransactions && addControl}</EmptyState>}
      {!empty && rows.length === 0 && <EmptyState title={appText("noRecordsMatchThisSearch")} description={appText("mobileRecordsSearchHelp")}>
        {!hiddenBySearch && <Action onPress={() => changeSearch('')}>{appText("clearSearch")}</Action>}
      </EmptyState>}
      {rows.length > 0 && (showTransactions ? <>
        <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }} accessibilityLiveRegion="polite">
          {appText(search ? 'mobileMatchingTransactionsShown' : 'mobileTransactionsShown', { shown: displayedRows.length, count: rows.length })}
        </Text>
        <View style={[recordStyles.ledger, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant }]}>
          {displayedRows.map(({ row, title, trade }, index) => {
            if (!trade || !('action' in row)) return null;
            const copyQuantity = async () => {
              const copied = await setStringAsync(row.quantity, { android: { isSensitive: true } }).catch(() => false);
              AccessibilityInfo.announceForAccessibility(appText(copied ? 'transactionQuantityCopied' : 'transactionQuantityCopyFailed'));
            };
            return <View key={row.id}>
              {rows[index - 1]?.trade?.day !== trade.day && (
                <Text selectable accessibilityRole="header" style={[styles.amountSmall, recordStyles.date, {
                  color: theme.colors.onSurfaceVariant, backgroundColor: theme.colors.surfaceVariant,
                  borderTopColor: theme.colors.outlineVariant, borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                }]}>{trade.date}</Text>
              )}
              <TouchableRipple accessibilityRole="button"
                accessibilityLabel={[title, trade.account, trade.date, trade.action, `${trade.quantity} ${trade.unit}`].join(', ')}
                accessibilityHint={appText('viewAndEdit')} onPress={() => onEdit({ kind: 'transactions', row })}
                onLongPress={copyQuantity}
                accessibilityActions={[{ name: 'copyQuantity', label: appText('copyTransactionQuantity') }]}
                onAccessibilityAction={event => {
                  if (event.nativeEvent.actionName === 'copyQuantity') void copyQuantity();
                }}
                style={[styles.touchTarget, recordStyles.trade, { borderTopColor: theme.colors.outlineVariant }]}>
                <View style={recordStyles.tradeContents}>
                  <View style={recordStyles.tradeDetails}>
                    <View style={recordStyles.tradeIdentity}>
                      <Text selectable variant="labelLarge">{title}</Text>
                      <Text selectable variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{trade.account}</Text>
                    </View>
                    <View style={[recordStyles.tradeValues, compact && recordStyles.tradeValuesWrapped]}>
                      <View style={recordStyles.tradeQuantity}>
                        <Text selectable style={styles.amount}>{trade.quantity}</Text>
                        <Text selectable variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{trade.unit}</Text>
                      </View>
                      <Text selectable variant="labelSmall" style={[recordStyles.tradeAction, { backgroundColor: theme.colors.surfaceVariant }]}>{trade.action}</Text>
                    </View>
                  </View>
                  <Icon source="chevron-right" size={18} color={theme.colors.onSurfaceVariant} />
                </View>
              </TouchableRipple>
            </View>;
          })}
        </View>
      </> : <Text variant="titleLarge" accessibilityRole="header">{kindLabel} · {rows.length}</Text>)}
      {!showTransactions && displayedRows.map(({row,title,detail,trade}) => {
        const candidate = selection(row);
        return <Row key={'id' in row?row.id:row.accountId+row.date} title={title} detail={trade ? undefined : detail}
          detailStyle={kind === 'cash' ? styles.amountSmall : undefined} selectable={!guide}>
          {trade && <Text selectable={!guide}>
            <Text style={styles.amountSmall}>{trade.date}</Text>{' · '}{trade.action}{' '}
            <Text selectable style={styles.amount}>{trade.quantity}</Text>{' · '}{trade.account}
          </Text>}
          {candidate && guide ? <WalkthroughHighlight><Action onPress={() => guide.onSelect(candidate)}
            label={appText('guideUseNamed', { name: title })}>{appText('guideUseRecord')}</Action></WalkthroughHighlight>
            : <Action disabled={!!guide} onPress={guide ? undefined : () => onEdit({kind,row})}>{appText("viewAndEdit")}</Action>}
        </Row>;
      })}
      {rows.length>limit&&(!guide||canChoose)&&<Action onPress={()=>setLimit(limit+30)}>{appText("showMoreRecords")}</Action>}
    </>;
  }
  return <Page scrollRef={scroll}>
    <View onLayout={({ nativeEvent }) => setSelectorWidth(nativeEvent.layout.width)} style={{ gap }}>
      {!guide && <>
        <View style={recordStyles.header}>
          <Text variant="headlineLarge" accessibilityRole="header">{appText('records')}</Text>
          {showTransactions && <PrimaryAction icon="plus" disabled={readOnly}
            onPress={() => onEdit({ kind: 'transactions' })}>{appText('entryAddTransaction')}</PrimaryAction>}
        </View>
        <TouchableRipple accessibilityRole="button"
          accessibilityLabel={appText('labelValue2', { label: appText('recordType'), value2: kindLabel })}
          accessibilityState={{ expanded: selectorOpen }} onPress={() => setSelectorOpen(open => !open)}
          style={[styles.touchTarget, recordStyles.selector, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outline }]}>
          <View style={recordStyles.selectorContents}>
            <Icon source={recordTypes[kind].icon} size={20} color={theme.colors.onSurface} />
            <Text variant="labelLarge" style={styles.grow}>{kindLabel}</Text>
            <Icon source={selectorOpen ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.onSurfaceVariant} />
          </View>
        </TouchableRipple>
      </>}
      {(guide || selectorOpen) && <View accessibilityRole="tablist" accessibilityLabel={appText('recordType')} style={{ gap }}>
      {typeRows.map(row => <View key={row[0]} style={{ flexDirection: 'row', gap }}>
        {row.map(key => {
          const target = guide?.section === key && !guide.choosing;
          const disabled = !!guide && !target;
          const active = kind === key;
          const color = active ? theme.colors.onPrimaryContainer : theme.colors.onSurface;
          const label = appLabel(appText, recordTypes[key].label);
          return <TouchableRipple key={key} accessibilityRole="tab" accessibilityLabel={label}
            accessibilityState={{ selected: active, disabled }} disabled={disabled}
            onPress={disabled ? undefined : () => {
              changeSection(key);
              guide?.onOpenSection();
            }}
            style={[styles.touchTarget, {
              flex: 1, justifyContent: 'center',
              borderRadius: signal.controlRadius, borderWidth: target ? 2 : 1,
              borderColor: target ? theme.colors.primary : active ? theme.colors.primaryContainer : theme.colors.outline,
              backgroundColor: active ? theme.colors.primaryContainer : theme.colors.surface,
              opacity: disabled ? 0.55 : 1,
            }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap, padding: gap }}>
              <Icon source={recordTypes[key].icon} size={18} color={color}/>
              <Text variant="labelLarge" style={{ color, flexShrink: 1, textAlign: 'center' }}>{label}</Text>
            </View>
          </TouchableRipple>;
        })}
      </View>)}
      </View>}
    </View>
    {kind === 'pensions' ? <Pensions db={db} onChanged={onChanged} onEditing={onPensionEditing} readOnly={readOnly}
      onNavigate={()=>scroll.current?.scrollTo({y:0,animated:false})}/> : kind === 'prices' ? <PriceHistory db={db} result={priceResult} onOpen={onOpenPrice}
      onPricingSettings={onPricingSettings} onOpenInstruments={() => changeSection('instruments')} /> : recordContents(kind)}
  </Page>;
}

const recordStyles = StyleSheet.create({
  header: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: space('2') },
  selector: { borderWidth: 1, borderRadius: signal.controlRadius, justifyContent: 'center' },
  selectorContents: { flexDirection: 'row', alignItems: 'center', padding: space('3'), gap: space('2') },
  ledger: { borderWidth: 1, borderRadius: signal.panelRadius, overflow: 'hidden' },
  date: { paddingHorizontal: space('3'), paddingVertical: space('2') },
  trade: { borderTopWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  tradeContents: { flexDirection: 'row', alignItems: 'center', gap: space('1'), padding: space('3') },
  tradeDetails: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space('2') },
  tradeIdentity: { flexGrow: 1, flexBasis: '45%' },
  tradeValues: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 1, gap: space('2') },
  tradeValuesWrapped: { flexBasis: '100%', justifyContent: 'flex-start' },
  tradeQuantity: { flexShrink: 1, alignItems: 'flex-end' },
  tradeAction: { paddingHorizontal: space('2'), paddingVertical: space('1'), borderRadius: signal.controlRadius, textTransform: 'capitalize' },
});
