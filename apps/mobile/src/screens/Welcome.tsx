import { Image, View } from 'react-native';
import { Button, Divider, List, Text, useTheme } from 'react-native-paper';
import { AppLanguageControl, useAppLanguage } from '../AppLanguage';
import { Page, PrimaryAction, styles } from '../components';
import { signal, space } from '../theme';

type RecoveryActions = {
  onRestoreBackup: () => void;
  onOpenSync: () => void;
};

export function SetupRecoveryActions({ onRestoreBackup, onOpenSync }: RecoveryActions) {
  const { t } = useAppLanguage();
  const { colors } = useTheme();
  return <View style={[styles.panel, { backgroundColor: colors.surface, overflow: 'hidden' }]}>
    <List.Item title={t('restoreABackup')} titleNumberOfLines={2} style={styles.touchTarget}
      accessibilityRole="button" left={props => <List.Icon {...props} icon="backup-restore" />}
      right={props => <List.Icon {...props} icon="chevron-right" />} onPress={onRestoreBackup}/>
    <Divider/>
    <List.Item title={t('connectAnotherDevice')} titleNumberOfLines={2} style={styles.touchTarget}
      accessibilityRole="button" left={props => <List.Icon {...props} icon="sync" />}
      right={props => <List.Icon {...props} icon="chevron-right" />} onPress={onOpenSync}/>
  </View>;
}

export function Welcome({ onStart, onExplore, ...recovery }: RecoveryActions & {
  onStart: () => void;
  onExplore: () => void;
}) {
  const { t } = useAppLanguage();
  const title = t('mobileWelcomeTitle');
  return <Page>
    <View style={[styles.panel, { backgroundColor: signal.graphite, padding: space('5'), gap: space('3') }]}>
      <Image source={require('../../assets/brand/vault-in-time-symbol-white.png')} accessible={false}
        resizeMode="contain" style={{ width: 52, height: 52, marginBottom: space('2') }}/>
      <Text variant="headlineLarge" accessibilityRole="header" accessibilityLabel={title} style={{ color: signal.onGraphite }}>
        {title.replace('Vault In Time', 'Vault\u00a0In\u00a0Time')}
      </Text>
      <Text variant="bodyLarge" style={{ color: signal.navigationText }}>{t('mobileWelcomePurpose')}</Text>
      <Text variant="bodyMedium" style={{ color: signal.navigationText }}>{t('mobileWelcomeLocal')}</Text>
    </View>
    <PrimaryAction onPress={onStart} icon="compass-outline">{t('mobileWelcomeStart')}</PrimaryAction>
    <SetupRecoveryActions {...recovery}/>
    <Button onPress={onExplore} contentStyle={styles.touchTarget}>{t('mobileWelcomeExplore')}</Button>
    <AppLanguageControl/>
  </Page>;
}
