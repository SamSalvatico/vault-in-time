import { appLabel, formatDate, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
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
import { Page, Section, Notice, Field, SearchChoice, PrimaryAction, styles, ErrorMessage } from '../components';
import { historyStart, type HistoryPeriod } from '../overview-data';
import { AllocationChart, HistoryChart } from '../OverviewCharts';
import { PortfolioDetails, type PortfolioActions } from './PortfolioDetails';
import { signal, space } from '../theme';

const summaryMoney = (language: import("@financial-life/i18n").AppLanguage, value: string | null) => formatMoney(language, value).replace(' EUR', '\u00a0EUR');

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
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value, appLanguage === "it" ? "Sconosciuto" : "Unknown");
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
      <Button mode="outlined" icon="calendar-outline" onPress={() => setDateOpen(!dateOpen)} accessibilityLabel={appText("valuationDateDateChangeDate", { date: formatDate(appLanguage, date) })} accessibilityState={{ expanded: dateOpen }} contentStyle={{ minHeight: 48 }}>{formatDate(appLanguage, date)}</Button>
      <IconButton
        icon={syncBlocked ? 'sync-alert' : 'sync'}
        iconColor={syncBlocked ? theme.colors.error : theme.colors.onSurfaceVariant}
        accessibilityLabel={syncBlocked ? appText("googleDriveSyncNeedsAttention") : appText("openGoogleDriveSync")}
        onPress={onOpenSync}
        style={{ width: 48, height: 48, margin: 0 }}
      />
    </View>
    {dateOpen && <Field label={appText("valuationDateYyyyMmDd")} value={date} onChange={setDate} date="required" />}
  </View>;
  if (samplePortfolioEnabled && sampleOpen) return <SamplePortfolio onExit={() => setSampleOpen(false)} />;
  const sampleAction = samplePortfolioEnabled && <Button mode="outlined" onPress={() => setSampleOpen(true)} contentStyle={{ minHeight: 48 }}>{appText("trySamplePortfolio")}</Button>;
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
      <Section title={appText("noPortfolioRecordsYet")}>
        {setupOpen ? <>
          {accounts.length > 0 && <SearchChoice label={appText("setupAccount")} value={account?.id ?? ''}
            options={accounts.map(row => ({ value: row.id, label: row.name }))} onChange={onSelectAccount}/>}
          {account && !accountTracked && <Notice tone="warning">{appText("chooseAValuationDateWithinThisAccountS")}</Notice>}
          {accountTracked && account.holdsCash && <PrimaryAction disabled={syncBlocked}
            onPress={() => actions.onAddCash(account.id, date)}>{appText("recordCashBalance")}</PrimaryAction>}
          {accountTracked && <Button mode={account.holdsCash ? 'outlined' : 'contained'} disabled={syncBlocked}
            onPress={() => onAddPurchase(account.id, date)} contentStyle={styles.touchTarget}
            buttonColor={account.holdsCash ? undefined : theme.colors.primaryContainer}
            textColor={account.holdsCash ? undefined : theme.colors.onPrimaryContainer}>{appText("recordInvestmentPurchase")}</Button>}
          <Button mode={accounts.length ? 'outlined' : 'contained'} disabled={syncBlocked}
            onPress={onCreateAccount} contentStyle={styles.touchTarget}
            buttonColor={accounts.length ? undefined : theme.colors.primaryContainer}
            textColor={accounts.length ? undefined : theme.colors.onPrimaryContainer}>{appText("createAccount")}</Button>
          <Button onPress={() => setSetupOpen(false)} contentStyle={{ minHeight: 48 }}>{appText("backToStartOptions")}</Button>
        </> : <>
          <Notice>{appText("startWithOneBankOrBrokerOrOpen")}</Notice>
          <PrimaryAction disabled={syncBlocked} onPress={() => setSetupOpen(true)}>{appText("startWithMyData")}</PrimaryAction>
          {sampleAction}
          <Button mode="outlined" onPress={onRestoreBackup} contentStyle={{ minHeight: 48 }}>{appText("restoreABackup")}</Button>
          <Button mode="outlined" onPress={onOpenSync} contentStyle={{ minHeight: 48 }}>{appText("connectAnotherDevice")}</Button>
          <Button onPress={onOpenRecords} contentStyle={{ minHeight: 48 }}>{appText("openRecords")}</Button>
        </>}
      </Section>
    </Page>;
  }
  if (state === 'before-history' && firstRecordedDate) {
    const latest = today();
    return <Page>
      {dateControls}
      <Section title={appText("noRecordsForThisDate")}>
        <Notice>{appText("theSelectedValuationDateIsDateYourValuation", { date: formatDate(appLanguage, date), firstRecordedDate: formatDate(appLanguage, firstRecordedDate) })}</Notice>
        <Button mode="outlined" onPress={() => {
          setDate(latest < firstRecordedDate ? firstRecordedDate : latest);
          setDateOpen(false);
        }} contentStyle={{ minHeight: 48 }}>
          {latest < firstRecordedDate ? appText("useFirstValuationDate") : appText("returnToLatestValuation")}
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
    <View style={[styles.panel, { backgroundColor: signal.graphite, padding: space('5'), gap: space('3') }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text variant="titleMedium" accessibilityRole="header" style={{ flex: 1, color: signal.onGraphite }}>{appText("trackedFinancialAssets")}</Text>
        <Image source={require('../../assets/brand/vault-in-time-symbol-white.png')} accessible={false} resizeMode="contain" style={{ width: 32, height: 32 }} />
      </View>
      <View style={{ gap: 4 }}>
        {incomplete && <>
          <Text accessibilityRole="alert" style={{ color: signal.warningOnGraphite }}>{appText("valuationIncomplete")}</Text>
          <Text style={{ color: signal.navigationText }}>{appText("knownSubtotal")}</Text>
        </>}
        <Text selectable variant="headlineLarge" style={[styles.amount, { color: signal.yellow }]}>{summaryMoney(appLanguage, incomplete ? report.knownSubtotal : report.total)}</Text>
      </View>
      <Divider style={{ backgroundColor: signal.onGraphite, opacity: 0.15 }} />
      <View style={{ gap: 8 }}>
        {([['Cash', report.cashValue], ['Investments', report.investmentValue]] as const).map(([label, value]) => (
          <View key={label} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <Text variant="bodyMedium" style={{ color: signal.navigationText }}>{label}</Text>
            <Text selectable variant="titleSmall" style={[styles.amount, { color: signal.onGraphite }]}>{summaryMoney(appLanguage, value)}</Text>
          </View>
        ))}
      </View>
    </View>
    {incomplete && <Button mode="outlined" onPress={() => setDetails({})} contentStyle={{ minHeight: 48 }}>{appText("reviewMissingDataLength", { length: (report.missing.length ?? "") })}</Button>}
    <Notice>{appText("valuesUseObservationsDatedOnOrBeforeDate", { date: formatDate(appLanguage, date) })}</Notice>
    {sampleAction}
    {groups.length > 0 && <Section title={appText("allocationByExposure")}>
      <AllocationChart groups={groups} complete={report.complete} onSelect={exposure => setDetails({ exposure })} />
    </Section>}
    {points.length > 0 && <Section title={appText("assetsOverTime")}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['1M', '3M', '6M', '1Y', 'All'] as const).map(value => <Button key={value} compact mode={period === value ? 'contained-tonal' : 'outlined'} onPress={() => setPeriod(value)} accessibilityLabel={appText("showValue1", { value1: value === 'All' ? 'all recorded history' : value + ' history' })} accessibilityState={{ selected: period === value }} contentStyle={{ minHeight: 48 }} style={{ minWidth: 48 }}>{value}</Button>)}
      </View>
      <View style={[styles.panel, { padding: space('4'), backgroundColor: theme.colors.surface }]}>
        <HistoryChart key={period + date} points={points} />
      </View>
    </Section>}
    <View style={{ gap: 4, marginTop: 12 }}>
      <Text variant="titleMedium">{appText("unrealizedProfitLoss")}</Text>
      <Text selectable variant="headlineSmall" style={styles.amount}>{money(report.unrealizedProfitLoss)}</Text>
      <Notice>{appText("remainingHoldingsExcludesIncomeSaleFeesAndTaxes")}</Notice>
    </View>
    <Button mode="outlined" icon="format-list-bulleted" onPress={() => setDetails({})} contentStyle={{ minHeight: 48 }}>{appText("portfolioDetails")}</Button>
  </Page>;
}

