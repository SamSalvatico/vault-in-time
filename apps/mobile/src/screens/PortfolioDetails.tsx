import { useState } from 'react';
import { View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
import { exposureLabels, type Exposure, type HoldingsReport } from '@financial-life/domain/contracts';
import { Decimal } from '@financial-life/domain/finance';
import { Page, Section, Row, Notice, money, styles } from '../components';
import { exposureColor } from '../OverviewCharts';

export type PortfolioActions = {
  onAddCash: (accountId: string, date: string) => void;
  onOpenPrices: (instrumentId: string, date: string) => void;
};

export function PortfolioDetails({ report, syncBlocked, exposure, onClearFilter, onBack, onAddCash, onOpenPrices }: PortfolioActions & {
  report: HoldingsReport; syncBlocked: boolean; exposure?: string; onClearFilter: () => void; onBack: () => void;
}) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState<string[]>([]);
  const holdings = report.holdings.filter(holding => !new Decimal(holding.quantity).isZero() && (!exposure || holding.exposure === exposure));
  const cash = !exposure || exposure === 'cash' ? report.cash : [];
  const missingHoldings = holdings.filter(holding => holding.value === null);
  const missingCash = cash.filter(account => account.value === null);
  const label = exposure === 'cash' ? 'Cash' : exposureLabels[exposure as Exposure];
  return <Page>
    <Button icon="arrow-left" onPress={onBack} contentStyle={{ minHeight: 48, justifyContent: 'flex-start' }}>Back to Overview</Button>
    <Text variant="headlineSmall" accessibilityRole="header">Portfolio details</Text>
    <Notice>Valuation date: {report.date}. Saved observations are not live prices.</Notice>
    {exposure && <View style={{ gap: 8 }}>
      <View style={styles.row}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: exposureColor(exposure, theme.dark) }} /><Text variant="titleMedium">{label}</Text></View>
      <Button mode="outlined" onPress={onClearFilter} contentStyle={{ minHeight: 48 }}>Show all exposures</Button>
    </View>}
    {(missingHoldings.length > 0 || missingCash.length > 0) && <Section title="Missing data">
      {missingHoldings.map(holding => <Row key={holding.accountId + '/' + holding.instrumentId} title={holding.instrumentName} detail={`Missing price · ${holding.accountName}`}>
        <Button disabled={syncBlocked} onPress={() => onOpenPrices(holding.instrumentId, report.date)} contentStyle={{ minHeight: 48 }}>Add price observation</Button>
      </Row>)}
      {missingCash.map(account => <Row key={account.accountId} title={account.accountName} detail="Missing cash snapshot">
        <Button disabled={syncBlocked} onPress={() => onAddCash(account.accountId, report.date)} contentStyle={{ minHeight: 48 }}>Add cash snapshot</Button>
      </Row>)}
    </Section>}
    {exposure !== 'cash' && <Section title="Holdings">
      {holdings.length === 0 && <Notice>No holdings in this selection on this date.</Notice>}
      {holdings.map(holding => {
        const key = holding.accountId + '/' + holding.instrumentId, open = expanded.includes(key);
        return <Row key={key} title={holding.instrumentName} detail={holding.accountName}>
          <Text selectable variant="titleMedium" style={styles.amount}>{money(holding.value)}</Text>
          <Text selectable>Quantity: {holding.quantity}{holding.quotation === 'percentage' ? ' nominal' : ''}</Text>
          <Text selectable variant="bodySmall">Price date: {holding.priceDate ?? 'Missing'}</Text>
          <Button onPress={() => setExpanded(previous => open ? previous.filter(id => id !== key) : [...previous, key])} accessibilityState={{ expanded: open }} contentStyle={{ minHeight: 48 }}>{open ? 'Hide holding details' : 'Holding details'}</Button>
          {open && <>
            <Text selectable>Remaining cost: {money(holding.remainingCost)}</Text>
            <Text selectable>Average cost per {holding.quotation === 'percentage' ? 'nominal unit' : 'unit'}: {money(holding.averageCost)}</Text>
            <Text selectable>Unrealized profit/loss: {money(holding.unrealizedProfitLoss)}</Text>
            <Text selectable>Saved price: {holding.quote ?? 'Unknown'}{holding.quote === null ? '' : holding.quotation === 'percentage' ? '% of nominal' : ' EUR per unit'} · {holding.priceDate ?? 'No price date'}</Text>
          </>}
        </Row>;
      })}
    </Section>}
    {(!exposure || exposure === 'cash') && <Section title="Cash by account">
      {cash.length === 0 && <Notice>No accounts with cash tracking on this date.</Notice>}
      {cash.map(account => <Row key={account.accountId} title={account.accountName} detail={`${money(account.value)} · Snapshot ${account.sourceDate ?? 'Missing'}`}>
        {account.calculated && <Notice>Calculated from the snapshot and selected transaction cash adjustments.</Notice>}
      </Row>)}
    </Section>}
  </Page>;
}
