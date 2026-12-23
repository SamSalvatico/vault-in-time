import { formatDate, formatMoney } from "@financial-life/i18n";
import { AppLanguageControl, useAppLanguage } from "../AppLanguage";
import { useEffect, useMemo, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { Text, Button, Divider, IconButton, useTheme } from 'react-native-paper';
import type { Database } from '@financial-life/data/database';
import { portfolioOverviewAt, wealthSeries } from '@financial-life/data/portable/reports';
import { valuationUpdateGroups } from '@financial-life/domain/valuation-updates';
import { allocationGroups } from '@financial-life/domain/allocation';
import { today } from '../storage';
import { confirm, Page, Section, Notice, Field, PrimaryAction, styles, ErrorMessage, EmptyState } from '../components';
import { canStartGuide, readGuideDraft } from '../guide-draft';
import { listPensions, pensionPreferences, setPensionPreference } from '@financial-life/data/portable/pensions';
import { PensionSummary, PensionSwitch } from './Pensions';
import { historyStart, type HistoryPeriod } from '../overview-data';
import { AllocationMix, AllocationRows, HistoryChart } from '../OverviewCharts';
import { PortfolioDetails, type PortfolioActions } from './PortfolioDetails';
import { SetupRecoveryActions } from './Welcome';
import { signal, space } from '../theme';
import type { GuidePreview } from '../guide-portfolio';
import { WalkthroughAction, WalkthroughHighlight } from '../WalkthroughUI';

type OverviewWalkthrough = {
  preview?: GuidePreview;
  reviewing: boolean;
  onKeep: () => void;
  onDelete: () => void;
  onAddCash: () => void;
};

const historyPeriods = [
  { value: '1M', count: 1, unit: 'month' },
  { value: '3M', count: 3, unit: 'month' },
  { value: '6M', count: 6, unit: 'month' },
  { value: '1Y', count: 1, unit: 'year' },
  { value: 'All' },
] as const;

export function Overview({
  db, revision, active, syncBlocked, date, onDateChange,
  onOpenGuide, onRestoreBackup, onOpenSync, onUpdateValues, walkthrough, ...actions
}: PortfolioActions & {
  db: Database;
  revision: number;
  active: boolean;
  syncBlocked: boolean;
  date: string;
  onDateChange: (date: string) => void;
  onUpdateValues: (date: string) => void;
  onOpenGuide: () => void;
  walkthrough?: OverviewWalkthrough;
  onRestoreBackup: () => void;
  onOpenSync: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value, appLanguage === "it" ? "Sconosciuto" : "Unknown");
  const [dateOpen, setDateOpen] = useState(false);
  const [period, setPeriod] = useState<HistoryPeriod>('3M');
  const [historyDetailsOpen, setHistoryDetailsOpen] = useState(false);
  const [details, setDetails] = useState<{ exposure?: string } | null>(null);
  const theme = useTheme();
  const [preferences, setPreferences] = useState(()=>pensionPreferences(db));
  function toggle(screen: 'overview'|'reports', enabled:boolean){
    setPensionPreference(db,screen,enabled);
    setPreferences(previous=>({...previous,[screen]:enabled}));
  }
  const data = useMemo(() => {
    try {
      const funds = listPensions(db);
      const overview = portfolioOverviewAt(db, date, preferences.overview);
      const analysis = preferences.overview === preferences.reports ? overview : portfolioOverviewAt(db, date, preferences.reports);
      const from = historyStart(date, period, analysis.firstRecordedDate);
      const points = from ? wealthSeries(db, from, date, { includeCash: true, includePensions: preferences.reports }) : [];
      return { overview, analysis, funds, points };
    } catch (error) { return { error: ErrorMessage(error) }; }
  }, [db, date, period, revision, preferences]);
  useEffect(() => {
    if (!active || !details) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setDetails(null);
      return true;
    });
    return () => subscription.remove();
  }, [active, details]);
  const title = <Text variant="headlineLarge" accessibilityRole="header">{appText('overview')}</Text>;
  // Keep the date field mounted while the user types an incomplete date.
  const dateControls = <View style={{ gap: space('2') }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: space('2') }}>
      {title}
      <View style={[styles.row, { marginLeft: 'auto', justifyContent: 'flex-end' }]}>
        <Button mode="outlined" icon="calendar-outline" compact onPress={() => setDateOpen(!dateOpen)}
          accessibilityLabel={appText("valuationDateDateChangeDate", { date: formatDate(appLanguage, date) })} accessibilityState={{ expanded: dateOpen }}
          labelStyle={{ fontFamily: signal.figureFont }} contentStyle={styles.touchTarget}>{formatDate(appLanguage, date)}</Button>
        <IconButton
          icon={syncBlocked ? 'sync-alert' : 'sync'}
          iconColor={syncBlocked ? theme.colors.error : theme.colors.onSurfaceVariant}
          accessibilityLabel={syncBlocked ? appText("googleDriveSyncNeedsAttention") : appText("openGoogleDriveSync")}
          onPress={onOpenSync}
          style={{ width: 48, height: 48, margin: 0 }}
        />
      </View>
    </View>
    {dateOpen && <Field label={appText("valuationDateYyyyMmDd")} value={date} onChange={onDateChange} date="required" />}
  </View>;
  if (walkthrough?.reviewing) {
    const preview = walkthrough.preview;
    return <Page><Section title={appText('preview')}>
      {preview && <>
        <Notice>{appText('guidePreviewHint')}</Notice>
        <Text variant="titleMedium">{preview.accountName}</Text>
        <Text>{appText('valuationDate')} {formatDate(appLanguage, preview.date)}</Text>
        <Text variant="labelLarge">{appText('guideRunValue')}</Text>
        <Text style={styles.amountLarge}>{money(preview.runValue)}</Text>
        {preview.purchaseDate && <View>
          <Text variant="labelLarge">{appText('investments')} · {money(preview.report.investmentValue)}</Text>
          <Text>{appText('guidePurchaseSource', { date: formatDate(appLanguage, preview.purchaseDate) })}</Text>
          {preview.report.holdings[0]?.priceDate && <Text>{appText('guidePriceSource', { date: formatDate(appLanguage, preview.report.holdings[0].priceDate) })}</Text>}
        </View>}
        {preview.cashDate && <View>
          <Text variant="labelLarge">{appText('cash')} · {money(preview.report.cashValue)}</Text>
          <Text>{appText('guideCashSource', { date: formatDate(appLanguage, preview.cashDate) })}</Text>
        </View>}
        {preview.liveValue !== undefined && <View>
          <Text variant="labelLarge">{appText(preview.liveIncomplete ? 'guideLiveSubtotal' : 'guideLiveValue')}</Text>
          <Text style={styles.amount}>{money(preview.liveValue)}</Text>
        </View>}
        {preview.cashMissing && <Notice tone="warning" live>{appText('guideCashMissing')}</Notice>}
        <WalkthroughHighlight><WalkthroughAction mode="primary" onPress={walkthrough.onKeep} disabled={syncBlocked}>{appText('guideKeep')}</WalkthroughAction></WalkthroughHighlight>
        {preview.cashMissing && <WalkthroughAction onPress={walkthrough.onAddCash} disabled={syncBlocked}>{appText('guideAddCash')}</WalkthroughAction>}
      </>}
      <WalkthroughAction onPress={() => confirm(appText, appText('guideDelete'), appText('guideDeletePrompt'), walkthrough.onDelete, true)}>{appText('guideDelete')}</WalkthroughAction>
    </Section></Page>;
  }
  if (walkthrough) return <Page>
    <View style={{ opacity: 0.55 }}>
      <Text variant="titleLarge" accessibilityRole="header">{appText(data.overview?.state === 'setup' ? 'noPortfolioRecordsYet' : 'trackedFinancialAssets')}</Text>
      {data.overview?.state !== 'setup' && data.overview && <Text style={styles.amountLarge}>{money(data.overview.report.total)}</Text>}
    </View>
  </Page>;
  const draft = readGuideDraft(db);
  const continueGuide = draft && <PrimaryAction onPress={onOpenGuide}>{appText("mobileContinueSetup")}</PrimaryAction>;
  if (!data.overview) return <Page>{dateControls}{continueGuide}<Notice error>{data.error}</Notice></Page>;
  const { points, overview: { report, state, firstRecordedDate } } = data;
  const {funds, analysis} = data;
  const pensionSummary = funds.length > 0 && <PensionSummary funds={funds} date={date} included={preferences.overview} toggle={v=>toggle("overview",v)}/>;
  const reportOptions = funds.length > 0 && <Section title={appText("reports")}>
    <PensionSwitch included={preferences.reports} toggle={v=>toggle("reports",v)}/>
    {analysis.report.pensions?.map(row=><Text key={row.id}>{row.name} · {formatDate(appLanguage,row.date)} · {money(row.value)}</Text>)}
  </Section>;
  const standalone = funds.length > 0 && <>
    {pensionSummary}
    {funds.some(f=>!f.closedOn)&&<PrimaryAction onPress={()=>onUpdateValues(date)}>{appText("updateValues")}</PrimaryAction>}
    {reportOptions}
    {!!points.length&&<Section title={appText("assetsOverTime")}>
      <HistoryChart key={date} points={points} detailsOpen/>
      <AllocationRows groups={allocationGroups(analysis.report,"exposure")} onSelect={exposure=>setDetails({exposure})}/>
    </Section>}
  </>;
  if (state === 'setup' && funds.length) return <Page>{dateControls}{standalone}</Page>;
  if (state === 'setup') {
    const canStart = canStartGuide(db);
    return <Page>
      {canStart ? title : dateControls}
      <EmptyState title={appText("noPortfolioRecordsYet")} afterTitle={<AppLanguageControl/>}
        description={appText("mobileOverviewEmptyHelp")}>
        {(draft || canStart) && <PrimaryAction icon="compass-outline" onPress={onOpenGuide}>
          {appText(draft ? "mobileContinueSetup" : "guideGetStarted")}
        </PrimaryAction>}
      </EmptyState>
      <SetupRecoveryActions onRestoreBackup={onRestoreBackup} onOpenSync={onOpenSync}/>
    </Page>;
  }
  if (state === 'before-history' && firstRecordedDate) {
    const latest = today();
    return <Page>
      {dateControls}
      <Section title={appText("noRecordsForThisDate")}>
        <Notice>{appText("theSelectedValuationDateIsDateYourValuation", { date: formatDate(appLanguage, date), firstRecordedDate: formatDate(appLanguage, firstRecordedDate) })}</Notice>
        <Button mode="outlined" onPress={() => {
          onDateChange(latest < firstRecordedDate ? firstRecordedDate : latest);
          setDateOpen(false);
        }} contentStyle={{ minHeight: 48 }}>
          {latest < firstRecordedDate ? appText("useFirstValuationDate") : appText("returnToLatestValuation")}
        </Button>
        {continueGuide}
      </Section>
      {standalone}
    </Page>;
  }
  if (details) return <PortfolioDetails key={details.exposure ?? 'all'} report={report} syncBlocked={syncBlocked} exposure={details.exposure} onClearFilter={() => setDetails({})} onBack={() => setDetails(null)} {...actions} />;
  const groups = allocationGroups(report, 'exposure');
  const reportGroups = allocationGroups(analysis.report, 'exposure');
  const incomplete = state === 'incomplete';
  const periodLabel = (option: typeof historyPeriods[number], unitDisplay: 'short' | 'long') => option.value === 'All'
    ? appText(unitDisplay === 'short' ? 'allHistory' : 'allRecordedHistory')
    : new Intl.NumberFormat(appLanguage === 'it' ? 'it-IT' : 'en-GB', { style: 'unit', unit: option.unit, unitDisplay }).format(option.count);
  const selectedPeriodLabel = periodLabel(historyPeriods.find(option => option.value === period)!, 'long');
  return <Page>
    {dateControls}
    {continueGuide}
    <View style={[styles.panel, { backgroundColor: signal.graphite, padding: space('4'), gap: space('2') }]}>
      <View style={{ gap: space('1') }}>
        <Text variant="titleSmall" accessibilityRole="header" style={{ color: signal.navigationText }}>{appText("trackedFinancialAssets")}</Text>
        {incomplete && <Text style={{ color: signal.navigationText }}>{appText("knownSubtotal")}</Text>}
        <Text selectable variant="displayLarge" style={{ color: signal.yellow, fontFamily: signal.figureFont, fontWeight: '600' }}>
          {money(incomplete ? report.knownSubtotal : report.total)}
        </Text>
        {incomplete && <Text accessibilityRole="alert" style={{ color: signal.warningOnGraphite }}>{appText("valuationIncomplete")}</Text>}
      </View>
      <View style={[styles.row, { alignItems: 'flex-start', justifyContent: 'space-between' }]}>
        {([['cash', report.cashValue], ['investments', report.investmentValue]] as const).map(([label, value]) => (
          <View key={label} style={{ gap: space('1'), flexGrow: 1 }}>
            <Text variant="labelMedium" style={{ color: signal.navigationText }}>{appText(label)}</Text>
            <Text selectable style={[styles.amount, { color: signal.onGraphite }]}>{money(value)}</Text>
          </View>
        ))}
      </View>
      {groups.length > 0 && <AllocationMix groups={groups} complete={report.complete} />}
      <Divider style={{ backgroundColor: signal.onGraphite, opacity: 0.15 }} />
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text variant="bodySmall" style={{ color: signal.navigationText }}>{appText("updateMissingCount", { count: valuationUpdateGroups(report).missingCount })}</Text>
        <PrimaryAction onPress={() => onUpdateValues(report.date)} style={{ marginLeft: 'auto' }}>{appText("updateValues")}</PrimaryAction>
      </View>
    </View>
    {pensionSummary}
    {reportOptions}
    {points.length > 0 && <View style={[styles.panel, { padding: space('4'), gap: space('2'), backgroundColor: theme.colors.surface,
      borderWidth: 1, borderColor: theme.colors.outlineVariant }]}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text variant="titleLarge" accessibilityRole="header">{appText('assetsOverTime')}</Text>
        <Button mode="text" icon={historyDetailsOpen ? 'chevron-up' : 'chevron-down'} compact onPress={() => setHistoryDetailsOpen(open => !open)}
          accessibilityLabel={appText(historyDetailsOpen ? 'hideHistoryDetails' : 'showHistoryDetails', { period: selectedPeriodLabel })}
          accessibilityState={{ expanded: historyDetailsOpen }} contentStyle={styles.touchTarget}>
          {appText('historyPeriodDetails', { period: selectedPeriodLabel })}
        </Button>
      </View>
      {historyDetailsOpen && <View style={styles.row}>
        {historyPeriods.map(option => <Button key={option.value} compact mode={period === option.value ? 'contained-tonal' : 'outlined'}
          onPress={() => setPeriod(option.value)} accessibilityLabel={period === option.value
            ? appText('historySelectedPeriod', { period: periodLabel(option, 'long') })
            : appText('showValue1', { value1: periodLabel(option, 'long') })}
          accessibilityState={{ selected: period === option.value }} contentStyle={styles.touchTarget} style={{ minWidth: 48 }}>
          {periodLabel(option, 'short')}
        </Button>)}
      </View>}
      <HistoryChart key={period + date} points={points} detailsOpen={historyDetailsOpen} />
    </View>}
    <View style={{ gap: space('1') }}>
      <Text variant="titleMedium" accessibilityRole="header">{appText("unrealizedProfitLoss")}</Text>
      <Text selectable style={styles.amountLarge}>{money(report.unrealizedProfitLoss)}</Text>
      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{appText("remainingHoldingsExcludesIncomeSaleFeesAndTaxes")}</Text>
    </View>
    <Button mode="outlined" icon="format-list-bulleted" onPress={() => setDetails({})} contentStyle={{ minHeight: 48 }}>{appText("portfolioDetails")}</Button>
    <Notice>{appText("valuesUseObservationsDatedOnOrBeforeDate", { date: formatDate(appLanguage, date) })}</Notice>
    {reportGroups.length > 0 && <Section title={appText("allocationByExposure")}>
      <AllocationRows groups={reportGroups} onSelect={exposure => setDetails({ exposure })} />
    </Section>}
  </Page>;
}
