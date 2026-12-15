import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createAppUnlock, type UnlockResult } from '../apps/mobile/src/app-unlock.ts';
import { createTranslator } from '../packages/i18n/src/index.ts';

const require = createRequire(realpathSync(new URL('../apps/mobile/node_modules/expo/package.json', import.meta.url)));
const mobileRequire = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
const React = mobileRequire('react'), { act, create } = mobileRequire('react-test-renderer');
const { transformSync } = require('@babel/core');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function harness(dark = false, screenReader = false) {
  let now = 0, calls = 0, resolve!: (result: UnlockResult) => void;
  let pending = new Promise<UnlockResult>(done => { resolve = done; });
  const listeners = new Map<string, Set<(value?: string) => void>>();
  const ports = {
    readEnabled: async () => true, writeEnabled: async () => {},
    authenticate: () => { calls++; return pending; },
    setCaptureBlocked: async () => {}, now: () => now,
  };
  const unlockPrompt = () => 'Unlock Vault In Time';
  const paperDefaults = { colors: { elevation: {} }, fonts: {} };
  const TextInput = Object.assign((props: any) => React.createElement('TextInput', props, props.right), { Icon: 'TextInputIcon' });
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': mobileRequire('react/jsx-runtime'),
    'react-native': {
      AccessibilityInfo: { isScreenReaderEnabled: async () => screenReader, addEventListener: () => ({ remove() {} }) },
      AppState: { currentState: 'active', addEventListener: (event: string, callback: (v?: string) => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(callback); return { remove: () => listeners.get(event)!.delete(callback) };
      } },
      Keyboard: { dismiss() {} }, Linking: { sendIntent: async () => {} },
      Modal: ({ visible, children, ...props }: any) => visible ? React.createElement('Modal', props, children) : null,
      View: 'View', ScrollView: 'ScrollView', StyleSheet: { create: (s: unknown) => s },
      KeyboardAvoidingView: 'KeyboardAvoidingView', FlatList: 'FlatList', Platform: { OS: 'android' }, Alert: {},
    },
    'react-native-paper': {
      Text: 'Text', TextInput, RadioButton: {}, Button: 'Button',
      MD3LightTheme: paperDefaults, MD3DarkTheme: paperDefaults, useTheme: () => theme,
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '../../../packages/design/tokens.json': require(new URL('../packages/design/tokens.json', import.meta.url).pathname),
    './app-unlock': { createAppUnlock }, './app-unlock-native': { nativeUnlockPorts: ports },
    './AppLanguage': { AppLanguageControl: () => null, useAppLanguage: () => ({ language: 'en', t: createTranslator('en'), unlockPrompt }) },
    '@financial-life/domain/finance': {}, '@react-native-community/datetimepicker': {}, './dates': {}, './errors': {},
  };
  function load(file: string) {
    const source = readFileSync(new URL('../apps/mobile/src/' + file, import.meta.url), 'utf8');
    const compiled = transformSync(source, {
      filename: file, configFile: false, babelrc: false,
      presets: [require.resolve('@babel/preset-typescript')],
      plugins: [[require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], require.resolve('@babel/plugin-transform-modules-commonjs')],
    }).code;
    const result: any = {};
    new Function('require', 'exports', compiled)((name: string) => {
      if (name === './app-unlock-context' && !(name in modules)) modules[name] = load('app-unlock-context.ts');
      if (name === './components' && !(name in modules)) modules[name] = load('components.tsx');
      if (name === './theme' && !(name in modules)) modules[name] = load('theme.ts');
      assert.ok(name in modules, `Unexpected dependency: ${name}`); return modules[name];
    }, result);
    return result;
  }
  const theme = load('theme.ts').ledgerTheme(dark);
  const exports = load('AppUnlock.tsx');
  return {
    Boundary: exports.AppUnlock,
    theme,
    figureStyle: load('components.tsx').styles.amount,
    Field: () => load('components.tsx').Field,
    SearchChoice: () => load('components.tsx').SearchChoice,
    emit: (event: string, value?: string) => listeners.get(event)?.forEach(callback => callback(value)),
    finish: (result: UnlockResult) => resolve(result),
    next: () => { pending = new Promise(done => { resolve = done; }); },
    time: (value: number) => { now = value; },
    get calls() { return calls; },
    get listeners() { return [...listeners.values()].reduce((sum, items) => sum + items.size, 0); },
  };
}

test('boundary gates initial mount and retains edits and external results during later locks', async () => {
  const h = harness(false, true); let tree: any, mounts = 0, edit!: (value: string) => void;
  function Editor() {
    const [value, setValue] = React.useState('pending edit'); edit = setValue;
    React.useEffect(() => { mounts++; }, []);
    return React.createElement('Editor', { value });
  }
  await act(async () => { tree = create(React.createElement(h.Boundary, null, React.createElement(Editor))); });
  assert.equal(tree.root.findAllByType('Editor').length, 0);
  assert.equal(tree.root.findAllByType('Modal').length, 1);
  assert.equal(h.calls, 1);
  await act(async () => h.finish({ success: true }));
  assert.equal(mounts, 1);
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  await act(async () => { h.emit('blur'); });
  assert.equal(tree.root.findAllByType('Modal').length, 0, 'Foreground privacy must keep the original Android window');
  assert.ok(tree.root.findAllByType('Text').some((item: any) => item.props.children === 'Your records are hidden.'));
  const blurred = tree.root.findAllByType('View').find((view: any) => view.props.pointerEvents === 'none');
  assert.equal(blurred?.props.importantForAccessibility, 'auto', 'TalkBack must retain the origin of its pending action');
  await act(async () => { h.emit('focus'); });
  assert.ok(tree.root.findAllByType('View').some((view: any) => view.props.pointerEvents === 'auto'));
  assert.ok(!tree.root.findAllByType('Text').some((item: any) => item.props.children === 'Your records are hidden.'));
  await act(async () => { h.emit('change', 'background'); });
  const hidden = tree.root.findAllByType('View').find((v: any) => v.props.importantForAccessibility === 'no-hide-descendants');
  assert.ok(hidden); assert.equal(hidden.props.pointerEvents, 'none');
  await act(async () => { edit('file picker result'); h.next(); h.time(30_000); h.emit('change', 'active'); });
  assert.equal(h.calls, 2);
  assert.equal(tree.root.findByType('Editor').props.value, 'file picker result');
  assert.equal(mounts, 1);
  await act(async () => h.finish({ success: true }));
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  assert.equal(tree.root.findByType('Editor').props.value, 'file picker result');
  await act(async () => tree.unmount()); assert.equal(h.listeners, 0);
});

