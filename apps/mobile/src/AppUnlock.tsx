import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Keyboard, Linking, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createAppUnlock, type AppUnlock as Controller, type UnlockSnapshot } from './app-unlock';
import { nativeUnlockPorts } from './app-unlock-native';
import { Notice, PrimaryAction } from './components';
import { AppUnlockContext, type UnlockSettings } from './app-unlock-context';
import { AppLanguageControl, useAppLanguage } from './AppLanguage';
export { useAppUnlock } from './app-unlock-context';

export function AppUnlock({ children }: { children: ReactNode }) {
  const { language, t, unlockPrompt } = useAppLanguage();
  const theme = useTheme(), insets = useSafeAreaInsets();
  const [controller, setController] = useState<Controller | null>(null);
  const [state, setState] = useState<UnlockSnapshot>({
    ready: false, enabled: true, locked: true, covered: true, foreground: false, busy: false, needsDeviceSecurity: false, error: '',
  });
  const [settingsError, setSettingsError] = useState('');
  const [screenReader, setScreenReader] = useState(false);
  const opened = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let active = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', enabled => {
      receivedChange = true;
      setScreenReader(enabled);
    });
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => {
      if (active && !receivedChange) setScreenReader(enabled);
    }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    const policy = createAppUnlock(nativeUnlockPorts, unlockPrompt);
    policy.setForeground(AppState.currentState === 'active');
    const unsubscribe = policy.subscribe(() => setState(policy.snapshot()));
    const subscriptions = [
      AppState.addEventListener('change', next => policy.setForeground(next === 'active')),
      AppState.addEventListener('blur', () => policy.setFocused(false)),
      AppState.addEventListener('focus', () => policy.setFocused(true)),
    ];
    setController(policy);
    setState(policy.snapshot());
    void policy.initialize();
    return () => { unsubscribe(); subscriptions.forEach(subscription => subscription.remove()); policy.dispose(); };
  }, [unlockPrompt]);
  useEffect(() => {
    if (state.covered) Keyboard.dismiss();
    if (state.ready && state.locked && !state.busy && !state.error) void controller?.unlock();
  }, [controller, state]);
  if (state.ready && !state.covered) opened.current = true;
  const settings: UnlockSettings = {
    enabled: state.enabled, busy: state.busy, error: errorMessage(state.error), covered: state.covered,
    setEnabled: enabled => controller?.setEnabled(enabled) ?? Promise.resolve(),
  };
  function errorMessage(error: string) {
    if (!error || language === 'en') return error;
    switch (error) {
      case 'Set up a screen lock in Android settings, then retry.': return t('screenLockRequired');
      case 'Verification did not finish. Unlock to try again.': return t('verificationCancelled');
      case 'Could not load app protection. Retry to keep your records protected.': return t('retryProtectionLoad');
      case 'Could not save app protection. The change was not applied. Retry.': return t('protectionSaveFailed');
      default: return t('androidVerificationFailed');
    }
  }
  // Keep the source node available until TalkBack dismisses its actions menu.
  const inlineCover = screenReader && state.covered && state.foreground && state.ready && !state.locked && !state.busy;
  const hideRecordsFromAccessibility = state.covered && !inlineCover;
  const cover = <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={{
    flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24,
    paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24,
  }}>
    <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 20 }}>
      <Text variant="headlineMedium" accessibilityRole="header">Vault In Time</Text>
      <Text variant="bodyLarge">{t(state.locked ? 'verifyPhoneToOpen' : 'recordsHidden')}</Text>
      {!!state.error && <Notice error>{errorMessage(state.error)}</Notice>}
      {(!state.ready || state.locked) && <PrimaryAction icon="lock-outline" loading={state.busy} disabled={state.busy}
        onPress={() => { void (state.ready ? controller?.unlock() : controller?.initialize()); }}>
        {t(state.ready ? 'unlock' : 'retry')}
      </PrimaryAction>}
      {state.needsDeviceSecurity && <Button mode="outlined" disabled={state.busy} contentStyle={{ minHeight: 48 }}
        onPress={() => { setSettingsError(''); void Linking.sendIntent('android.settings.SECURITY_SETTINGS').catch(() => setSettingsError('Open Android settings and set up a screen lock.')); }}>
        {t('openAndroidSecurity')}
      </Button>}
      {!!settingsError && <Notice error>{t('openAndroidScreenLock')}</Notice>}
      <AppLanguageControl />
    </View>
  </ScrollView>;
  return <AppUnlockContext.Provider value={settings}>
    <View style={{ flex: 1 }} pointerEvents={state.covered ? 'none' : 'auto'}
      accessibilityElementsHidden={hideRecordsFromAccessibility} importantForAccessibility={hideRecordsFromAccessibility ? 'no-hide-descendants' : 'auto'}>
      {opened.current && children}
    </View>
    {inlineCover && <View style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants">{cover}</View>}
    <Modal visible={state.covered && !inlineCover} animationType="none" presentationStyle="fullScreen"
      statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
      {cover}
    </Modal>
  </AppUnlockContext.Provider>;
}
