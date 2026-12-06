import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import type { UnlockPorts } from '../apps/mobile/src/app-unlock.ts';

const require = createRequire(realpathSync(new URL('../apps/mobile/node_modules/expo/package.json', import.meta.url)));
const { transformSync } = require('@babel/core');

// Node cannot load Expo's native bridge. Execute the adapter with native SDK ports.
function nativeHarness(value: string | null = null) {
  let security = 1, authCalls = 0, options: unknown, secureOptions: unknown, savedKey = '';
  let result: unknown = { success: true };
  const captures: string[] = [];
  const source = readFileSync(new URL('../apps/mobile/src/app-unlock-native.ts', import.meta.url), 'utf8');
  const compiled = transformSync(source, {
    filename: 'app-unlock-native.ts', configFile: false, babelrc: false,
    presets: [require.resolve('@babel/preset-typescript')],
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  }).code;
  const modules: Record<string, unknown> = {
    'expo-local-authentication': {
      SecurityLevel: { NONE: 0 },
      getEnrolledLevelAsync: async () => security,
      authenticateAsync: async (arg: unknown) => { authCalls++; options = arg; if (result instanceof Error) throw result; return result; },
    },
    'expo-secure-store': {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
      getItemAsync: async (key: string, arg: unknown) => { savedKey = key; secureOptions = arg; return value; },
      setItemAsync: async (key: string, next: string, arg: unknown) => { savedKey = key; value = next; secureOptions = arg; },
    },
    'expo-screen-capture': {
      preventScreenCaptureAsync: async (key: string) => { captures.push('block:' + key); },
      allowScreenCaptureAsync: async (key: string) => { captures.push('allow:' + key); },
    },
  };
  const exports: { nativeUnlockPorts?: UnlockPorts } = {};
  new Function('require', 'exports', compiled)((name: string) => {
    assert.ok(name in modules, `Unexpected dependency: ${name}`); return modules[name];
  }, exports);
  return {
    ports: exports.nativeUnlockPorts!, captures,
    security: (level: number) => { security = level; },
    result: (next: unknown) => { result = next; },
    get authCalls() { return authCalls; }, get options() { return options; },
    get key() { return savedKey; }, get secureOptions() { return secureOptions; }, get value() { return value; },
  };
}
test('only explicit device-local opt-out disables unlock', async () => {
  for (const [value, want] of [[null, true], ['true', true], ['false', false]] as const) {
    const h = nativeHarness(value);
    assert.equal(await h.ports.readEnabled(), want);
    assert.equal(h.key, 'financial-life.app-unlock.enabled');
    assert.deepEqual(h.secureOptions, { keychainService: 'app.financiallife.companion.unlock', keychainAccessible: 6 });
  }
  for (const value of ['', '0', 'FALSE', 'bad']) await assert.rejects(() => nativeHarness(value).ports.readEnabled());
  const h = nativeHarness(); await h.ports.writeEnabled(false);
  assert.equal(h.value, 'false');
  assert.equal(h.key, 'financial-life.app-unlock.enabled');
});
test('credential-only device uses strong authentication with device fallback', async () => {
  const h = nativeHarness();
  assert.deepEqual(await h.ports.authenticate('Sblocca Vault In Time'), { success: true });
  assert.equal(h.authCalls, 1);
  assert.equal((h.options as any).promptMessage, 'Sblocca Vault In Time');
  assert.equal((h.options as any).biometricsSecurityLevel, 'strong');
  assert.equal((h.options as any).disableDeviceFallback, false);
});
test('missing device security never opens a prompt or grants access', async () => {
  const h = nativeHarness(); h.security(0);
  assert.deepEqual(await h.ports.authenticate(), { success: false, needsDeviceSecurity: true });
  assert.equal(h.authCalls, 0);
});
test('native cancellation, lockout and errors remain failures', async () => {
  for (const result of [{ success: false, error: 'user_cancel' }, { success: false, error: 'lockout' }, Error('native')]) {
    const h = nativeHarness(); h.result(result);
    assert.deepEqual(await h.ports.authenticate(), { success: false, needsDeviceSecurity: false });
  }
});
test('capture port owns one capture lock and uses a monotonic clock', async () => {
  const h = nativeHarness();
  await h.ports.setCaptureBlocked(true); await h.ports.setCaptureBlocked(false);
  assert.equal(h.captures.length, 2);
  assert.equal(h.captures[0].replace('block:', ''), h.captures[1].replace('allow:', ''));
  assert.ok(h.ports.now() <= performance.now());
});