function SamplePortfolio({ onExit }: { onExit: () => void }) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const { date, accountName, total, cash, investment } = samplePortfolio;
  return <Page>
    <Text variant="headlineSmall" accessibilityRole="header">{appText("samplePortfolio")}</Text>
    <Notice>{appText("thisValuationUsesFictionalRecords")}</Notice>
    <Button mode="outlined" onPress={onExit} contentStyle={{ minHeight: 48 }}>{appText("exitSample")}</Button>
    <Section title={appText("sampleValuation")}>
      <Text>{appText("valuationDateValue1", { value1: displayDate(date) })}</Text>
      <Text>{appLabel(appText, accountName)}</Text>
      <Text variant="labelLarge">{appText("totalValue")}</Text>
      <Text selectable variant="headlineLarge" style={styles.amount}>{summaryMoney(appLanguage, total)}</Text>
    </Section>
    <Divider />
    <Section title={appText("cash")}>
      <Text selectable variant="titleMedium" style={styles.amount}>{summaryMoney(appLanguage, cash.balance)}</Text>
      <Notice>{appText("snapshotValue1", { value1: displayDate(cash.date) })}</Notice>
    </Section>
    <Section title={appText("investments")}>
      <Text selectable variant="titleMedium" style={styles.amount}>{summaryMoney(appLanguage, investment.value)}</Text>
      <Text>{appText("nameQuantityUnitsAtValue3Each", { name: appLabel(appText, investment.name), quantity: investment.quantity, value3: summaryMoney(appLanguage, investment.quote) })}</Text>
      <Notice>{appText("priceValue1", { value1: displayDate(investment.priceDate) })}</Notice>
    </Section>
  </Page>;
}
