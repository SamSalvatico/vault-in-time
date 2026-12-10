import { useEffect, type ReactNode } from 'react';
import { AccessibilityInfo, Modal, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TouchableRipple, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appLabel, type MessageKey } from '@financial-life/i18n';
import { useAppLanguage } from './AppLanguage';
import { Notice, styles } from './components';
import { space } from './theme';
import type { GuidePosition } from './guide-draft';

const sectionHint = {
  account: 'guideOpenAccounts', instrument: 'guideOpenInstruments', cash: 'guideOpenCash', purchase: 'guideOpenTransactions',
} as const;
const recordHint = {
  account: 'guideChooseAccount', instrument: 'guideChooseInstrument', cash: 'guideOpenCashEditor', purchase: 'guideOpenPurchaseEditor',
} as const;
const editorHint = {
  account: 'guideEnterAccount', instrument: 'guideEnterInstrument', cash: 'guideCashHint', purchase: 'guidePurchaseHint',
} as const;

function instruction(position: GuidePosition): MessageKey {
  switch (position.target) {
    case 'records': return 'guideOpenRecords';
    case 'section': return sectionHint[position.step];
    case 'record': return recordHint[position.step];
    case 'editor': return editorHint[position.step];
    case 'overview': return 'guideOpenOverview';
    case 'preview': return 'guideReviewPreview';
  }
}

export function WalkthroughAction({ children, onPress, disabled = false, mode = 'outlined' }: {
  children: string; onPress: () => void; disabled?: boolean; mode?: 'outlined' | 'primary' | 'text';
}) {
  const { colors } = useTheme();
  const primary = mode === 'primary';
  return <TouchableRipple onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={children}
    accessibilityState={{ disabled }} style={[styles.touchTarget, {
      borderRadius: 18, borderWidth: mode === 'outlined' ? 1 : 0, borderColor: colors.outline,
      backgroundColor: primary ? colors.primaryContainer : undefined, opacity: disabled ? 0.5 : 1,
      justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8,
      maxWidth: '100%',
    }]}>
    <Text variant="labelLarge" style={{ textAlign: 'center', color: primary ? colors.onPrimaryContainer : colors.onSurface }}>{children}</Text>
  </TouchableRipple>;
}

export function WalkthroughBanner({ position, error, blocked, reason, leadingInset = 0, onExit, onSkipCash }: {
  position: GuidePosition; error: string; blocked: boolean; reason?: string; leadingInset?: number;
  onExit: () => void; onSkipCash?: () => void;
}) {
  const { t } = useAppLanguage();
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const hint = t(instruction(position));
  useEffect(() => { AccessibilityInfo.announceForAccessibility(hint); }, [hint]);
  return <View style={{
    backgroundColor: colors.background, borderBottomColor: colors.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth,
    paddingStart: leadingInset + space('5'), paddingEnd: space('5'), paddingVertical: space('2'),
  }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end',
      columnGap: space('3'), rowGap: space('1') }}>
      <View style={{
        flexGrow: 1, flexBasis: 144 * fontScale, maxWidth: '100%', maxHeight: 112, justifyContent: 'center',
      }}>
        <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
          <Text variant="bodyMedium" style={{ color: colors.onSurface }}>{hint}</Text>
        </ScrollView>
      </View>
      <WalkthroughAction mode="text" onPress={onExit}>{t('guideExit')}</WalkthroughAction>
    </View>
    {(blocked || !!error || onSkipCash) &&
      <ScrollView style={{ maxHeight: 112 }} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: space('1'), alignItems: 'flex-start' }}>
        {blocked && <Notice error>{reason ? appLabel(t, reason) : t('readOnlyResolveConflictsInSyncBeforeSaving')}</Notice>}
        {!!error && <Notice error>{error}</Notice>}
        {onSkipCash && <WalkthroughAction mode="text" onPress={onSkipCash}>{t('guideSkipCash')}</WalkthroughAction>}
      </ScrollView>}
  </View>;
}

export function WalkthroughHighlight({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={{ borderColor: colors.primary, borderWidth: 2, borderRadius: 16, padding: 3 }}>{children}</View>;
}

export function WalkthroughExit({ visible, onContinue, onSave, onDelete }: {
  visible: boolean; onContinue: () => void; onSave: () => void; onDelete: () => void;
}) {
  const { t } = useAppLanguage();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return <Modal visible={visible} transparent onRequestClose={onContinue}>
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.backdrop,
      paddingHorizontal: 20, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}>
      <View accessibilityViewIsModal style={[styles.panel, { backgroundColor: colors.surface, maxHeight: '100%' }]}>
        <ScrollView contentContainerStyle={styles.item}>
          <Text variant="titleLarge" accessibilityRole="header">{t('guideExit')}</Text>
          <WalkthroughAction mode="primary" onPress={onSave}>{t('guideSaveExit')}</WalkthroughAction>
          <WalkthroughAction onPress={onDelete}>{t('guideDeleteExit')}</WalkthroughAction>
          <WalkthroughAction onPress={onContinue}>{t('guideContinueActive')}</WalkthroughAction>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
