import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openDatabase } from '@financial-life/data/node/db';
import { createMetadata, listRecords, mutateRecord, saveBatch } from '@financial-life/data/portable/records';
import { createBackupService, datasetGeneration } from '@financial-life/data/portable/backups';
import { fetchPrices } from '@financial-life/data/portable/prices';
import { createPricingSettings } from '@financial-life/data/portable/pricing-settings';
import { setSamplePortfolioEnabled } from '@financial-life/data/portable/sample-portfolio-preference';
import * as walkthrough from '../apps/mobile/src/walkthrough.ts';
import { initializeReplica, replicaStatus } from '../packages/sync/src/local.ts';
import * as guideDraft from '../apps/mobile/src/guide-draft.ts';
import * as guidePortfolio from '../apps/mobile/src/guide-portfolio.ts';
import * as forms from '../apps/mobile/src/forms.ts';
import * as overviewData from '../apps/mobile/src/overview-data.ts';
import * as localization from '../packages/i18n/src/index.ts';

const app = new URL('../apps/mobile/App.tsx', import.meta.url);
const mobileRequire = createRequire(app);
const expoRequire = createRequire(realpathSync(mobileRequire.resolve('expo/package.json')));
const React = mobileRequire('react');
const { act, create } = mobileRequire('react-test-renderer');
const { transformSync } = expoRequire('@babel/core');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const backListeners = new Set<() => boolean>();
const appFiles = new Set([
  'SyncFeedback', 'Pensions', 'WalkthroughUI', 'useWalkthrough', 'Editor', 'GetStarted', 'Overview', 'UpdateValues', 'Records', 'Prices', 'Settings', 'GuideReplacementChoice', 'Welcome',
]);

