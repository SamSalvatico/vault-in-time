import * as LocalAuthentication from 'expo-local-authentication';
import * as ScreenCapture from 'expo-screen-capture';
import * as SecureStore from 'expo-secure-store';
import type { UnlockPorts } from './app-unlock';

const key = 'financial-life.app-unlock.enabled';
const options = {
  keychainService: 'app.financiallife.companion.unlock',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
export const nativeUnlockPorts: UnlockPorts = {
  async readEnabled() {
    const value = await SecureStore.getItemAsync(key, options);
    if (value === null || value === 'true') return true;
    if (value === 'false') return false;
    throw new Error('Invalid app unlock preference.');
  },
  writeEnabled: enabled => SecureStore.setItemAsync(key, String(enabled), options),
  async authenticate(promptMessage = 'Unlock Vault In Time') {
    try {
      if (await LocalAuthentication.getEnrolledLevelAsync() === LocalAuthentication.SecurityLevel.NONE) {
        return { success: false, needsDeviceSecurity: true };
      }
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage,
        biometricsSecurityLevel: 'strong',
        disableDeviceFallback: false,
      });
      if (result.success) return { success: true };
      return { success: false, needsDeviceSecurity: result.error === 'not_enrolled' };
    } catch { return { success: false, needsDeviceSecurity: false }; }
  },
  setCaptureBlocked: blocked => blocked
    ? ScreenCapture.preventScreenCaptureAsync(key)
    : ScreenCapture.allowScreenCaptureAsync(key),
  now: () => performance.now(),
};
