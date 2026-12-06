import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Image, View } from 'react-native';
import { Text, Button, Divider, IconButton, useTheme } from 'react-native-paper';
import type { Database } from '@financial-life/data/database';
import { listRecords } from '@financial-life/data/portable/records';
import { portfolioOverviewAt, wealthSeries } from '@financial-life/data/portable/reports';
import { allocationGroups } from '@financial-life/domain/allocation';
import { displayDate } from '@financial-life/domain/input';
import { samplePortfolio } from '@financial-life/domain/sample-portfolio';
import { today } from '../storage';
import { Page, Section, Notice, Field, SearchChoice, money, styles, ErrorMessage } from '../components';
import { historyStart, type HistoryPeriod } from '../overview-data';
import { AllocationChart, HistoryChart } from '../OverviewCharts';
import { PortfolioDetails, type PortfolioActions } from './PortfolioDetails';
import { signal } from '../theme';

const summaryMoney = (value: string | null) => money(value).replace(' EUR', '\u00a0EUR');

export function Overview({
  db, revision, active, syncBlocked, samplePortfolioEnabled, setupAccountId, onSelectAccount, onCreateAccount,
  onAddPurchase, onRestoreBackup, onOpenSync, onOpenRecords, ...actions
}: PortfolioActions & {
  db: Database;
  revision: number;
  active: boolean;
  syncBlocked: boolean;
  samplePortfolioEnabled: boolean;
  setupAccountId: string;
  onSelectAccount: (id: string) => void;
  onCreateAccount: () => void;
  onAddPurchase: (accountId: string, date: string) => void;
  onRestoreBackup: () => void;
  onOpenSync: () => void;
  onOpenRecords: () => void;
}) {
  const [date, setDate] = useState(today()), [dateOpen, setDateOpen] = useState(false);
  const [period, setPeriod] = useState<HistoryPeriod>('3M');
  const [details, setDetails] = useState<{ exposure?: string } | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);
  const theme = useTheme();
  const data = useMemo(() => {
    try {
      const overview = portfolioOverviewAt(db, date);
      const from = historyStart(date, period, overview.firstRecordedDate);
      const points = from ? wealthSeries(db, from, date, { includeCash: true }) : [];
      return { overview, points };
    } catch (error) { return { error: ErrorMessage(error) }; }
  }, [db, date, period, revision]);
  useEffect(() => {
    if (!active) {
      setSampleOpen(false);
      return;
    }
    if (!sampleOpen && !details && !(setupOpen && data.overview?.state === 'setup')) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sampleOpen) setSampleOpen(false);
      else if (details) setDetails(null);
      else setSetupOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [active, details, sampleOpen, setupOpen, data.overview?.state]);
  // Keep the date field mounted while the user types an incomplete date.
  const dateControls = <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
      <Button mode="outlined" icon="calendar-outline" onPress={() => setDateOpen(!dateOpen)} accessibilityLabel={`Valuation date ${date}. Change date`} accessibilityState={{ expanded: dateOpen }} contentStyle={{ minHeight: 48 }}>{date}</Button>
      <IconButton
        icon={syncBlocked ? 'sync-alert' : 'sync'}
        iconColor={syncBlocked ? theme.colors.error : theme.colors.onSurfaceVariant}
        accessibilityLabel={syncBlocked ? 'Google Drive sync needs attention' : 'Open Google Drive sync'}
        onPress={onOpenSync}
        style={{ width: 48, height: 48, margin: 0 }}
      />
    </View>
    {dateOpen && <Field label="Valuation date (YYYY-MM-DD)" value={date} onChange={setDate} date="required" />}
  </View>;
  if (samplePortfolioEnabled && sampleOpen) return <SamplePortfolio onExit={() => setSampleOpen(false)} />;
  const sampleAction = samplePortfolioEnabled && <Button mode="outlined" onPress={() => setSampleOpen(true)} contentStyle={{ minHeight: 48 }}>Try sample portfolio</Button>;
  if (!data.overview) return <Page>{dateControls}<Notice error>{data.error}</Notice>{sampleAction}</Page>;
  const { points, overview: { report, state, firstRecordedDate } } = data;
  if (state === 'setup') {
    const accounts = listRecords(db, 'accounts');
    const account = accounts.find(row => row.id === setupAccountId) ?? (accounts.length === 1 ? accounts[0] : undefined);
    const accountTracked = account &&
      (!account.trackingStart || account.trackingStart <= date) &&
      (!account.trackingEnd || account.trackingEnd >= date);
    return <Page>
      {dateControls}
      <Section title="No portfolio records yet">
        {setupOpen ? <>
          {accounts.length > 0 && <SearchChoice label="Setup account" value={account?.id ?? ''}
            options={accounts.map(row => ({ value: row.id, label: row.name }))} onChange={onSelectAccount}/>}
          {account && !accountTracked && <Notice>Choose a valuation date within this account’s tracking period.</Notice>}
          {accountTracked && account.holdsCash && <Button mode="contained" disabled={syncBlocked}
            onPress={() => actions.onAddCash(account.id, date)} contentStyle={{ minHeight: 48 }}>Record cash balance</Button>}
          {accountTracked && <Button mode={account.holdsCash ? 'outlined' : 'contained'} disabled={syncBlocked}
            onPress={() => onAddPurchase(account.id, date)} contentStyle={{ minHeight: 48 }}>Record investment purchase</Button>}
          <Button mode={accounts.length ? 'outlined' : 'contained'} disabled={syncBlocked}
            onPress={onCreateAccount} contentStyle={{ minHeight: 48 }}>Create account</Button>
          <Button onPress={() => setSetupOpen(false)} contentStyle={{ minHeight: 48 }}>Back to start options</Button>
        </> : <>
          <Notice>Start with one bank or broker, or open a portfolio you already have.</Notice>
          <Button mode="contained" disabled={syncBlocked} onPress={() => setSetupOpen(true)} contentStyle={{ minHeight: 48 }}>Start with my data</Button>
          {sampleAction}
          <Button mode="outlined" onPress={onRestoreBackup} contentStyle={{ minHeight: 48 }}>Restore a backup</Button>
          <Button mode="outlined" onPress={onOpenSync} contentStyle={{ minHeight: 48 }}>Connect another device</Button>
          <Button onPress={onOpenRecords} contentStyle={{ minHeight: 48 }}>Open Records</Button>
        </>}
      </Section>
    </Page>;
  }
  if (state === 'before-history' && firstRecordedDate) {
    const latest = today();
    return <Page>
      {dateControls}
      <Section title="No records for this date">
        <Notice>The selected valuation date is {date}. Your valuation history starts on {firstRecordedDate}.</Notice>
        <Button mode="outlined" onPress={() => {
          setDate(latest < firstRecordedDate ? firstRecordedDate : latest);
          setDateOpen(false);
        }} contentStyle={{ minHeight: 48 }}>
          {latest < firstRecordedDate ? 'Use first valuation date' : 'Return to latest valuation'}
        </Button>
        {sampleAction}
      </Section>
    </Page>;
  }
  if (details) return <PortfolioDetails key={details.exposure ?? 'all'} report={report} syncBlocked={syncBlocked} exposure={details.exposure} onClearFilter={() => setDetails({})} onBack={() => setDetails(null)} {...actions} />;
  const groups = allocationGroups(report, 'exposure');
  const incomplete = state === 'incomplete';
  return <Page>
    {dateControls}
    <View style={{ backgroundColor: signal.graphite, padding: 20, borderRadius: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text variant="titleMedium" accessibilityRole="header" style={{ flex: 1, color: '#FFFFFF' }}>Tracked financial assets</Text>
        <Image source={require('../../assets/brand/vault-in-time-symbol-white.png')} accessible={false} resizeMode="contain" style={{ width: 32, height: 32 }} />
      </View>
      <View style={{ gap: 4 }}>
        {incomplete && <>
          <Text accessibilityRole="alert" style={{ color: '#FFFFFF' }}>Valuation incomplete</Text>
          <Text style={{ color: signal.navigationText }}>Known subtotal</Text>
        </>}
        <Text selectable variant="headlineLarge" style={[styles.amount, { color: '#FFFFFF', fontWeight: '700' }]}>{summaryMoney(incomplete ? report.knownSubtotal : report.total)}</Text>
      </View>
      <Divider style={{ backgroundColor: '#FFFFFF26' }} />
      <View style={{ gap: 8 }}>
        {([['Cash', report.cashValue], ['Investments', report.investmentValue]] as const).map(([label, value]) => (
          <View key={label} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <Text variant="bodyMedium" style={{ color: signal.navigationText }}>{label}</Text>
            <Text selectable variant="titleSmall" style={[styles.amount, { color: '#FFFFFF' }]}>{summaryMoney(value)}</Text>
          </View>
        ))}
      </View>
    </View>
    {incomplete && <Button mode="outlined" onPress={() => setDetails({})} contentStyle={{ minHeight: 48 }}>
      Review missing data ({report.missing.length})
    </Button>}
    <Notice>Values use observations dated on or before {date}.</Notice>
    {sampleAction}
    {groups.length > 0 && <Section title="Allocation by exposure">
      <AllocationChart groups={groups} complete={report.complete} onSelect={exposure => setDetails({ exposure })} />
    </Section>}
    {points.length > 0 && <Section title="Assets over time">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['1M', '3M', '6M', '1Y', 'All'] as const).map(value => <Button key={value} compact mode={period === value ? 'contained-tonal' : 'outlined'} onPress={() => setPeriod(value)} accessibilityLabel={`Show ${value === 'All' ? 'all recorded history' : value + ' history'}`} accessibilityState={{ selected: period === value }} contentStyle={{ minHeight: 48 }} style={{ minWidth: 48 }}>{value}</Button>)}
      </View>
      <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.colors.surface }}>
        <HistoryChart key={period + date} points={points} />
      </View>
    </Section>}
    <View style={{ gap: 4, marginTop: 12 }}>
      <Text variant="titleMedium">Unrealized profit/loss</Text>
      <Text selectable variant="headlineSmall" style={styles.amount}>{money(report.unrealizedProfitLoss)}</Text>
      <Notice>Remaining holdings · Excludes income, sale fees, and taxes.</Notice>
    </View>
    <Button mode="outlined" icon="format-list-bulleted" onPress={() => setDetails({})} contentStyle={{ minHeight: 48 }}>Portfolio details</Button>
  </Page>;
}