function load(screen: string, modules: Record<string, unknown> = {}, cache = new Map<string, unknown>()) {
  const file = new URL(screen, app);
  if (cache.has(file.href)) return cache.get(file.href) as any;
  const defaults: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': mobileRequire('react/jsx-runtime'),
    'react-native': { View: 'View', Image: 'Image', ScrollView: 'ScrollView', StatusBar: 'StatusBar', KeyboardAvoidingView: 'KeyboardAvoidingView',
      StyleSheet: { hairlineWidth: 1, create: (rules: object) => rules },
      Modal: ({ visible, children }: any) => visible ? children : null, Platform: { OS: 'android' }, AppState: { currentState: 'active' },
      AccessibilityInfo: { announceForAccessibility() {} }, Keyboard: { dismiss() {} }, useColorScheme: () => 'light', useWindowDimensions: () => ({ width: 360, fontScale: 1 }),
      BackHandler: { addEventListener: (_name: string, listener: () => boolean) => {
        backListeners.add(listener); return { remove: () => backListeners.delete(listener) };
      } } },
    'react-native-paper': { Text: 'Text', Button: 'Button', IconButton: 'IconButton', Divider: 'Divider', Checkbox: { Item: 'Checkbox' },
      Appbar: { Header: 'Header', Content: 'HeaderContent', BackAction: 'BackAction' }, Drawer: { Item: 'DrawerItem' },
      Searchbar: 'Searchbar', SegmentedButtons: 'SegmentedButtons', List: { Item: 'ListItem', Icon: 'ListIcon' }, Switch: 'Switch', Icon: 'Icon',
      BottomNavigation: { Bar: (props: any) => React.createElement('Navigation', props, props.navigationState.routes.map((route: any) => {
        const tab = { key: route.key, route, accessibilityLabel: route.title, onPress: () => props.onTabPress({ route }), children: route.title };
        return props.renderTouchable ? props.renderTouchable(tab) : React.createElement('TouchableRipple', tab);
      })) }, TouchableRipple: 'TouchableRipple', PaperProvider: ({ children }: any) => children, useTheme: () => ({ colors: modules.themeColors ?? {} }) },
    'react-native-safe-area-context': { SafeAreaProvider: React.Fragment, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'react-native-reanimated': { useReducedMotion: () => false },
    'react-native-gesture-handler': { GestureHandlerRootView: 'View' },
    '@expo/vector-icons/MaterialCommunityIcons': 'Icon',
    '@financial-life/sync/automatic': { scheduleAutomaticSync: () => () => {} },
    'expo-crypto': { randomUUID: () => 'guide-id' },
    'expo-clipboard': { setStringAsync: async () => true },
    '@financial-life/i18n': localization,
    AppLanguage: { AppLanguageProvider: React.Fragment, AppLanguageControl: 'AppLanguageControl',
      useAppLanguage: () => ({ language: 'en', t: localization.createTranslator('en') }) },
    AppUnlock: { AppUnlock: React.Fragment, useAppUnlock: () => ({ covered: false }) },
    components: {
      Page: 'Page', Section: 'Section', Field: 'Field', Choice: 'Choice', SearchChoice: 'SearchChoice', Notice: 'Notice', Row: 'Row',
      EmptyState: ({ afterTitle, children, ...props }: any) => React.createElement('EmptyState', props, afterTitle, children),
      Action: 'Action', PrimaryAction: 'PrimaryAction', ErrorMessage: (error: Error) => error.message, styles: {},
      confirm: modules.confirmDialog ?? ((_t: unknown, _label: string, _message: string, confirm: () => void) => confirm()),
    },
    storage: { openLocalDatabase: () => openDatabase(':memory:'), today: () => '2026-11-01', readConfiguration: () => ({}) },
    'guide-draft': guideDraft,
    'guide-portfolio': guidePortfolio,
    forms: forms,
    'overview-data': overviewData,
    'react-native-svg': { __esModule: true, default:'Svg', Circle:'Circle', Polyline:'Polyline', Line:'Line' },
    OverviewCharts: { exposureColor: ()=>'blue', AllocationRows: 'AllocationRows', AllocationMix: 'AllocationMix', HistoryChart: 'HistoryChart' },
    PortfolioDetails: { PortfolioDetails: 'PortfolioDetails' },
    theme: { signal: {}, space: () => 0, ledgerTheme: () => ({}) },
    errors: { ErrorMessage: (error: Error) => error.message },
    walkthrough,
    transfer: { pruneStagedExports: () => {}, },
    InstrumentGuide: { InstrumentGuide: 'InstrumentGuide' }, SharedTaxRules: { SharedTaxRules: 'SharedTaxRules' },
    PricingSettings: { PricingSettings: 'PricingSettings' }, Sync: { Sync: 'SyncScreen' },
    './src/screens/Transfer': { Transfer: 'Transfer' },

  };
  const { code } = transformSync(readFileSync(file, 'utf8'), {
    filename: file.pathname, configFile: false, babelrc: false,
    presets: [expoRequire.resolve('@babel/preset-typescript')],
    plugins: [[expoRequire.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], expoRequire.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const exports = {};
  new Function('require', 'exports', code)((name: string) => {
    if (!name.startsWith('.')) return defaults[name] ?? mobileRequire(name);
    if (name.endsWith('.png')) return name;
    const base = name.split('/').at(-1)!;
    return modules[name] ?? modules[base] ?? defaults[name] ?? defaults[base]
      ?? (appFiles.has(base) ? load(new URL(`${name}.tsx`, file).href.replace('/useWalkthrough.tsx', '/useWalkthrough.ts'), modules, cache) : mobileRequire(name));
  }, exports);
  cache.set(file.href, exports);
  return exports as any;
}

function findAction(tree: any, label: string) {
  const action = tree.root.findAll((node: any) => typeof node.type === 'string'
    && ['Action', 'PrimaryAction', 'Button', 'ListItem', 'TouchableRipple'].includes(node.type) && (node.props.children === label || node.props.title === label || node.props.label === label || node.props.accessibilityLabel === label))[0];
  assert.ok(action, `Expected action ${label}`);
  return action;
}

function press(tree: any, label: string) {
  const action = findAction(tree, label);
  assert.equal(action.props.disabled === true, false, `${label} is disabled`);
  act(() => { action.props.onPress(); });
}

function openRecordTypeSelector(tree: any) {
  const selector = tree.root.findAllByType('TouchableRipple').find((node: any) =>
    node.props.accessibilityLabel?.startsWith('Record type: '));
  assert.ok(selector, 'Expected the active record type selector');
  act(() => selector.props.onPress());
}

function selectRecordType(tree: any, label: string) {
  openRecordTypeSelector(tree);
  press(tree, label);
}

function field(tree: any, label: string, value: string) {
  act(() => tree.root.findAllByType('Field').find((node: any) => node.props.label === label).props.onChange(value));
}

test('a backup restore resolves a guide draft before normal replacement confirmation', async t => {
  const db = openDatabase(':memory:');
  const incoming = openDatabase(':memory:');
  t.after(() => { db.close(); incoming.close(); });
  initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  const config = { staleDays: 7, priceDateGapDays: 5 };
  const backups = createBackupService(() => openDatabase(':memory:'), '0.1.0');
  createMetadata(incoming, 'accounts', { name: 'Restored bank', institution: 'Example', kind: 'bank', holdsCash: true });
  const backup = backups.createBackup(incoming, config);
  const draft: guideDraft.GuideDraft = { id: 'existing-draft', generation: datasetGeneration(db), route: 'cash' };
  guideDraft.writeGuideDraft(db, draft);
  const { Transfer } = load('./src/screens/Transfer.tsx', {
    storage: { backups }, '../transfer': { pickBackup: async () => backup },
  });
  let tree: any;
  let returned = false;
  function TransferFixture() {
    const [, refresh] = React.useState(0);
    return React.createElement(Transfer, { db, config, onChanged: () => refresh((revision: number) => revision + 1), onReturnToGuide: () => { returned = true; } });
  }
  await act(async () => { tree = create(React.createElement(TransferFixture)); });
  const tEn = localization.createTranslator('en');
  await act(async () => tree.root.findAllByType('Button').find((node: any) => node.props.children === tEn('chooseJsonBackup')).props.onPress());
  press(tree, 'Return to guide');
  assert.equal(returned, true);
  assert.deepEqual(guideDraft.readGuideDraft(db), draft);
  assert.deepEqual(listRecords(db, 'accounts'), []);
  await act(async () => findAction(tree, 'Delete guide records and continue').props.onPress());
  assert.equal(guideDraft.readGuideDraft(db), null);
  const button = () => tree.root.findAllByType('Button').find((node: any) => node.props.children === tEn('replaceLocalDataset'));
  assert.equal(button().props.disabled, true);
  act(() => tree.root.findByType('Checkbox').props.onPress());
  guideDraft.writeGuideDraft(db, draft);
  await act(async () => button().props.onPress());
  assert.deepEqual(listRecords(db, 'accounts'), []);
  assert.deepEqual(guideDraft.readGuideDraft(db), draft);
  await act(async () => findAction(tree, 'Delete guide records and continue').props.onPress());
  act(() => tree.root.findByType('Checkbox').props.onPress());
  await act(async () => button().props.onPress());
  assert.equal(listRecords(db, 'accounts')[0].name, 'Restored bank');
  act(() => tree.unmount());
});

function mobileFixture(t: { after: (fn: () => void) => void }, modules: Record<string, unknown> = {}) {
  const db = openDatabase(':memory:');
  initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  const { default: App } = load('./App.tsx', {
    ...modules,
    './src/sync/runtime': { openCompanionDatabase: () => db, mobileSync: () => ({ status: () => replicaStatus(db) }) },
  });
  let tree: any;
  const mount = () => { act(() => { tree = create(React.createElement(App)); }); return tree; };
  function unmount() { if (tree) { act(() => tree.unmount()); tree = undefined; } }
  t.after(() => { unmount(); db.close(); });
  return { db, mount, unmount, refresh: () => act(() => tree.update(React.createElement(App))) };
}

function tab(tree: any, label: string) {
  const control = tree.root.findAllByType('TouchableRipple').find((node: any) => node.props.accessibilityLabel === label);
  assert.ok(control, `Expected enabled tab ${label}`);
  act(() => control.props.onPress());
}

function back() {
  act(() => assert.equal([...backListeners].at(-1)?.(), true));
}

function output(tree: any): string {
  return JSON.stringify(tree.toJSON());
}

test('a fresh install opens Welcome once and an empty Overview guides users after they skip it', t => {
  const fixture = mobileFixture(t);
  let tree = fixture.mount();
  assert.match(output(tree), /Welcome to Vault In Time/);
  assert.equal(tree.root.findAllByType('Navigation').length, 0);
  back();
  assert.match(output(tree), /No portfolio records yet/);
  assert.ok(findAction(tree, 'Getting started'));
  assert.doesNotMatch(output(tree), /Open Records/);
  assert.equal(tree.root.findByType('EmptyState').children[0].type, 'AppLanguageControl');
  fixture.unmount();
  tree = fixture.mount();
  assert.doesNotMatch(output(tree), /Welcome to Vault In Time/);
  assert.match(output(tree), /No portfolio records yet/);
  tab(tree, 'Records');
  assert.ok(tree.root.findAllByType('Text').some((node: any) => node.props.accessibilityRole === 'header' && node.props.children === 'Records'));
});

test('a saved guide draft opens Overview with an action to continue', t => {
  const { db, mount } = mobileFixture(t);
  guideDraft.writeGuideDraft(db, { id: 'existing-draft', generation: datasetGeneration(db), route: 'cash' });
  const tree = mount();
  assert.doesNotMatch(output(tree), /Welcome to Vault In Time/);
  press(tree, 'Continue setup');
  assert.ok(findAction(tree, 'Resume: Record a cash balance'));
});

test('Welcome opens the existing backup and sync pages', t => {
  for (const [action, title] of [
    ['Restore a backup', 'Import & export'],
    ['Connect another device', 'Google Drive sync'],
  ]) {
    const tree = mobileFixture(t).mount();
    press(tree, action);
    assert.equal(tree.root.findByType('HeaderContent').props.title, title);
  }
});

test('Prices with no instruments takes the user directly to Instruments', t => {
  const tree = mobileFixture(t).mount();
  press(tree, 'Explore the app');
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  assert.ok(findAction(tree, 'Open pricing settings'));
  press(tree, 'Open Instruments');
  assert.equal(findAction(tree, 'Record type: Instruments').props.accessibilityState.expanded, false);
  assert.ok(findAction(tree, 'Add instrument'));
});

test('Records opens price history newest first and filters by instrument', t => {
  const { db, mount } = mobileFixture(t);
  const shares = createMetadata(db, 'instruments', { name: 'Shares', assetType: 'stock', quotation: 'per-unit' });
  const bond = createMetadata(db, 'instruments', { name: 'Bond', assetType: 'bond', quotation: 'percentage' });
  saveBatch(db, { kind: 'prices', rows: [
    { instrumentId: shares.id, date: '2026-10-25', quote: '105.25' },
    { instrumentId: bond.id, date: '2026-10-30', quote: '99.75' },
    { instrumentId: shares.id, date: '2026-10-28', quote: '104.25' },
  ] });
  const tree = mount();
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  const prices = () => tree.root.findAllByType('Row').map((row: any) => row.findByType('Text').props.children);
  assert.equal(prices().length, 3);
  assert.match(prices()[0], /99\.75.*%/);
  assert.match(prices()[1], /104\.25.*EUR/);
  assert.match(prices()[2], /105\.25.*EUR/);
  assert.ok(findAction(tree, 'Add price'));
  assert.ok(findAction(tree, 'Fetch quotes'));
  const filter = tree.root.findByType('SearchChoice');
  act(() => filter.props.onChange(shares.id));
  assert.equal(prices().length, 2);
  assert.ok(prices().every((price: string) => price.includes('EUR')));
});

test('Android Back protects an unfinished manual price', t => {
  let discard: (() => void) | undefined;
  const { db, mount } = mobileFixture(t, {
    confirmDialog: (_t: unknown, title: string, _message: string, accept: () => void) => {
      assert.equal(title, 'Discard changes?');
      discard = accept;
    },
  });
  createMetadata(db, 'instruments', { name: 'Shares', assetType: 'stock', quotation: 'per-unit' });
  const tree = mount();
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  press(tree, 'Add price');
  field(tree, 'Quote (instrument quotation convention)', '123.45');
  back();
  assert.ok(discard);
  assert.equal(tree.root.findAllByType('Field').find((node: any) => node.props.value === '123.45').props.value, '123.45');
  act(() => discard!());
  assert.equal(tree.root.findAllByType('Field').length, 0);
  assert.deepEqual(listRecords(db, 'prices'), []);
});

test('Saving a manual observation returns to the same filtered history', async t => {
  const { db, mount } = mobileFixture(t);
  const instrument = createMetadata(db, 'instruments', { name: 'Shares', assetType: 'stock', quotation: 'per-unit' });
  const tree = mount();
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  act(() => tree.root.findByType('SearchChoice').props.onChange(instrument.id));
  press(tree, 'Add price');
  field(tree, 'Quote (instrument quotation convention)', '123.45');
  press(tree, 'Open pricing settings');
  back();
  await act(async () => findAction(tree, 'Save manual price').props.onPress());
  assert.equal(tree.root.findByType('SearchChoice').props.value, instrument.id);
  assert.match(output(tree), /1 price observation saved/);
  assert.equal(listRecords(db, 'prices')[0].quote, '123.45');
});

test('editing a saved price keeps the observation on its instrument and date', async t => {
  const { db, mount } = mobileFixture(t);
  const instrument = createMetadata(db, 'instruments', { name: 'Shares', assetType: 'stock', quotation: 'per-unit' });
  saveBatch(db, { kind: 'prices', rows: [{ instrumentId: instrument.id, date: '2026-10-25', quote: '105.25' }] });
  const tree = mount();
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  press(tree, 'View and edit');
  const quoteField = tree.root.findByType('Field');
  assert.equal(quoteField.props.value, '105.25');
  act(() => quoteField.props.onChange('106.25'));
  await act(async () => findAction(tree, 'Save manual price').props.onPress());
  assert.deepEqual(listRecords(db, 'prices'), [
    { instrumentId: instrument.id, date: '2026-10-25', quote: '106.25' },
  ]);
});

test('Pricing Settings preserves a cached quote review without saving it', async t => {
  let discard: (() => void) | undefined;
  const { db, mount } = mobileFixture(t, {
    confirmDialog: (_t: unknown, title: string, _message: string, accept: () => void) => {
      assert.equal(title, 'Discard changes?');
      discard = accept;
    },
  });
  const instrument = createMetadata(db, 'instruments', { name: 'Shares', assetType: 'stock', quotation: 'per-unit',
    eodhdTicker: 'TEST', eodhdExchange: 'MI', eodhdQuotationConfirmed: true });
  await fetchPrices(db, [instrument.id], '2026-11-01', 0, async () => ({ date: '2026-11-01', quote: '123.45' }));
  const tree = mount();
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  press(tree, 'Fetch quotes');
  act(() => tree.root.findByType('Checkbox').props.onPress());
  await act(async () => findAction(tree, 'Review cached quotes offline').props.onPress());
  assert.equal(findAction(tree, 'Save reviewed prices').props.disabled, false);
  press(tree, 'Open pricing settings');
  assert.equal(tree.root.findAllByType('PricingSettings').length, 1);
  back();
  assert.equal(tree.root.findAllByType('PricingSettings').length, 0);
  assert.equal(findAction(tree, 'Save reviewed prices').props.disabled, false);
  back();
  assert.ok(discard);
  act(() => discard!());
  assert.deepEqual(listRecords(db, 'prices'), []);
});

test('a running quote fetch keeps the price date fixed through review and save', async t => {
  const { db, mount } = mobileFixture(t);
  const instrument = createMetadata(db, 'instruments', { name: 'Shares', assetType: 'stock', quotation: 'per-unit',
    eodhdTicker: 'TEST', eodhdExchange: 'MI', eodhdQuotationConfirmed: true });
  createPricingSettings(db).saveLocalKey('fixture-key');
  let resolveProvider!: (response: Response) => void;
  const provider = new Promise<Response>(resolve => { resolveProvider = resolve; });
  let providerStarted!: () => void;
  const fetching = new Promise<void>(resolve => { providerStarted = resolve; });
  t.mock.method(globalThis, 'fetch', (url: URL) => {
    if (url.pathname.includes('exchange-symbol-list')) {
      return Promise.resolve(Response.json([{ Code: 'TEST', Currency: 'EUR' }]));
    }
    providerStarted();
    return provider;
  });
  const tree = mount();
  tab(tree, 'Records');
  selectRecordType(tree, 'Prices');
  press(tree, 'Fetch quotes');
  act(() => tree.root.findByType('Checkbox').props.onPress());
  press(tree, 'Fetch and review quotes');
  await act(async () => { await fetching; });
  try {
    const dateField = tree.root.findByType('Field');
    assert.equal(dateField.props.disabled, true);
  } finally {
    await act(async () => { resolveProvider(Response.json([{ date: '2026-11-01', close: 123.45 }])); });
  }
  await act(async () => findAction(tree, 'Save reviewed prices').props.onPress());
  assert.deepEqual(listRecords(db, 'prices'), [
    { instrumentId: instrument.id, date: '2026-11-01', quote: '123.45' },
  ]);
});

test('Update values passes the valuation date to cached quote review and waits for a save selection', async t => {
  const { db, mount } = mobileFixture(t);
  const account = createMetadata(db, 'accounts', { name: 'Broker', institution: 'Example', kind: 'broker', holdsCash: false });
  const instruments = ['Available ETF', 'Unavailable ETF'].map((name, index) => createMetadata(db, 'instruments', {
    name, assetType: 'etf', quotation: 'per-unit', eodhdTicker: 'TEST' + index, eodhdExchange: 'MI', eodhdQuotationConfirmed: true,
  }));
  saveBatch(db, { kind: 'transactions', rows: instruments.map(({ id: instrumentId }) => ({
    accountId: account.id, instrumentId, date: '2026-10-25', action: 'buy', quantity: '1', quote: '10', fee: '0',
  })) });
  db.exec('DELETE FROM prices');
  createPricingSettings(db).saveLocalKey('fixture-key');
  await fetchPrices(db, [instruments[0].id], '2026-11-01', 0, async () => ({ date: '2026-11-01', quote: '15' }));

  const tree = mount();
  press(tree, 'Update values');
  press(tree, 'Fetch quotes');
  assert.equal(tree.root.findByType('Field').props.value, '2026-11-01');
  for (const checkbox of tree.root.findAllByType('Checkbox')) act(() => checkbox.props.onPress());
  await act(async () => findAction(tree, 'Review cached quotes offline').props.onPress());
  assert.equal(findAction(tree, 'Save reviewed prices').props.disabled, true);
  assert.deepEqual(listRecords(db, 'prices'), []);
  const selection = tree.root.findAllByType('Checkbox').find((node: any) => node.props.label === 'Save price');
  assert.ok(selection);
  act(() => selection.props.onPress());
  await act(async () => findAction(tree, 'Save reviewed prices').props.onPress());
  assert.deepEqual(listRecords(db, 'prices'), [{ instrumentId: instruments[0].id, date: '2026-11-01', quote: '15' }]);
  assert.match(output(tree), /Saved this visit/);
  assert.match(output(tree), /1 missing value/);
  assert.ok(findAction(tree, 'Add price · Unavailable ETF'));
});

test('empty record types use the shared empty state with their own add action', t => {
  const { mount } = mobileFixture(t);
  const tree = mount();
  press(tree, 'Explore the app');
  tab(tree, 'Records');
  for (const [type, title, action] of [
    ['Accounts', 'No accounts yet', 'Add account'],
    ['Instruments', 'No instruments yet', 'Add instrument'],
    ['Cash', 'No cash balances yet', 'Add cash snapshot'],
    ['Pension funds', 'Pension funds', 'Add pension fund'],
    ['Transactions', 'No transactions yet', 'Add transaction'],
  ]) {
    selectRecordType(tree, type);
    assert.equal(findAction(tree, `Record type: ${type}`).props.accessibilityState.expanded, false);
    openRecordTypeSelector(tree);
    const tabs = tree.root.findAllByType('TouchableRipple').filter((node: any) => node.props.accessibilityRole === 'tab');
    assert.equal(tabs.length, 6);
    assert.deepEqual(tabs.filter((node: any) => node.props.accessibilityState.selected).map((node: any) => node.props.accessibilityLabel), [type]);
    const empty = tree.root.findAllByType('EmptyState').find((node: any) => node.props.title === title);
    assert.ok(empty, `Expected empty state for ${type}`);
    assert.equal(findAction(tree, action).type, 'PrimaryAction');
    assert.equal(tree.root.findAllByType('Searchbar').length, 0);
    back();
    assert.equal(findAction(tree, `Record type: ${type}`).props.accessibilityState.expanded, false);
  }
  openRecordTypeSelector(tree);
  const selector = tree.root.findByProps({ accessibilityRole: 'tablist' });
  const tabsPerRow = () => selector.children.map((row: any) => row.findAllByType('TouchableRipple').length);
  assert.deepEqual(tabsPerRow(), [2, 2, 2]);
  act(() => selector.parent.props.onLayout({ nativeEvent: { layout: { width: 672 } } }));
  assert.deepEqual(tabsPerRow(), [5, 1]);
  assert.equal(findAction(tree, 'Transactions').props.accessibilityState.selected, true);
});

test('a search with no matching records offers a way back to the full list', t => {
  const { db, mount } = mobileFixture(t);
  createMetadata(db, 'accounts', { name: 'Main bank', institution: 'Example', kind: 'bank', holdsCash: true });
  const tree = mount();
  tab(tree, 'Records');
  act(() => tree.root.findByType('Searchbar').props.onChangeText('unmatched'));
  const empty = tree.root.findAllByType('EmptyState').find((node: any) => node.props.title === 'No records match this search.');
  assert.ok(empty);
  press(tree, 'Clear search');
  assert.match(output(tree), /Main bank/);
});

test('the dark walkthrough header leads with the instruction and pairs its actions with a neutral surface', t => {
  const { WalkthroughBanner } = load('./src/WalkthroughUI.tsx', {
    themeColors: { background: '#16181e', onSurface: '#f1f2f4', secondaryContainer: '#f4d53f', onSecondaryContainer: '#20232b' },
  });
  let tree: any;
  act(() => { tree = create(React.createElement(WalkthroughBanner, {
    position: { target: 'records', step: 'account' }, error: '', blocked: false, leadingInset: 200, onExit() {}, onSkipCash() {},
  })); });
  t.after(() => act(() => tree.unmount()));
  const translate = localization.createTranslator('en');
  const text = tree.root.findAllByType('Text');
  assert.deepEqual(text.map((node: any) => node.props.children),
    [translate('guideOpenRecords'), translate('guideExit'), translate('guideSkipCash')]);
  const headerStyle = tree.root.findAllByType('View')[0].props.style;
  assert.equal(headerStyle.backgroundColor, '#16181e');
  assert.equal(headerStyle.paddingStart - headerStyle.paddingEnd, 200);
  assert.ok(text.every((node: any) => node.props.style.color === '#f1f2f4'));
});

test('first cash guide blocks other paths and saves a zero balance only after Keep', t => {
  const { db, mount } = mobileFixture(t);
  const tree = mount();
  assert.doesNotMatch(output(tree), /Try sample portfolio/);
  assert.match(output(tree), /Restore a backup/);
  assert.match(output(tree), /Connect another device/);
  assert.equal(tree.root.findAllByType('AppLanguageControl').length, 1);
  press(tree, 'Start guided setup');
  assert.doesNotMatch(output(tree), /Exit walkthrough/);
  press(tree, 'Record a cash balance');
  assert.equal(tree.root.findAllByType('AppLanguageControl').length, 0);
  assert.deepEqual(tree.root.findAllByType('TouchableRipple').filter((node: any) => node.props.route === undefined && node.props.children === 'Records').map((node: any) => node.props.accessibilityLabel), ['Records']);
  const nav = tree.root.findByType('Navigation');
  act(() => nav.props.onTabPress({ route: { key: 'settings' } }));
  assert.match(output(tree), /Open Records/);
  tab(tree, 'Records');
  assert.equal(findAction(tree, 'Transactions').props.disabled, true);
  assert.equal(findAction(tree, 'Transactions').props.onPress, undefined);
  assert.equal(findAction(tree, 'Add account').props.disabled, true);
  press(tree, 'Accounts');
  press(tree, 'Add account');
  assert.match(output(tree), /Exit walkthrough/);
  assert.equal(tree.root.findAllByType('BackAction').length, 0);
  field(tree, 'Name', 'Bank account');
  field(tree, 'Institution', 'Bank');
  press(tree, 'Save account');
  press(tree, 'Cash');
  press(tree, 'Add cash snapshot');
  field(tree, 'End-of-day cash balance (EUR)', '0');
  press(tree, 'Save cash snapshot');
  tab(tree, 'Overview');
  assert.match(output(tree), /Bank account/);
  assert.match(output(tree), new RegExp('Balance date 01/11/2026'));
  assert.match(output(tree), /0\.00 EUR/);
  assert.deepEqual(listRecords(db, 'cash'), []);
  assert.deepEqual(listRecords(db, 'accounts'), []);
  press(tree, 'Keep records');
  assert.equal(guideDraft.readGuideDraft(db), null);
  assert.equal(listRecords(db, 'cash')[0].balance, '0');
  assert.equal(listRecords(db, 'accounts').length, 1);
  assert.equal(tree.root.findAllByType('AppLanguageControl').length, 0);
  assert.doesNotMatch(output(tree), /Exit walkthrough/);
});

test('Settings opens both guides on an existing portfolio with the old sample preference', t => {
  const fixture = mobileFixture(t);
  setSamplePortfolioEnabled(fixture.db, true);
  const account = createMetadata(fixture.db, 'accounts', { name: 'Broker', institution: 'Example', kind: 'broker', holdsCash: true });
  createMetadata(fixture.db, 'accounts', { name: 'Bank', institution: 'Example', kind: 'bank', holdsCash: true });
  const instrument = createMetadata(fixture.db, 'instruments', { name: 'Bond', assetType: 'bond', exposure: 'government-bonds', quotation: 'percentage' });
  saveBatch(fixture.db, { kind: 'cash', rows: [{ accountId: account.id, date: '2026-10-30', balance: '250' }] });
  let tree = fixture.mount();
  assert.match(output(tree), /250\.00/);
  assert.doesNotMatch(output(tree), /Try sample portfolio/);
  tab(tree, 'Settings');
  press(tree, 'Getting started');
  assert.doesNotMatch(output(tree), /Exit walkthrough/);
  press(tree, 'Record a cash balance');
  tab(tree, 'Records');
  press(tree, 'Accounts');
  assert.ok(findAction(tree, 'Use Bank'));
  press(tree, 'Exit walkthrough');
  tab(tree, 'Settings');
  press(tree, 'Getting started');
  press(tree, 'Record an investment purchase');
  tab(tree, 'Records');
  press(tree, 'Accounts');
  assert.equal(tree.root.findAllByType('Action').some((node: any) => node.props.label === 'Use Bank'), false);
  press(tree, 'Use Broker');
  press(tree, 'Instruments');
  press(tree, 'Use Bond');
  press(tree, 'Transactions');
  press(tree, 'Add transaction');
  assert.equal(tree.root.findAllByType('SegmentedButtons').length, 0);
  assert.equal(tree.root.findAllByType('SearchChoice').length, 0);
  field(tree, 'Nominal amount', '1000');
  press(tree, 'Save transaction');
  assert.match(output(tree), /Enter a valid decimal without thousands separators/);
  assert.equal(guideDraft.readGuideDraft(fixture.db)?.purchase, undefined);
  back();
  press(tree, 'Continue guide');
  assert.equal(tree.root.findAllByType('Field').find((node: any) => node.props.label === 'Nominal amount').props.value, '1000');
  press(tree, 'Exit walkthrough');
  press(tree, 'Save progress and exit');
  const savedDraft = guideDraft.readGuideDraft(fixture.db);
  assert.ok(savedDraft);
  fixture.unmount();
  tree = fixture.mount();
  assert.deepEqual(guideDraft.readGuideDraft(fixture.db), savedDraft);
  press(tree, 'Continue setup');
  press(tree, 'Record a cash balance');
  assert.match(output(tree), /A draft is open for Record an investment purchase/);
  press(tree, 'Resume');
  assert.equal(tree.root.findAllByType('Field').find((node: any) => node.props.label === 'Nominal amount').props.value, '1000');
  field(tree, 'Price (% of nominal amount)', '98');
  press(tree, 'Save transaction');
  tab(tree, 'Overview');
  assert.match(output(tree), /980\.00 EUR/);
  assert.match(output(tree), /Live portfolio known subtotal/);
  assert.match(output(tree), /250\.00 EUR/);
  assert.doesNotMatch(output(tree), /Cash balance missing|Add cash balance/);
  press(tree, 'Delete walkthrough records');
  assert.equal(guideDraft.readGuideDraft(fixture.db), null);
  assert.deepEqual(listRecords(fixture.db, 'transactions'), []);
  assert.equal(listRecords(fixture.db, 'instruments')[0].id, instrument.id);
  assert.equal(listRecords(fixture.db, 'cash')[0].balance, '250');
});

test('an empty guide exits directly and an unfinished account can be deleted from the editor', t => {
  const { db, mount } = mobileFixture(t);
  const tree = mount();
  press(tree, 'Start guided setup');
  press(tree, 'Record a cash balance');
  back();
  assert.doesNotMatch(output(tree), /Save progress and exit|Exit walkthrough/);
  press(tree, 'Getting started');
  press(tree, 'Record a cash balance');
  tab(tree, 'Records');
  press(tree, 'Accounts');
  press(tree, 'Add account');
  field(tree, 'Name', 'Temporary account');
  press(tree, 'Exit walkthrough');
  press(tree, 'Delete draft and exit');
  assert.equal(guideDraft.readGuideDraft(db), null);
  assert.deepEqual(listRecords(db, 'accounts'), []);
});

test('a first purchase can add a later cash balance and publish only on Keep', t => {
  const { db, mount } = mobileFixture(t);
  db.exec('UPDATE sync_state SET enrolled=1');
  const backups = createBackupService(() => openDatabase(':memory:'), '0.1.0');
  const config = { staleDays: 7, priceDateGapDays: 5 };
  const before = backups.createBackup(db, config).data;
  const tree = mount();
  press(tree, 'Getting started');
  press(tree, 'Record an investment purchase');
  tab(tree, 'Records');
  press(tree, 'Accounts');
  press(tree, 'Add account');
  field(tree, 'Name', 'New broker');
  field(tree, 'Institution', 'Example');
  assert.equal(tree.root.findByType('Checkbox').props.status, 'checked');
  press(tree, 'Save account');
  press(tree, 'Instruments');
  press(tree, 'Add instrument');
  field(tree, 'Name', 'New ETF');
  press(tree, 'Save instrument');
  press(tree, 'Transactions');
  press(tree, 'Add transaction');
  field(tree, 'Quantity', '5');
  field(tree, 'Unit price (EUR)', '100');
  press(tree, 'Save transaction');
  tab(tree, 'Overview');
  assert.match(output(tree), /Cash balance missing/);
  assert.match(output(tree), /500\.00 EUR/);
  press(tree, 'Add cash balance');
  press(tree, 'Skip cash balance');
  assert.match(output(tree), /500\.00 EUR/);
  press(tree, 'Add cash balance');
  tab(tree, 'Records');
  press(tree, 'Cash');
  press(tree, 'Add cash snapshot');
  field(tree, 'Financial date (YYYY-MM-DD)', '2026-11-05');
  field(tree, 'End-of-day cash balance (EUR)', '200');
  press(tree, 'Save cash snapshot');
  tab(tree, 'Overview');
  assert.match(output(tree), /700\.00 EUR/);
  assert.ok(output(tree).includes('Balance date 05/11/2026'));
  assert.ok(output(tree).includes('Purchase date 01/11/2026'));
  assert.deepEqual(backups.createBackup(db, config).data, before);
  assert.equal(replicaStatus(db).pendingChanges, 0);
  press(tree, 'Keep records');
  assert.equal(guideDraft.readGuideDraft(db), null);
  assert.equal(listRecords(db, 'cash')[0].date, '2026-11-05');
  assert.equal(listRecords(db, 'transactions')[0].quantity, '5');
  assert.equal(listRecords(db, 'prices')[0].quote, '100');
  assert.notDeepEqual(backups.createBackup(db, config).data, before);
  assert.ok(replicaStatus(db).pendingChanges > 0);
});

test('a legacy purchase with a changed quotation keeps its date and asks for fresh amounts', t => {
  const { db, mount } = mobileFixture(t);
  const account = createMetadata(db, 'accounts', { name: 'Broker', institution: 'Example', kind: 'broker', holdsCash: false });
  const instrument = createMetadata(db, 'instruments', { name: 'Bond', assetType: 'bond', exposure: 'government-bonds', quotation: 'per-unit' });
  guideDraft.writeGuideDraft(db, {
    id: 'legacy', generation: datasetGeneration(db), route: 'purchase', account: { id: account.id },
    instrument: { id: instrument.id, quotation: 'per-unit' },
    purchase: { date: '2026-10-10', quantity: '5', quote: '100', fee: '0', actualTotal: null },
  });
  mutateRecord(db, 'instruments', [instrument.id], { quotation: 'percentage' });
  const tree = mount();
  press(tree, 'Continue setup');
  press(tree, 'Resume: Record an investment purchase');
  tab(tree, 'Overview');
  assert.match(output(tree), /quotation changed/);
  press(tree, 'Instruments');
  press(tree, 'Use Bond');
  press(tree, 'Transactions');
  press(tree, 'Add transaction');
  const fields = Object.fromEntries(tree.root.findAllByType('Field').map((node: any) => [node.props.label, node.props.value]));
  assert.equal(fields['Nominal amount'], '');
  assert.equal(fields['Price (% of nominal amount)'], '');
  assert.equal(fields['Transaction date (YYYY-MM-DD)'], '2026-10-10');
});

test('sync can block saving a record while Save progress and exit preserves the editor', t => {
  const { db, mount, refresh } = mobileFixture(t);
  const account = createMetadata(db, 'accounts', { name: 'Bank', institution: 'Example', kind: 'bank', holdsCash: true });
  const tree = mount();
  press(tree, 'Getting started');
  press(tree, 'Record a cash balance');
  tab(tree, 'Records');
  press(tree, 'Accounts');
  press(tree, 'Use Bank');
  press(tree, 'Cash');
  press(tree, 'Add cash snapshot');
  db.exec("UPDATE sync_state SET blocked=1,reason='Resolve the account conflict.'");
  // Refresh the app, as the automatic sync callback does when an exchange finishes.
  refresh();
  field(tree, 'End-of-day cash balance (EUR)', '175');
  assert.equal(findAction(tree, 'Save cash snapshot').props.disabled, true);
  assert.match(output(tree), /Resolve the account conflict\./);
  press(tree, 'Exit walkthrough');
  press(tree, 'Save progress and exit');
  assert.deepEqual(guideDraft.readGuideDraft(db)?.account, { id: account.id });
  assert.equal(guideDraft.readGuideDraft(db)?.editor?.balance, '175');
  assert.deepEqual(listRecords(db, 'cash'), []);
});
test('Android records a pension, updates the balance and keeps report options separate', t=>{
  const {mount}=mobileFixture(t);
  const tree=mount();
  press(tree,'Explore the app');
  tab(tree,'Records');
  selectRecordType(tree,'Pension funds');
  press(tree,'Add pension fund');
  field(tree,'Name','Plan');
  press(tree,'Save');
  press(tree,'Add snapshot');
  field(tree,'Date','2025-01-01');
  field(tree,'Total contributions','1000');
  field(tree,'Fund value','920');
  field(tree,'Total withdrawals (optional)','120');
  press(tree,'Save');
  assert.match(output(tree),/4.00%/);
  assert.equal(tree.root.findAllByType('Polyline').length,2);
  tab(tree,'Overview');
  const switches=()=>tree.root.findAllByType('Switch').filter((n:any)=>n.props.accessibilityLabel==='Include pension funds');
  assert.deepEqual(switches().map((n:any)=>n.props.value),[false,false]);
  act(()=>switches()[0].props.onValueChange(true));
  assert.deepEqual(switches().map((n:any)=>n.props.value),[true,false]);
  press(tree,'Update values');
  press(tree,'Add snapshot');
  field(tree,'Fund value','930');
  press(tree,'Save');
  assert.match(output(tree),/5.00%/);
  back();
  tab(tree,'Records');
  selectRecordType(tree,'Pension funds');
  press(tree,'View and edit');
  press(tree,'Close fund');
  field(tree,'Final withdrawal · EUR','930');
  press(tree,'Close fund');
  assert.match(output(tree),/1,050.00 EUR/);
  press(tree,'Reopen fund');
  assert.ok(findAction(tree,'Add snapshot'));
});