test('dark mode keeps text actions neutral and uses Signal yellow for primary actions and checked controls', () => {
  const { colors } = harness(true).theme;
  assert.equal(colors.primary, '#f1f2f4');
  assert.equal(colors.primaryContainer, '#f4d53f');
  assert.equal(colors.selection, '#f4d53f');
  assert.equal(harness().theme.colors.selection, '#303743');
});

test('Android typography uses distinct faces for headings, controls, and financial figures', () => {
  for (const dark of [false, true]) {
    const { theme, figureStyle } = harness(dark);
    assert.equal(theme.fonts.headlineLarge.fontFamily, 'Bricolage Grotesque');
    assert.equal(theme.fonts.titleLarge.fontFamily, 'Bricolage Grotesque');
    assert.equal(theme.fonts.bodyMedium.fontFamily, 'Commissioner');
    assert.equal(theme.fonts.labelLarge.fontFamily, 'Commissioner');
    assert.equal(figureStyle.fontFamily, 'Spline Sans Mono');
    assert.deepEqual(figureStyle.fontVariant, ['tabular-nums']);
  }
});

test('a date field shows its complete label outside the control and calendar button', async () => {
  const label = 'Tracking start (optional YYYY-MM-DD)';
  const Field = harness().Field();
  let tree: any;
  await act(async () => { tree = create(React.createElement(Field, { label, value: '', date: 'optional', onChange() {} })); });
  try {
    assert.ok(tree.root.findAllByType('Text').some((item: any) => item.props.children === label));
    assert.equal(tree.root.findByType('TextInput').props.accessibilityLabel, label);
    assert.ok(tree.root.findByType('TextInputIcon').props.accessibilityLabel.includes(label));
  } finally {
    await act(async () => tree.unmount());
  }
});

test('cancelled prompt waits for an explicit Unlock action', async () => {
  const h = harness(); let tree: any;
  await act(async () => { tree = create(React.createElement(h.Boundary, null, 'records')); });
  await act(async () => h.finish({ success: false, needsDeviceSecurity: false }));
  await act(async () => { h.emit('blur'); h.emit('focus'); });
  assert.equal(h.calls, 1);
  assert.equal(tree.root.findAllByType('Modal').length, 1);
  h.next();
  const button = tree.root.findAllByType('Button').find((b: any) => b.props.children === 'Unlock');
  assert.ok(button);
  assert.equal(button.props.buttonColor, '#f4d53f');
  assert.equal(button.props.textColor, '#20232b');
  await act(async () => { button.props.onPress(); }); assert.equal(h.calls, 2);
  await act(async () => h.finish({ success: true }));
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  await act(async () => tree.unmount());
});

test('StrictMode cleanup does not leave a disposed controller on remount', async () => {
  const h = harness(); let tree: any;
  await act(async () => { tree = create(React.createElement(React.StrictMode, null, React.createElement(h.Boundary, null, React.createElement('Editor')))); });
  await act(async () => h.finish({ success: true }));
  assert.equal(tree.root.findAllByType('Editor').length, 1);
  await act(async () => tree.unmount()); assert.equal(h.listeners, 0);
});

test('covered native search modal stays hidden after cancellation and retains its query for unlock', async () => {
  const h = harness(), SearchChoice = h.SearchChoice(); let tree: any;
  await act(async () => { tree = create(React.createElement(h.Boundary, null,
    React.createElement(SearchChoice, { label: 'Account', value: '', options: [], onChange() {} }))); });
  await act(async () => h.finish({ success: true }));
  await act(async () => tree.root.findAllByType('Button').find((b: any) => b.props.children === 'Select account').props.onPress());
  await act(async () => tree.root.findByType('TextInput').props.onChangeText('retained-search'));
  h.next();
  await act(async () => h.emit('change', 'background'));
  assert.equal(tree.root.findAllByType('TextInput').length, 0);
  assert.equal(tree.root.findAllByType('Modal').length, 1);
  await act(async () => { h.time(30_000); h.emit('change', 'active'); });
  await act(async () => h.finish({ success: false, needsDeviceSecurity: false }));
  assert.equal(tree.root.findAllByType('TextInput').length, 0);
  assert.equal(tree.root.findAllByType('Modal').length, 1);
  h.next();
  await act(async () => tree.root.findAllByType('Button').find((b: any) => b.props.children === 'Unlock').props.onPress());
  await act(async () => h.finish({ success: true }));
  assert.equal(tree.root.findByType('TextInput').props.value, 'retained-search');
  await act(async () => tree.unmount());
});
