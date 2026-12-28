import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openDatabase } from '@financial-life/data/node/db';
import * as disposalTax from '@financial-life/data/portable/sale-tax';
import { ErrorMessage } from '../apps/mobile/src/errors.ts';
import { createMobileLanguage } from '../apps/mobile/src/app-language.ts';
import { scheduleAutomaticSync } from '../packages/sync/src/automatic.ts';
import * as syncPresentation from '../packages/sync/src/presentation.ts';
import * as localization from '../packages/i18n/src/index.ts';
import * as guideDraft from '../apps/mobile/src/guide-draft.ts';
import { datasetGeneration } from '@financial-life/data/portable/backups';

const appFile = new URL('../apps/mobile/App.tsx', import.meta.url);
const mobileRequire = createRequire(appFile);
const expoRequire = createRequire(realpathSync(mobileRequire.resolve('expo/package.json')));
const React = mobileRequire('react');
const { act, create } = mobileRequire('react-test-renderer');
const { transformSync } = expoRequire('@babel/core');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

test('phone Settings opens dedicated pages, saves preferences, and supports Back', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  let hardwareBack: (() => boolean) | undefined;
  let automaticSync = true;
  let signedIn = false;
  let enrolled = false;
  let covered = false;
  let savedLanguage = 'en';
  let unlockChange: boolean | undefined;
  let discover = async () => ({ action: 'create' });
  type RevealGate = () => Promise<boolean>;
  const readCode = async (canRead: RevealGate) => await canRead() ? { code: 'FL1-test-code' } : null;
  let requestCode: (canRead: RevealGate) => Promise<{ code: string } | { needsDeviceSecurity: boolean } | null> = readCode;
  let submitCode = '';
  const copiedCodes: unknown[] = [];
  const appStateListeners = new Set<(state: string) => void>();
  const appState = {
    currentState: 'active',
    addEventListener(event: string, listener: (state: string) => void) {
      assert.equal(event, 'change');
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  };
  let finishSync!: () => void;
  let startAutomatic!: (onOpen: boolean) => Promise<void>;
  const exchange = async () => {
    await new Promise<void>(resolve => { finishSync = resolve; });
    return { phase: 'up-to-date', enrolled: true };
  };
  const sync = {
    startSync: async () => ({ action: 'synced', status: await exchange() }),
    syncAutomatically: exchange,
    status: () => ({ phase: 'not-connected', blocked: false, automaticSync, enrolled }),
    pricingShareStatus: () => ({ available: false, state: 'unchecked', revision: null }),
    setAutomaticSync: (enabled: boolean) => { automaticSync = enabled; },
    isSignedIn: () => signedIn,
    accountEmail: () => 'drive@example.com',
    recoveryCopies: () => [],
    signIn: async () => { signedIn = true; return { connected: true }; },
    signOut: async () => { signedIn = false; },
    discoverSync: () => discover(),
    setupSync: async () => { enrolled = true; return { action: 'synced' }; },
    revealSyncCode: (_prompt: string, canRead: RevealGate = async () => true) => requestCode(canRead),
    joinWithCode: async (secret: string) => { submitCode = secret; enrolled = true; return { replacing: false }; },
  };
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': mobileRequire('react/jsx-runtime'),
    'expo-clipboard': { setStringAsync: async (...args: unknown[]) => { copiedCodes.push(args); return true; } },
    expo: { requireOptionalNativeModule: () => null },
    'expo-secure-store': {
      getItemAsync: async () => savedLanguage,
      setItemAsync: async (_key: string, value: string) => { savedLanguage = value; },
    },
    './app-language': { createMobileLanguage },
    'react-native': {
      AppState: appState, ActivityIndicator: 'ActivityIndicator',
      StyleSheet: { create: (rules: object) => rules },
      BackHandler: { addEventListener: (_event: string, handler: () => boolean) => {
        hardwareBack = handler;
        return { remove() { hardwareBack = undefined; } };
      } },
      Image: 'Image', StatusBar: 'StatusBar', View: 'View', Linking: { openURL() {} },
      useColorScheme: () => 'light', useWindowDimensions: () => ({ width: 360 }),
    },
    'react-native-paper': {
      Appbar: { Header: 'Header', Content: 'HeaderTitle', BackAction: 'BackAction' },
      BottomNavigation: { Bar: 'BottomBar' }, TouchableRipple: 'TouchableRipple',
      IconButton: 'IconButton', Icon: 'Icon',
      List: { Item: (props: any) => React.createElement('ListItem', props, props.right?.({})), Icon: 'ListIcon', Accordion: 'Accordion' },
      Button: 'Button', Checkbox: { Item: 'CheckboxItem' },
      Divider: 'Divider', PaperProvider: 'PaperProvider', Text: 'Text', Switch: 'Switch',
      useTheme: () => ({ colors: { background: '#fff', primaryContainer: '#ddd' } }),
    },
    'react-native-safe-area-context': {
      SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
    },
    'react-native-gesture-handler': { GestureHandlerRootView: 'GestureHandlerRootView' },
    '@expo/vector-icons/MaterialCommunityIcons': 'Icon',
    'react-native-reanimated': { useReducedMotion: () => false },
    '@financial-life/data/portable/backups': mobileRequire('@financial-life/data/portable/backups'),
    '@financial-life/sync/automatic': {
      scheduleAutomaticSync(options: Parameters<typeof scheduleAutomaticSync>[0]) {
        startAutomatic = async onOpen => { await options.exchange(onOpen); };
        return () => {};
      },
    },
    '@financial-life/sync/presentation': syncPresentation,
    '@financial-life/sync/access': mobileRequire('@financial-life/sync/access'),
    '@financial-life/data/portable/sale-tax': disposalTax,
    '@financial-life/data/portable/pricing-settings': mobileRequire('@financial-life/data/portable/pricing-settings'),
    '@financial-life/domain/contracts': mobileRequire('@financial-life/domain/contracts'),
    '@financial-life/domain/instrument-guide': mobileRequire('@financial-life/domain/instrument-guide'),
    '@financial-life/domain/input': mobileRequire('@financial-life/domain/input'),
    '@financial-life/domain/sale-tax': mobileRequire('@financial-life/domain/sale-tax'),
    './src/storage': { readConfiguration: () => ({ staleDays: 7 }), today: () => '2026-11-01' },
    './src/sync/runtime': {
      openCompanionDatabase: () => db, mobileSync: () => sync,
    },
    './src/components': { Page: 'Page', Section: 'Section', Notice: 'Notice', Field: 'Field', Action: 'Action', PrimaryAction: 'PrimaryAction', ErrorMessage, styles: { grow: { flex: 1 } } },
    './src/theme': { space: () => 0, ledgerTheme: () => ({}), signal: { graphite: '#20232B', navigationText: '#CDD1DA' } },
    './src/AppUnlock': {
      AppUnlock: 'AppUnlock',
      useAppUnlock: () => ({
        enabled: true, covered, busy: false, error: '',
        setEnabled: async (enabled: boolean) => { unlockChange = enabled; },
      }),
    },
    '@financial-life/i18n': localization,
    './src/transfer': { pruneStagedExports() {} },
    './src/screens/Overview': { Overview: 'Overview' },
    './src/screens/UpdateValues': {},
    '@financial-life/domain/valuation-updates': {},
    './src/useWalkthrough': { useWalkthrough: () => ({ editRequest: () => undefined }) },
    './src/WalkthroughUI': {}, './src/walkthrough': {},
    './src/screens/GetStarted': { GetStarted: 'GetStarted' }, '../guide-draft': guideDraft,
    './src/screens/Welcome': { Welcome: 'WelcomeScreen' },
    './src/screens/Records': {}, './src/screens/Prices': {},
    './src/screens/Transfer': { Transfer: 'TransferScreen' }, './src/screens/Editor': {},
    './assets/brand/vault-in-time-symbol-graphite.png': 1,
  };
  function load(file: URL): any {
    const { code } = transformSync(readFileSync(file, 'utf8'), {
      filename: file.pathname, configFile: false, babelrc: false,
      presets: [expoRequire.resolve('@babel/preset-typescript')],
      plugins: [[expoRequire.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }],
        expoRequire.resolve('@babel/plugin-transform-modules-commonjs')],
    });
    const exports: any = {};
    new Function('require', 'exports', '__DEV__', code)((name: string) => {
      if (['./src/screens/Settings', './src/screens/PricingSettings', './src/screens/InstrumentGuide', './src/screens/SharedTaxRules'].includes(name)) return load(new URL(name + '.tsx', appFile));
      if (name === './GuideReplacementChoice') return load(new URL('./src/screens/GuideReplacementChoice.tsx', appFile));
      const aliases: Record<string, string> = {
        '../components': './src/components', '../AppUnlock': './src/AppUnlock',
        '../AppLanguage': './src/AppLanguage', './AppLanguage': './src/AppLanguage', './theme': './src/theme',
        '../sync/runtime': './src/sync/runtime', '../transfer': './src/transfer', '../storage': './src/storage',
      };
      const dependency = aliases[name] ?? name;
      assert.ok(dependency in modules, `Unexpected dependency: ${name}`);
      return modules[dependency];
    }, exports, false);
    return exports;
  }

  modules['./src/AppLanguage'] = load(new URL('./src/AppLanguage.tsx', appFile));
  modules['./src/SyncFeedback'] = load(new URL('./src/SyncFeedback.tsx', appFile));
  const syncScreen = load(new URL('./src/screens/Sync.tsx', appFile));
  modules['./src/screens/Sync'] = syncScreen;
  const App = load(appFile).default;
  let tree: any;
  await act(async () => { tree = create(React.createElement(App)); });
  try {
    await act(async () => { tree.root.findByType('WelcomeScreen').props.onExplore(); });
    const bar = tree.root.findByType('BottomBar');
    const routes: { key: string; title: string }[] = bar.props.navigationState.routes;
    assert.deepEqual(routes.map(route => route.title), ['Overview', 'Records', 'Settings']);
    const route = routes.find(tab => tab.key === 'settings');
    assert.ok(route);
    const title = () => tree.root.findByType('HeaderTitle').props.title;
    const row = (label: string) => tree.root.findAllByType('ListItem').find((item: any) => item.props.title === label);
    const setting = (label: string) => tree.root.findAllByType('Switch').find((item: any) => item.props.accessibilityLabel === label);
    const back = () => tree.root.findByType('BackAction').props.onPress();
    const languageOption = (label: string) => tree.root.findAllByType('Button').find(
      (item: any) => item.props.accessibilityRole === 'radio' && item.props.children === label,
    );

    await act(async () => { bar.props.onTabPress({ route }); });

    assert.equal(title(), 'Settings');
    const settingsRows = tree.root.findAllByType('ListItem').filter((item: any) => item.props.accessibilityRole === 'button');
    assert.deepEqual(settingsRows.map((item: any) => item.props.title), [
      'Getting started', 'App language', 'Google Drive sync', 'Automatic pricing', 'Import & export', 'Tax residence',
      'Shared tax rules', 'Instrument guide', 'App unlock',
    ]);
    assert.equal(setting('Verify with this phone'), undefined);
    assert.equal(row('App language').props.description, 'English');
    await act(async () => { row('App language').props.onPress(); });
    assert.equal(title(), 'App language');
    await act(async () => { languageOption('Italiano').props.onPress(); });
    assert.equal(title(), 'Lingua dell’app');
    await act(async () => back());
    assert.equal(row('Lingua dell’app').props.description, 'Italiano');
    assert.equal(row('Sblocco dell’app').props.description, 'Attivo');
    await act(async () => { row('Lingua dell’app').props.onPress(); });
    await act(async () => { languageOption('English').props.onPress(); });
    await act(async () => back());

    assert.equal(row('App unlock').props.description, 'On');
    await act(async () => { row('App unlock').props.onPress(); });
    assert.equal(title(), 'App unlock');
    assert.equal(setting('Verify with this phone').props.value, true);
    await act(async () => { setting('Verify with this phone').props.onValueChange(false); });
    assert.equal(unlockChange, false);
    assert.equal(setting('Verify with this phone').props.value, true);
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.equal(row('App unlock').props.description, 'On');

    await act(async () => { row('Automatic pricing').props.onPress(); });
    assert.equal(title(), 'Automatic pricing');
    const keyField = () => tree.root.findAllByType('Field').find((field: any) => field.props.label === 'EODHD API key');
    assert.equal(keyField().props.secret, true);
    await act(async () => { keyField().props.onChange('native-test-key'); });
    await act(async () => { tree.root.findByType('PrimaryAction').props.onPress(); });
    assert.equal(keyField().props.value, '');
    assert.equal(mobileRequire('@financial-life/data/portable/pricing-settings').createPricingSettings(db).selectedKey(), 'native-test-key');
    await act(async () => assert.equal(hardwareBack?.(), true));

    await act(async () => { row('Google Drive sync').props.onPress(); });
    assert.equal(title(), 'Google Drive sync');
    assert.ok(tree.root.findByType(syncScreen.Sync).parent.props.style.every((style: { display?: string } | undefined) => style?.display !== 'none'));
    assert.equal(setting('Automatic sync').props.value, true);
    await act(async () => { setting('Automatic sync').props.onValueChange(false); });
    assert.equal(setting('Automatic sync').props.value, false);
    const active = tree.root.findByType('BottomBar').props.navigationState;
    assert.equal(active.routes[active.index].key, 'settings');
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.ok(row('App unlock'));

    await act(async () => { row('Import & export').props.onPress(); });
    assert.equal(title(), 'Import & export');
    assert.equal(tree.root.findAllByType('TransferScreen').length, 1);
    await act(async () => { tree.root.findByType('BackAction').props.onPress(); });
    assert.ok(row('App unlock'));

    await act(async () => { row('Instrument guide').props.onPress(); });
    assert.equal(title(), 'Instrument guide');
    const exampleLinks = tree.root.findAllByType('Button').filter((item: any) => item.props.accessibilityRole === 'link');
    assert.ok(exampleLinks.length >= 7);
    assert.match(JSON.stringify(tree.toJSON()), /DE000A28M8D0/);
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.ok(row('App unlock'));

    const rules = row('Shared tax rules');
    assert.ok(rules);
    await act(async () => { rules.props.onPress(); });
    assert.equal(title(), 'Shared tax rules');
    const ruleContent = JSON.stringify(tree.toJSON());
    assert.match(ruleContent, /12\.5%/);
    assert.match(ruleContent, /48\.08%/);
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.ok(row('App unlock'));

    await act(async () => { row('Tax residence').props.onPress(); });
    assert.equal(title(), 'Tax residence');
    assert.equal(disposalTax.taxResidence(db).country, null);
    const declare = tree.root.findAllByType('Button').find((item: any) => item.props.children === 'Declare Italy as tax residence');
    await act(async () => declare.props.onPress());
    assert.equal(disposalTax.taxResidence(db).country, 'IT');
    const clear = tree.root.findAllByType('Button').find((item: any) => item.props.children === 'Clear tax residence');
    await act(async () => clear.props.onPress());
    assert.equal(disposalTax.taxResidence(db).country, null);
    await act(async () => assert.equal(hardwareBack?.(), true));

    await act(async () => { tree.root.findByType('BottomBar').props.onTabPress({ route: routes[0] }); });
    const overview = tree.root.findByType('Overview');
    assert.equal(overview.props.active, true);
    await act(async () => { overview.props.onOpenSync(); });
    assert.equal(title(), 'Google Drive sync');
    assert.equal(setting('Automatic sync').props.value, false);
    await act(async () => { setting('Automatic sync').props.onValueChange(true); });
    assert.equal(setting('Automatic sync').props.value, true);

    const tEn = localization.createTranslator('en');
    const button = (label: string) => tree.root.findAllByType('Button').find((item: any) => item.props.children === label);
    const showsCode = () => tree.root.findAllByType('Text').some((item: any) => item.props.children === 'FL1-test-code');
    const showsEmail = () => tree.root.findAllByType('Text').some((item: any) => item.props.children === 'Signed in as drive@example.com');
    const foreground = (state: string) => {
      appState.currentState = state;
      appStateListeners.forEach(listener => listener(state));
    };

    discover = async () => { throw new Error('Drive discovery failed'); };
    assert.equal(showsEmail(), false);
    await act(async () => { button('Sign in to Google').props.onPress(); });
    assert.equal(showsEmail(), true);
    assert.ok(button('Switch Google account'));
    assert.match(JSON.stringify(tree.toJSON()), /Drive discovery failed/);
    assert.equal(button(tEn('setUpSync')), undefined);
    discover = async () => ({ action: 'create' });
    await act(async () => { button(tEn('tryAgain')).props.onPress(); });
    await act(async () => { button(tEn('setUpSync')).props.onPress(); });
    assert.equal(showsCode(), false);

    // Start from Settings and open Sync while an automatic check is still running.
    await act(async () => { back(); });
    let automatic!: Promise<void>;
    await act(async () => { automatic = startAutomatic(true); });
    const indicator = () => tree.root.findAllByType('TouchableRipple').find(
      (item: any) => item.props.accessibilityLabel === tEn('syncInProgress'));
    assert.ok(indicator());
    await act(async () => { covered = true; tree.update(React.createElement(App)); });
    assert.equal(indicator(), undefined);
    await act(async () => { covered = false; tree.update(React.createElement(App)); });
    await act(async () => { indicator().props.onPress(); });
    assert.equal(button(tEn('syncInProgress')).props.disabled, true);
    await act(async () => { finishSync(); await automatic; });
    assert.equal(button(tEn('syncNow')).props.disabled, false);
    assert.doesNotMatch(JSON.stringify(tree.toJSON()), /Sync complete|Data from Google Drive/);

    await act(async () => { automatic = startAutomatic(false); });
    db.prepare("UPDATE dataset_generation SET generation=?").run("updated-by-drive");
    await act(async () => { finishSync(); await automatic; });
    assert.match(JSON.stringify(tree.toJSON()), /Data from Google Drive has been loaded/);

    await act(async () => { button(tEn('syncNow')).props.onPress(); });
    await act(async () => { back(); });
    assert.ok(indicator());
    await act(async () => { finishSync(); });
    assert.equal(indicator(), undefined);
    assert.match(JSON.stringify(tree.toJSON()), /Sync complete/);
    const dismiss = tree.root.findByProps({ accessibilityLabel: tEn('dismissNotification') });
    await act(async () => { dismiss.props.onPress(); });
    assert.doesNotMatch(JSON.stringify(tree.toJSON()), /Sync complete/);
    await act(async () => { row('Google Drive sync').props.onPress(); });

    requestCode = async () => ({ needsDeviceSecurity: true });
    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    assert.equal(showsCode(), false);
    assert.ok(JSON.stringify(tree.toJSON()).includes(tEn('syncCodeDeviceSecurity')));

    let verify!: (result: { code: string }) => void;
    const credential = new Promise<{ code: string }>(resolve => { verify = resolve; });
    requestCode = async canRead => { await credential; return readCode(canRead); };
    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    await act(async () => { covered = true; foreground('background'); tree.update(React.createElement(App)); });
    await act(async () => { verify({ code: 'FL1-test-code' }); });
    assert.equal(showsCode(), false);
    await act(async () => { covered = false; foreground('active'); tree.update(React.createElement(App)); });
    assert.equal(showsCode(), true);
    await act(async () => { button(tEn('copySyncCode')).props.onPress(); });
    assert.deepEqual(copiedCodes, [['FL1-test-code', { android: { isSensitive: true } }]]);
    await act(async () => { foreground('background'); });
    await act(async () => { foreground('active'); });
    assert.equal(showsCode(), false);

    let finishRead!: (result: { code: string }) => void;
    const pendingRead = new Promise<{ code: string }>(resolve => { finishRead = resolve; });
    requestCode = async canRead => await canRead() ? pendingRead : null;
    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    await act(async () => { foreground('background'); });
    await act(async () => { foreground('active'); });
    await act(async () => { finishRead({ code: 'FL1-test-code' }); });
    assert.equal(showsCode(), false, 'A pending secure storage read cannot redisplay the code after backgrounding');
    requestCode = readCode;

    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    assert.equal(showsCode(), true);
    await act(async () => assert.equal(hardwareBack?.(), true));
    await act(async () => { row('Google Drive sync').props.onPress(); });
    assert.equal(showsCode(), false);

    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    await act(async () => { covered = true; tree.update(React.createElement(App)); });
    assert.equal(showsCode(), false);
    await act(async () => { covered = false; tree.update(React.createElement(App)); });
    assert.equal(showsCode(), false);

    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    await act(async () => { button('Sign out of Google').props.onPress(); });
    assert.equal(showsCode(), false);
    assert.equal(showsEmail(), false);
    assert.ok(button('Sign in to Google'));
    await act(async () => { button(tEn('showSyncCode')).props.onPress(); });
    assert.equal(showsCode(), true);
    await act(async () => { button(tEn('hideSyncCode')).props.onPress(); });
    assert.equal(showsCode(), false);
    enrolled = false;
    discover = async () => ({ action: 'unlock' });
    guideDraft.writeGuideDraft(db, { id: 'new-guide', generation: datasetGeneration(db), route: 'cash' });
    await act(async () => { button('Sign in to Google').props.onPress(); });
    assert.equal(button(tEn('unlockAndSync')), undefined);
    assert.equal(submitCode, '');
    await act(async () => { button('Delete guide records and continue').props.onPress(); });
    assert.equal(guideDraft.readGuideDraft(db), null);
    const field = tree.root.findAllByType('Field').find((item: any) => item.props.label === tEn('syncCode'));
    assert.ok(field, 'Google sign-in discovers the dataset and asks for its code');
    await act(async () => { field.props.onChange('FL1-test-code'); });
    await act(async () => { button(tEn('unlockAndSync')).props.onPress(); });
    assert.equal(submitCode, 'FL1-test-code');
    assert.ok(button(tEn('showSyncCode')));
  } finally {
    await act(async () => tree.unmount());
  }
});
