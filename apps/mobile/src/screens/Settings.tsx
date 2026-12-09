import { useState } from 'react';
import { View } from 'react-native';
import { Button, Divider, List, Switch, Text, useTheme } from 'react-native-paper';
import type { Database } from '@financial-life/data/database';
import { taxResidence, updateTaxResidence } from '@financial-life/data/portable/sale-tax';
import type { TaxResidence as TaxResidenceValue } from '@financial-life/domain/sale-tax';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { useAppUnlock } from '../AppUnlock';
import { AppLanguageControl, useAppLanguage } from "../AppLanguage";
import { ErrorMessage, Notice, Page, Section, styles } from '../components';
import type { SignalTheme } from '../theme';

export const settingsTitles = {
  sync: 'googleDriveSync',
  pricing: 'automaticPricing',
  transfer: 'importExport',
  'tax-residence': 'taxResidence',
  'instrument-guide': 'instrumentGuide',
  'shared-tax-rules': 'sharedTaxRules',
} as const;
export type SettingsPage = keyof typeof settingsTitles;

export function Settings({ syncBlocked, onOpen, samplePortfolioEnabled, onSamplePortfolioChange }: {
  syncBlocked: boolean;
  onOpen: (page: SettingsPage) => void;
  samplePortfolioEnabled: boolean;
  onSamplePortfolioChange: (enabled: boolean) => void;
}) {
  const { t: appText } = useAppLanguage();
  const theme = useTheme<SignalTheme>();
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
        <AppLanguageControl />
        <View style={[styles.panel, { backgroundColor: theme.colors.surface, overflow: 'hidden' }]}>
          <List.Item
            title={appText(settingsTitles.sync)}
            description={syncBlocked ? appText("reviewASyncIssueToResumeEditing") : appText("syncRecordsAcrossYourDevices")}
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon={syncBlocked ? 'sync-alert' : 'sync'} color={syncBlocked ? theme.colors.error : props.color} />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('sync')}
          />
          <Divider />
          <List.Item title={appText(settingsTitles.pricing)} accessibilityRole="button"
            left={props => <List.Icon {...props} icon="tag-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('pricing')} />
          <Divider />
          <List.Item
            title={appText(settingsTitles.transfer)}
            description={appText("importOrExportABackupFile")}
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="file-swap-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('transfer')}
          />
          <Divider />
          <List.Item
            title={appText(settingsTitles['tax-residence'])}
            description={appText("declareATaxResidenceForDisposalEstimates")}
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="map-marker-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('tax-residence')}
          />
          <Divider />
          <List.Item
            title={appText(settingsTitles['shared-tax-rules'])}
            description={appText("seeTheDefaultDisposalTaxRulesByAsset")}
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="percent-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('shared-tax-rules')}
          />
          <Divider />
          <List.Item
            title={appText(settingsTitles['instrument-guide'])}
            description={appText("compareAssetTypesAndExposures")}
            titleNumberOfLines={2}
            descriptionNumberOfLines={3}
            accessibilityRole="button"
            left={props => <List.Icon {...props} icon="book-open-variant-outline" />}
            right={props => <List.Icon {...props} icon="chevron-right" />}
            onPress={() => onOpen('instrument-guide')}
          />
        </View>
        <Section title={appText("appUnlock")}>
          <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <Text style={{ flex: 1 }}>{appText("verifyWithThisPhone")}</Text>
            <Switch color={theme.colors.selection} accessibilityLabel={appText("appUnlock")} value={unlock.enabled} disabled={unlock.busy} onValueChange={enabled => { void unlock.setEnabled(enabled); }} />
          </View>
          <Notice>{unlock.enabled ? appText("appUnlockIsEnabledVerificationIsRequiredAt") : appText("appUnlockIsDisabledScreenshotsAndRecordingsAre")} {appText("changesRequireVerificationRecentAppPreviewsStayHidden")}</Notice>
          <Notice>{appText("thisSettingStaysOnThisPhoneItIs")}</Notice>
          {!!unlock.error && <Notice error>{unlock.error}</Notice>}
        </Section>
        <Section title={appText("samplePortfolio")}>
          <Button mode="outlined" contentStyle={{ minHeight: 48 }} onPress={changeSamplePortfolio}>
            {samplePortfolioEnabled ? appText("disableSamplePortfolio") : appText("enableSamplePortfolio")}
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
  const { t: appText } = useAppLanguage();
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
        <Text variant="titleLarge" accessibilityRole="header">{declared ? appText("italy") : appText("taxResidenceIsMissing")}</Text>
        <Notice>{appText("disposalEstimatesCoverItalianTaxResidentsWithOrdinary")}</Notice>
        <Button mode={declared ? 'outlined' : 'contained'} onPress={() => setCountry(declared ? null : 'IT')} disabled={syncBlocked} contentStyle={{ minHeight: 48 }}>
          {declared ? appText("clearTaxResidence") : appText("declareItalyAsTaxResidence")}
        </Button>
        {syncBlocked && <Notice>{appText("resolveTheSyncIssueBeforeChangingTaxResidence")}</Notice>}
        {!!error && <Notice error>{error}</Notice>}
      </View>
    </Page>
  );
}
