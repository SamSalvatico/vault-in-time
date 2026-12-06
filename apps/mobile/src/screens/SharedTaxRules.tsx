import { taxRuleEntries } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { displayDate } from '@financial-life/domain/input';
import { sharedTaxRules } from '@financial-life/domain/sale-tax';
import { Page } from '../components';

export function SharedTaxRules() {
  const { language, t: appText } = useAppLanguage();
  return <Page>
    <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', gap: 24 }}>
      <Text variant="bodyLarge">{appText("taxRuleScope")}</Text>
      {sharedTaxRules.periods.map(period => <View key={period.effectiveDate} style={{ gap: 12 }}>
        <Text variant="titleLarge" accessibilityRole="header">{appText("effectiveValue1", { value1: displayDate(period.effectiveDate) })}</Text>
        {taxRuleEntries(language, appText, period.rates).map(entry => <View key={entry.title} style={{ gap: 4 }}>
          <Text variant="titleMedium" accessibilityRole="header">{entry.title}</Text>
          <Text variant="bodyMedium" selectable>{entry.description}</Text>
        </View>)}
      </View>)}
      <View style={{ gap: 4 }}>
        <Text variant="titleLarge" accessibilityRole="header">{appText("manualRates")}</Text>
        <Text variant="titleMedium" accessibilityRole="header">{appText("taxManualTitle")}</Text>
        <Text variant="bodyMedium">{appText("taxRuleManual")}</Text>
      </View>
    </View>
  </Page>;
}
