import { useState } from 'react';
import { View } from 'react-native';
import { Button, Divider, List, Switch, Text, useTheme } from 'react-native-paper';
import type { Database } from '@financial-life/data/database';
import { taxResidence, updateTaxResidence } from '@financial-life/data/portable/sale-tax';
import { sharedTaxRules, type TaxResidence as TaxResidenceValue } from '@financial-life/domain/sale-tax';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { useAppUnlock } from '../AppUnlock';
import { ErrorMessage, Notice, Page, Section } from '../components';

export const settingsTitles = {
  sync: 'Google Drive sync',
  transfer: 'Import & export',
  'tax-residence': 'Tax residence',
  'instrument-guide': 'Instrument guide',
  'shared-tax-rules': sharedTaxRules.title,
};
export type SettingsPage = keyof typeof settingsTitles;

export function Settings({ syncBlocked, onOpen, samplePortfolioEnabled, onSamplePortfolioChange }: {
  syncBlocked: boolean;
  onOpen: (page: SettingsPage) => void;
  samplePortfolioEnabled: boolean;
  onSamplePortfolioChange: (enabled: boolean) => void;
}) {
  const theme = useTheme();
  const unlock = useAppUnlock();
  const [sampleError, setSampleError] = useState('');

  function changeSamplePortfolio() {
    setSampleError('');
    try { onSamplePortfolioChange(!samplePortfolioEnabled); }
    catch (error) { setSampleError(ErrorMessage(error)); }
  }
  return (
    <Page>
      <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', gap: 12 }}>
        <View style={{ backgroundColor: theme.colors.surface, borderRadius: 16, overflow: 'hidden' }}>
          <List.Item
            title={settingsTitles.sync}
            description={syncBlocked ? 'Review a sync issue to resume editing.' : 'Sync records across your devices.'}
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon={syncBlocked ? 'sync-alert' : 'sync'} color={syncBlocked ? theme.colors.error : props.color} />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('sync')}
          />
          <Divider />
          <List.Item
            title={settingsTitles.transfer}
            description="Import or export a backup file."
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="file-swap-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('transfer')}
          />
          <Divider />
          <List.Item
            title={settingsTitles['tax-residence']}
            description="Declare a tax residence for disposal estimates."
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="map-marker-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('tax-residence')}
          />
          <Divider />
          <List.Item
            title={settingsTitles['shared-tax-rules']}
            description="See the default disposal tax rules by asset type."
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="percent-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('shared-tax-rules')}
          />
          <Divider />
          <List.Item
            title={settingsTitles['instrument-guide']}
            description="Compare asset types and exposures."
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="book-open-variant-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('instrument-guide')}
          />
        </View>
        <Section title="App unlock">
          <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <Text style={{ flex: 1 }}>Verify with this phone</Text>
            <Switch accessibilityLabel="App unlock" value={unlock.enabled} disabled={unlock.busy} onValueChange={enabled => { void unlock.setEnabled(enabled); }} />
          </View>
          <Notice>{unlock.enabled ? 'App unlock is enabled. Verification is required at startup and after 30 seconds in the background.' : 'App unlock is disabled. Screenshots and recordings are allowed.'} Changes require verification. Recent-app previews stay hidden.</Notice>
          <Notice>This setting stays on this phone. It is not included in backups or sync.</Notice>
          {!!unlock.error && <Notice error>{unlock.error}</Notice>}
        </Section>
        <Section title="Sample portfolio">
          <Button mode="outlined" contentStyle={{ minHeight: 48 }} onPress={changeSamplePortfolio}>
            {samplePortfolioEnabled ? 'Disable sample portfolio' : 'Enable sample portfolio'}
          </Button>
          {!!sampleError && <Notice error>{sampleError}</Notice>}
        </Section>
      </View>
    </Page>
  );
}

export function TaxResidence({ db, syncBlocked, onChanged }: {
  db: Database;
  syncBlocked: boolean;
  onChanged: () => void;
}) {
  const [error, setError] = useState('');
  const declared = taxResidence(db).country === 'IT';
  function setCountry(country: TaxResidenceValue['country']) {
    setError('');
    try {
      assertFinancialWrite(db);
      updateTaxResidence(db, { country });
      onChanged();
    } catch (e) {
      setError(ErrorMessage(e));
    }
  }

  return (
    <Page>
      <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', gap: 16 }}>
        <Text variant="titleLarge" accessibilityRole="header">{declared ? 'Italy' : 'Tax residence is missing'}</Text>
        <Notice>Disposal estimates cover Italian tax residents with ordinary taxable brokerage accounts.</Notice>
        <Button mode={declared ? 'outlined' : 'contained'} onPress={() => setCountry(declared ? null : 'IT')} disabled={syncBlocked} contentStyle={{ minHeight: 48 }}>
          {declared ? 'Clear tax residence' : 'Declare Italy as tax residence'}
        </Button>
        {syncBlocked && <Notice>Resolve the sync issue before changing tax residence.</Notice>}
        {!!error && <Notice error>{error}</Notice>}
      </View>
    </Page>
  );
}