function SamplePortfolio({ onExit }: { onExit: () => void }) {
  const { date, accountName, total, cash, investment } = samplePortfolio;
  return <Page>
    <Text variant="headlineSmall" accessibilityRole="header">Sample portfolio</Text>
    <Notice>This valuation uses fictional records.</Notice>
    <Button mode="outlined" onPress={onExit} contentStyle={{ minHeight: 48 }}>Exit sample</Button>
    <Section title="Sample valuation">
      <Text>Valuation date {displayDate(date)}</Text>
      <Text>{accountName}</Text>
      <Text variant="labelLarge">Total value</Text>
      <Text selectable variant="headlineLarge" style={styles.amount}>{summaryMoney(total)}</Text>
    </Section>
    <Divider />
    <Section title="Cash">
      <Text selectable variant="titleMedium" style={styles.amount}>{summaryMoney(cash.balance)}</Text>
      <Notice>Snapshot {displayDate(cash.date)}</Notice>
    </Section>
    <Section title="Investments">
      <Text selectable variant="titleMedium" style={styles.amount}>{summaryMoney(investment.value)}</Text>
      <Text>{investment.name} · {investment.quantity} units at {summaryMoney(investment.quote)} each</Text>
      <Notice>Price {displayDate(investment.priceDate)}</Notice>
    </Section>
  </Page>;
}
