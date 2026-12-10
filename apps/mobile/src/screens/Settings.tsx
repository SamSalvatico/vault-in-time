import { Fragment, useState } from 'react';
import { languageNames } from '@financial-life/i18n';
import { View } from 'react-native';
import { Button, Divider, List, Switch, Text, useTheme } from 'react-native-paper';
import type { Database } from '@financial-life/data/database';
import { taxResidence, updateTaxResidence } from '@financial-life/data/portable/sale-tax';
import type { TaxResidence as TaxResidenceValue } from '@financial-life/domain/sale-tax';
import { assertFinancialWrite } from '@financial-life/sync/access';
import { useAppUnlock } from '../AppUnlock';
import { AppLanguageControl, useAppLanguage } from "../AppLanguage";
import { ErrorMessage, Notice, Page, styles } from '../components';
import type { SignalTheme } from '../theme';

export const settingsTitles = {
  'getting-started': 'guideGetStarted',
  'app-language': 'appLanguage',
  sync: 'googleDriveSync',
  pricing: 'automaticPricing',
  transfer: 'importExport',
  'tax-residence': 'taxResidence',
  'instrument-guide': 'instrumentGuide',
  'shared-tax-rules': 'sharedTaxRules',
  'app-unlock': 'appUnlock',
  'sample-portfolio': 'samplePortfolio',
} as const;
export type SettingsPage = keyof typeof settingsTitles;

const settingsColumn = { width: '100%', maxWidth: 640, alignSelf: 'center' } as const;
const settingsDetail = { ...settingsColumn, gap: 12 };

export function Settings({ syncBlocked, onOpen, samplePortfolioEnabled }: {
  syncBlocked: boolean;
  onOpen: (page: SettingsPage) => void;
  samplePortfolioEnabled: boolean;
}) {
  const { language, t: appText } = useAppLanguage();
  const theme = useTheme<SignalTheme>();
  const unlock = useAppUnlock();
  const items: { page: SettingsPage; icon: string; description?: string }[] = [
    { page: 'getting-started', icon: 'compass-outline' },
    { page: 'app-language', icon: 'translate', description: languageNames[language] },
    {
      page: 'sync',
      icon: syncBlocked ? 'sync-alert' : 'sync',
      description: appText(syncBlocked ? 'reviewASyncIssueToResumeEditing' : 'syncRecordsAcrossYourDevices'),
    },
    { page: 'pricing', icon: 'tag-outline' },
    { page: 'transfer', icon: 'file-swap-outline', description: appText('importOrExportABackupFile') },
    { page: 'tax-residence', icon: 'map-marker-outline', description: appText('declareATaxResidenceForDisposalEstimates') },
    { page: 'shared-tax-rules', icon: 'percent-outline', description: appText('seeTheDefaultDisposalTaxRulesByAsset') },
    { page: 'instrument-guide', icon: 'book-open-variant-outline', description: appText('compareAssetTypesAndExposures') },
    { page: 'app-unlock', icon: 'lock-outline', description: appText(unlock.enabled ? 'settingOn' : 'settingOff') },
    {
      page: 'sample-portfolio',
      icon: 'chart-box-outline',
      description: appText(samplePortfolioEnabled ? 'settingOn' : 'settingOff'),
    },
  ];

  return (
    <Page>
      <View style={[settingsColumn, styles.panel, { backgroundColor: theme.colors.surface, overflow: 'hidden' }]}>
        {items.map(({ page, icon, description }, index) => (
          <Fragment key={page}>
            {index > 0 && <Divider />}
            <List.Item
              title={appText(settingsTitles[page])}
              description={description}
              titleNumberOfLines={2}
              descriptionNumberOfLines={3}
              accessibilityRole="button"
              left={props => <List.Icon {...props} icon={icon}
                color={page === 'sync' && syncBlocked ? theme.colors.error : props.color} />}
              right={props => <List.Icon {...props} icon="chevron-right" />}
              onPress={() => onOpen(page)}
            />
          </Fragment>
        ))}
      </View>
    </Page>
  );
}

export function AppLanguageSettings() {
  return (
    <Page>
      <View style={settingsDetail}>
        <AppLanguageControl showHeading={false} />
      </View>
    </Page>
  );
}

function SettingSwitch({ label, value, disabled, onValueChange }: {
  label: string;
  value: boolean;
  disabled?: boolean;
  onValueChange: (enabled: boolean) => void;
}) {
  const { colors } = useTheme<SignalTheme>();
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <Text style={styles.grow} importantForAccessibility="no">{label}</Text>
      <Switch
        style={styles.touchTarget}
        color={colors.selection}
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
      />
    </View>
  );
}

export function AppUnlockSettings() {
  const { t: appText } = useAppLanguage();
  const unlock = useAppUnlock();
  return (
    <Page>
      <View style={settingsDetail}>
        <SettingSwitch label={appText('verifyWithThisPhone')}
          value={unlock.enabled} disabled={unlock.busy} onValueChange={enabled => { void unlock.setEnabled(enabled); }} />
        <Notice>{unlock.enabled ? appText('appUnlockIsEnabledVerificationIsRequiredAt') : appText('appUnlockIsDisabledScreenshotsAndRecordingsAre')} {appText('changesRequireVerificationRecentAppPreviewsStayHidden')}</Notice>
        <Notice>{appText('thisSettingStaysOnThisPhoneItIs')}</Notice>
        {!!unlock.error && <Notice error>{unlock.error}</Notice>}
      </View>
    </Page>
  );
}

export function SamplePortfolioSettings({ enabled, onChange }: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const { t: appText } = useAppLanguage();
  const [error, setError] = useState('');

  function changeSamplePortfolio(next: boolean) {
    setError('');
    try { onChange(next); }
    catch (error) { setError(ErrorMessage(error)); }
  }

  return (
    <Page>
      <View style={settingsDetail}>
        <SettingSwitch label={appText('showSamplePortfolioInOverview')} value={enabled} onValueChange={changeSamplePortfolio} />
        {!!error && <Notice error>{error}</Notice>}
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
