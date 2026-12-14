import { appLabel, formatDate, formatExactDecimal, formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
import { exposureLabels, type Exposure, type HoldingsReport } from '@financial-life/domain/contracts';
import { Decimal } from '@financial-life/domain/finance';
import { Page, Section, Row, Notice, styles } from '../components';
import { exposureColor } from '../OverviewCharts';

export type PortfolioActions = {
  onAddCash: (accountId: string, date: string) => void;
  onOpenPrices: (instrumentId: string, date: string) => void;
};

export function PortfolioDetails({ report, syncBlocked, exposure, onClearFilter, onBack, onAddCash, onOpenPrices }: PortfolioActions & {
  report: HoldingsReport; syncBlocked: boolean; exposure?: string; onClearFilter: () => void; onBack: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value, appText("unknown"));
  const theme = useTheme();
  const [expanded, setExpanded] = useState<string[]>([]);
  const holdings = report.holdings.filter(holding => !new Decimal(holding.quantity).isZero() && (!exposure || holding.exposure === exposure));
  const cash = !exposure || exposure === 'cash' ? report.cash : [];
  const missingHoldings = holdings.filter(holding => holding.value === null);
  const missingCash = cash.filter(account => account.value === null);
  const label = exposure === 'cash' ? appText('cash') : appLabel(appText, exposureLabels[exposure as Exposure] ?? '');
  return <Page>
    <Button icon="arrow-left" onPress={onBack} contentStyle={{ minHeight: 48, justifyContent: 'flex-start' }}>{appText("backToOverview")}</Button>
    <Text variant="headlineSmall" accessibilityRole="header">{appText("portfolioDetails")}</Text>
    <Notice>{appText("valuationDateDateSavedObservationsAreNotLive", { date: formatDate(appLanguage, report.date) })}</Notice>
    {exposure && <View style={{ gap: 8 }}>
      <View style={styles.row}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: exposureColor(exposure, theme.dark) }} /><Text variant="titleMedium">{label}</Text></View>
      <Button mode="outlined" onPress={onClearFilter} contentStyle={{ minHeight: 48 }}>{appText("showAllExposures")}</Button>
    </View>}
    {(missingHoldings.length > 0 || missingCash.length > 0) && <Section title={appText("missingData")}>
      {missingHoldings.map(holding => <Row key={holding.accountId + '/' + holding.instrumentId} title={holding.instrumentName} detail={appText("holdingMissingPrice", { account: holding.accountName })}>
        <Button disabled={syncBlocked} onPress={() => onOpenPrices(holding.instrumentId, report.date)} contentStyle={{ minHeight: 48 }}>{appText("addPriceObservation")}</Button>
      </Row>)}
      {missingCash.map(account => <Row key={account.accountId} title={account.accountName} detail={appText("missingCashSnapshot")}>
        <Button disabled={syncBlocked} onPress={() => onAddCash(account.accountId, report.date)} contentStyle={{ minHeight: 48 }}>{appText("addCashSnapshot")}</Button>
      </Row>)}
    </Section>}
    {exposure !== 'cash' && <Section title={appText("holdings")}>
      {holdings.length === 0 && <Notice>{appText("noHoldingsInThisSelectionOnThisDate")}</Notice>}
      {holdings.map(holding => {
        const key = holding.accountId + '/' + holding.instrumentId, open = expanded.includes(key);
        return <Row key={key} title={holding.instrumentName} detail={holding.accountName}>
          <Text selectable variant="titleMedium" style={styles.amount}>{money(holding.value)}</Text>
          <Text selectable>{appText("quantity")} {formatExactDecimal(appLanguage, holding.quantity)}{holding.quotation === 'percentage' ? appText("nominal") : ''}</Text>
          <Text selectable variant="bodySmall">{appText("priceDate_ead9897")} {holding.priceDate ? formatDate(appLanguage, holding.priceDate) : appText("missing")}</Text>
          <Button onPress={() => setExpanded(previous => open ? previous.filter(id => id !== key) : [...previous, key])} accessibilityState={{ expanded: open }} contentStyle={{ minHeight: 48 }}>{open ? appText("hideHoldingDetails") : appText("holdingDetails")}</Button>
          {open && <>
            {holding.firstTrackedDate && <Text selectable>{appText("firstTrackedDate", { date: formatDate(appLanguage, holding.firstTrackedDate) })}</Text>}
            <Text selectable>{appText("remainingCostValue1", { value1: money(holding.remainingCost) })}</Text>
            <Text selectable>{appText("averageCostPer")} {holding.quotation === 'percentage' ? appText("nominalUnit") : appText("unit")}: {money(holding.averageCost)}</Text>
            <Text selectable>{appText("unrealizedProfitLossValue1", { value1: money(holding.unrealizedProfitLoss) })}</Text>
            <Text selectable>{appText("savedPrice")} {holding.quote === null ? appText("unknown") : formatExactDecimal(appLanguage, holding.quote)}{holding.quote === null ? '' : holding.quotation === 'percentage' ? appText("ofNominal") : appText("eurPerUnit_14252ab")} · {holding.priceDate ? formatDate(appLanguage, holding.priceDate) : appText("noPriceDate")}</Text>
          </>}
        </Row>;
      })}
    </Section>}
    {(!exposure || exposure === 'cash') && <Section title={appText("cashByAccount")}>
      {cash.length === 0 && <Notice>{appText("noAccountsWithCashTrackingOnThisDate")}</Notice>}
      {cash.map(account => <Row key={account.accountId} title={account.accountName} detail={appText('holdingCashSnapshot', { amount: money(account.value), date: account.sourceDate ? formatDate(appLanguage, account.sourceDate) : appText('missing') })}>
        {account.calculated && <Notice>{appText("calculatedFromTheSnapshotAndSelectedTransactionCash")}</Notice>}
      </Row>)}
    </Section>}
  </Page>;
}
