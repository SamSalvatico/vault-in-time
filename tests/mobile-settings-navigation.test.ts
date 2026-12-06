import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openDatabase } from '@financial-life/data/node/db';
import * as disposalTax from '@financial-life/data/portable/sale-tax';
import { scheduleAutomaticSync } from '../packages/sync/src/automatic.ts';
import * as syncPresentation from '../packages/sync/src/presentation.ts';
import * as localization from '../packages/i18n/src/index.ts';

const appFile = new URL('../apps/mobile/App.tsx', import.meta.url);
const mobileRequire = createRequire(appFile);
const expoRequire = createRequire(realpathSync(mobileRequire.resolve('expo/package.json')));
const React = mobileRequire('react');
const { act, create } = mobileRequire('react-test-renderer');
const { transformSync } = expoRequire('@babel/core');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

test('phone Settings opens both guides, declares tax residence, and supports Back', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  let hardwareBack: (() => boolean) | undefined;
  let automaticSync = true;
  let signedIn = false;
  let enrolled = false;
  const approvalCommands: syncPresentation.DeviceApprovalCommand[] = [];
  const AndroidPairingHost = () => null;
  const sync = {
    status: () => ({ phase: 'not-connected', blocked: false, automaticSync, enrolled }),
    setAutomaticSync: (enabled: boolean) => { automaticSync = enabled; },
    isSignedIn: () => signedIn,
    recoveryCopies: () => [],
    deviceApproval: async (command: syncPresentation.DeviceApprovalCommand) => {
      approvalCommands.push(command);
      return { phase: 'list', requests: [] };
    },
  };
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': mobileRequire('react/jsx-runtime'),
    'expo-clipboard': { setStringAsync: async () => true },
    'react-native': {
      AppState: { currentState: 'active' },
      BackHandler: { addEventListener: (_event: string, handler: () => boolean) => {
        hardwareBack = handler;
        return { remove() { hardwareBack = undefined; } };
      } },
      Image: 'Image', StatusBar: 'StatusBar', View: 'View', Linking: { openURL() {} },
      useColorScheme: () => 'light', useWindowDimensions: () => ({ width: 360 }),
    },
    'react-native-paper': {
      Appbar: { Header: 'Header', Content: 'HeaderTitle', BackAction: 'BackAction' },
      BottomNavigation: { Bar: 'BottomBar' },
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
    '@financial-life/sync/automatic': { scheduleAutomaticSync },
    '@financial-life/sync/presentation': syncPresentation,
    '@financial-life/sync/access': mobileRequire('@financial-life/sync/access'),
    '@financial-life/data/portable/sale-tax': disposalTax,
    '@financial-life/data/portable/sample-portfolio-preference': mobileRequire('@financial-life/data/portable/sample-portfolio-preference'),
    '@financial-life/domain/instrument-guide': mobileRequire('@financial-life/domain/instrument-guide'),
    '@financial-life/domain/input': mobileRequire('@financial-life/domain/input'),
    '@financial-life/domain/sale-tax': mobileRequire('@financial-life/domain/sale-tax'),
    './src/storage': { readConfiguration: () => ({}) },
    './src/sync/runtime': {
      openCompanionDatabase: () => db, mobileSync: () => sync,
    },
    '../sync/android-device-pairing': { AndroidPairingHost },
    './src/components': { Page: 'Page', Section: 'Section', Notice: 'Notice', Field: 'Field', styles: { grow: { flex: 1 } } },
    './src/theme': { ledgerTheme: () => ({}), signal: { graphite: '#20232B', navigationText: '#CDD1DA' } },
    './src/AppUnlock': { AppUnlock: 'AppUnlock', useAppUnlock: () => ({ enabled: true, covered: false }) },
    '@financial-life/i18n': localization,
    './src/AppLanguage': {
      AppLanguageProvider: ({ children }: any) => children, AppLanguageControl: () => null,
      useAppLanguage: () => ({ language: 'en', t: localization.createTranslator('en') }),
    },
    './src/transfer': { pruneStagedExports() {} },
    './src/screens/Overview': { Overview: 'Overview' },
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
    new Function('require', 'exports', code)((name: string) => {
      if (['./src/screens/Settings', './src/screens/InstrumentGuide', './src/screens/SharedTaxRules'].includes(name)) return load(new URL(name + '.tsx', appFile));
      const aliases: Record<string, string> = {
        '../components': './src/components', '../AppUnlock': './src/AppUnlock',
        '../AppLanguage': './src/AppLanguage',
        '../sync/runtime': './src/sync/runtime', '../transfer': './src/transfer',
      };
      const dependency = aliases[name] ?? name;
      assert.ok(dependency in modules, `Unexpected dependency: ${name}`);
      return modules[dependency];
    }, exports);
    return exports;
  }

  const syncScreen = load(new URL('./src/screens/Sync.tsx', appFile));
  modules['./src/screens/Sync'] = syncScreen;
  let tree: any;
  await act(async () => { tree = create(React.createElement(load(appFile).default)); });
  try {
    const bar = tree.root.findByType('BottomBar');
    const routes: { key: string; title: string }[] = bar.props.navigationState.routes;
    assert.deepEqual(routes.map(route => route.title), ['Overview', 'Records', 'Prices', 'Settings']);
    const route = routes.find(tab => tab.key === 'settings');
    assert.ok(route);
    const title = () => tree.root.findByType('HeaderTitle').props.title;
    const row = (label: string) => tree.root.findAllByType('ListItem').find((item: any) => item.props.title === label);
    const setting = (label: string) => tree.root.findAllByType('Switch').find((item: any) => item.props.accessibilityLabel === label);

    await act(async () => { bar.props.onTabPress({ route }); });

    assert.equal(tree.root.findAllByType('Header').length, 0);
    assert.ok(setting('App unlock'));

    const sampleButton = (label: string) => tree.root.findAllByType('Button').find((item: any) => item.props.children === label);
    const overview = () => tree.root.findByType('Overview');
    assert.equal(overview().props.samplePortfolioEnabled, true);
    await act(async () => { sampleButton('Disable sample portfolio').props.onPress(); });
    assert.equal(overview().props.samplePortfolioEnabled, false);
    await act(async () => tree.unmount());
    await act(async () => { tree = create(React.createElement(load(appFile).default)); });
    assert.equal(overview().props.samplePortfolioEnabled, false);
    await act(async () => { tree.root.findByType('BottomBar').props.onTabPress({ route }); });
    await act(async () => { sampleButton('Enable sample portfolio').props.onPress(); });
    assert.equal(overview().props.samplePortfolioEnabled, true);

    await act(async () => { row('Google Drive sync').props.onPress(); });
    assert.equal(title(), 'Google Drive sync');
    assert.ok(tree.root.findByType(syncScreen.Sync).parent.props.style.every((style: { display?: string } | undefined) => style?.display !== 'none'));
    assert.equal(setting('Automatic sync').props.value, true);
    await act(async () => { setting('Automatic sync').props.onValueChange(false); });
    assert.equal(setting('Automatic sync').props.value, false);
    const active = tree.root.findByType('BottomBar').props.navigationState;
    assert.equal(active.routes[active.index].key, 'settings');
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.ok(setting('App unlock'));

    await act(async () => { row('Import & export').props.onPress(); });
    assert.equal(title(), 'Import & export');
    assert.equal(tree.root.findAllByType('TransferScreen').length, 1);
    await act(async () => { tree.root.findByType('BackAction').props.onPress(); });
    assert.ok(setting('App unlock'));

    await act(async () => { row('Instrument guide').props.onPress(); });
    assert.equal(title(), 'Instrument guide');
    const exampleLinks = tree.root.findAllByType('Button').filter((item: any) => item.props.accessibilityRole === 'link');
    assert.ok(exampleLinks.length >= 7);
    assert.match(JSON.stringify(tree.toJSON()), /DE000A28M8D0/);
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.ok(setting('App unlock'));

    const rules = row('Shared tax rules');
    assert.ok(rules);
    await act(async () => { rules.props.onPress(); });
    assert.equal(title(), 'Shared tax rules');
    const ruleContent = JSON.stringify(tree.toJSON());
    assert.match(ruleContent, /12\.5%/);
    assert.match(ruleContent, /48\.08%/);
    await act(async () => assert.equal(hardwareBack?.(), true));
    assert.ok(setting('App unlock'));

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
    assert.equal(tree.root.findAllByType('Header').length, 0);
    await act(async () => { tree.root.findByType('Overview').props.onOpenSync(); });
    assert.equal(title(), 'Google Drive sync');
    assert.equal(setting('Automatic sync').props.value, false);
    await act(async () => { setting('Automatic sync').props.onValueChange(true); });
    assert.equal(setting('Automatic sync').props.value, true);

    t.mock.timers.enable({ apis: ['setTimeout'] });
    signedIn = enrolled = true;
    await act(async () => assert.equal(hardwareBack?.(), true));
    await act(async () => { t.mock.timers.tick(1000); });
    assert.deepEqual(approvalCommands, [], 'Sync does not poll after leaving the screen');

    await act(async () => { row('Google Drive sync').props.onPress(); });
    await act(async () => { t.mock.timers.tick(1000); });
    assert.deepEqual(approvalCommands, [{ type: 'list' }]);
    const host = tree.root.findByType(AndroidPairingHost);
    await act(async () => assert.equal(hardwareBack?.(), true));
    await act(async () => { t.mock.timers.tick(6000); });
    assert.deepEqual(approvalCommands, [{ type: 'list' }]);
    assert.equal(tree.root.findByType(AndroidPairingHost), host, 'Navigation preserves the native pairing session');
  } finally {
    await act(async () => tree.unmount());
  }
});
