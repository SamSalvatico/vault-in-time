import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openDatabase } from '@financial-life/data/node/db';
import { createMetadata, listRecords, mutateRecord, saveBatch } from '@financial-life/data/portable/records';
import { createBackupService, datasetGeneration } from '@financial-life/data/portable/backups';
import { initializeReplica } from '../packages/sync/src/local.ts';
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

function load(screen: string, modules: Record<string, unknown> = {}) {
  const file = new URL(screen, app);
  const defaults: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': mobileRequire('react/jsx-runtime'),
    'react-native': { View: 'View', Keyboard: { dismiss() {} }, BackHandler: { addEventListener: () => ({ remove() {} }) } },
    'react-native-paper': { Text: 'Text', Button: 'Button', IconButton: 'IconButton', Divider: 'Divider', Checkbox: { Item: 'Checkbox' }, useTheme: () => ({ colors: {} }) },
    'expo-crypto': { randomUUID: () => 'guide-id' },
    '@financial-life/i18n': localization,
    '../AppLanguage': { useAppLanguage: () => ({ language: 'en', t: localization.createTranslator('en') }) },
    '../components': {
      Page: 'Page', Section: 'Section', Field: 'Field', Choice: 'Choice', SearchChoice: 'SearchChoice', Notice: 'Notice', Row: 'Row',
      Action: 'Action', PrimaryAction: 'PrimaryAction', ErrorMessage: (error: Error) => error.message, styles: {},
      confirm: (_t: unknown, _label: string, _message: string, confirm: () => void) => confirm(),
    },
    '../storage': { openLocalDatabase: () => openDatabase(':memory:'), today: () => '2026-11-01' },
    '../guide-draft': guideDraft,
    '../guide-portfolio': guidePortfolio,
    '../forms': forms,
    '../overview-data': overviewData,
    '../OverviewCharts': { AllocationChart: 'AllocationChart', HistoryChart: 'HistoryChart' },
    './PortfolioDetails': { PortfolioDetails: 'PortfolioDetails' },
    '../theme': { signal: {}, space: () => 0 },
  };
  const { code } = transformSync(readFileSync(file, 'utf8'), {
    filename: file.pathname, configFile: false, babelrc: false,
    presets: [expoRequire.resolve('@babel/preset-typescript')],
    plugins: [[expoRequire.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], expoRequire.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const exports = {};
  new Function('require', 'exports', code)((name: string) => name === './GuideReplacementChoice'
    ? load('./src/screens/GuideReplacementChoice.tsx') : modules[name] ?? defaults[name] ?? mobileRequire(name), exports);
  return exports as any;
}

function findAction(tree: any, label: string) {
  const action = tree.root.findAll((node: any) => typeof node.type === 'string'
    && ['Action', 'PrimaryAction', 'Button'].includes(node.type) && node.props.children === label)[0];
  assert.ok(action, `Expected action ${label}`);
  return action;
}

function press(tree: any, label: string) {
  act(() => { findAction(tree, label).props.onPress(); });
}

function field(tree: any, label: string, value: string) {
  act(() => tree.root.findAllByType('Field').find((node: any) => node.props.label === label).props.onChange(value));
}

test('guide explains keep or delete before entry and resumes a broker purchase without cash', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  const account = createMetadata(db, 'accounts', { name: 'Broker', institution: 'Example', kind: 'broker', holdsCash: true });
  const instrument = createMetadata(db, 'instruments', { name: 'Stock', assetType: 'stock', exposure: 'equity', quotation: 'per-unit' });
  const { GetStarted } = load('./src/screens/GetStarted.tsx');
  let tree: any;
  let keptDate: string | undefined;
  const mount = () => act(() => { tree = create(React.createElement(GetStarted, { db, onClose() {}, onChanged() {}, onKept: (date: string) => { keptDate = date; } })); });
  mount();
  assert.match(JSON.stringify(tree.toJSON()), /At the end, choose whether to keep the records you add or delete them/);
  press(tree, 'Record an investment purchase');
  act(() => tree.root.findByType('SearchChoice').props.onChange(account.id));
  act(() => tree.root.findAllByType('SearchChoice').find((node: any) => node.props.label === 'Instrument').props.onChange(instrument.id));
  act(() => tree.unmount());
  mount();
  press(tree, 'Preview');
  assert.ok(tree.root.findAllByType('Notice').some((node: any) => node.props.error));
  assert.equal(guideDraft.readGuideDraft(db)?.purchase, undefined);
  field(tree, 'Quantity', '5');
  field(tree, 'Unit price (EUR)', '100');
  press(tree, 'Preview');
  assert.match(JSON.stringify(tree.toJSON()), /Cash balance missing/);
  assert.match(JSON.stringify(tree.toJSON()), /Add cash balance/);
  assert.match(JSON.stringify(tree.toJSON()), /Delete guide records/);
  assert.deepEqual(listRecords(db, 'transactions'), []);
  press(tree, 'Keep records');
  assert.equal(keptDate, '2026-11-01');
  assert.equal(listRecords(db, 'transactions').length, 1);
  act(() => tree.unmount());
});

test('cash guide can discard a new account and its balance from the preview', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  const { GetStarted } = load('./src/screens/GetStarted.tsx');
  let tree: any;
  let closed = false;
  act(() => { tree = create(React.createElement(GetStarted, { db, onClose: () => { closed = true; }, onChanged() {}, onKept() {} })); });
  press(tree, 'Record a cash balance');
  field(tree, 'Name', 'Savings');
  field(tree, 'Institution', 'Example');
  press(tree, 'Continue');
  field(tree, 'End-of-day cash balance (EUR)', '0');
  press(tree, 'Preview');
  press(tree, 'Delete guide records');
  assert.equal(closed, true);
  assert.equal(guideDraft.readGuideDraft(db), null);
  assert.deepEqual(listRecords(db, 'accounts'), []);
  assert.deepEqual(listRecords(db, 'cash'), []);
  act(() => tree.unmount());
});

test('Overview offers date guidance for older dates and can still resume an open draft', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  guideDraft.initializeGuideDraft(db);
  const account = createMetadata(db, 'accounts', { name: 'Bank', institution: 'Example', kind: 'bank', holdsCash: true });
  const { Overview } = load('./src/screens/Overview.tsx');
  const props = { db, active: true, revision: 1, syncBlocked: false, samplePortfolioEnabled: true, date: '2026-10-01', onOpenGuide() {} };
  let tree: any;
  act(() => { tree = create(React.createElement(Overview, props)); });
  assert.match(JSON.stringify(tree.toJSON()), /Start with my data/);
  guideDraft.writeGuideDraft(db, { id: 'existing-draft', generation: datasetGeneration(db), route: 'cash', account: { id: account.id } });
  saveBatch(db, { kind: 'cash', rows: [{ accountId: account.id, date: '2026-11-01', balance: '200' }] });
  act(() => tree.update(React.createElement(Overview, { ...props, revision: 2 })));
  const output = JSON.stringify(tree.toJSON());
  assert.match(output, /No records for this date/);
  assert.match(output, /Continue setup/);
  assert.doesNotMatch(output, /Start with my data/);
  act(() => tree.unmount());
});

test('reselecting a changed quotation asks for a new price and quantity and retains the purchase date', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  const account = createMetadata(db, 'accounts', { name: 'Broker', institution: 'Example', kind: 'broker', holdsCash: true });
  const instrument = createMetadata(db, 'instruments', { name: 'Bond', assetType: 'bond', exposure: 'government-bonds', quotation: 'per-unit' });
  guideDraft.writeGuideDraft(db, {
    id: 'existing-draft', generation: datasetGeneration(db), route: 'purchase', account: { id: account.id },
    instrument: { id: instrument.id, quotation: 'per-unit' },
    purchase: { date: '2026-11-03', quantity: '5', quote: '100', fee: '0', actualTotal: null },
  });
  mutateRecord(db, 'instruments', [instrument.id], { quotation: 'percentage' });
  const { GetStarted } = load('./src/screens/GetStarted.tsx');
  let tree: any;
  act(() => { tree = create(React.createElement(GetStarted, { db, onClose() {}, onChanged() {}, onKept() {} })); });
  assert.match(JSON.stringify(tree.toJSON()), /quotation changed/);
  act(() => tree.root.findAllByType('SearchChoice').find((node: any) => node.props.label === 'Instrument').props.onChange(instrument.id));
  const fields = Object.fromEntries(tree.root.findAllByType('Field').map((node: any) => [node.props.label, node.props.value]));
  assert.equal(fields['Nominal amount'], '');
  assert.equal(fields['Price (% of nominal amount)'], '');
  assert.equal(fields['Transaction date (YYYY-MM-DD)'], '2026-11-03');
  act(() => tree.unmount());
});

test('a resumed draft can replace both missing references and keep its completed purchase inputs', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initializeReplica(db);
  guideDraft.initializeGuideDraft(db);
  const account = createMetadata(db, 'accounts', { name: 'Broker', institution: 'Example', kind: 'broker', holdsCash: true });
  const instrument = createMetadata(db, 'instruments', { name: 'Stock', assetType: 'stock', exposure: 'equity', quotation: 'per-unit' });
  guideDraft.writeGuideDraft(db, {
    id: 'existing-draft', generation: datasetGeneration(db), route: 'purchase', account: { id: account.id },
    instrument: { id: instrument.id, quotation: 'per-unit' },
    purchase: { date: '2026-11-03', quantity: '5', quote: '100', fee: '0', actualTotal: null },
  });
  mutateRecord(db, 'accounts', [account.id]);
  mutateRecord(db, 'instruments', [instrument.id]);
  const newAccount = createMetadata(db, 'accounts', { name: 'New broker', institution: 'Example', kind: 'broker', holdsCash: false });
  const newInstrument = createMetadata(db, 'instruments', { name: 'New stock', assetType: 'stock', exposure: 'equity', quotation: 'per-unit' });
  const { GetStarted } = load('./src/screens/GetStarted.tsx');
  let tree: any;
  act(() => { tree = create(React.createElement(GetStarted, { db, onClose() {}, onChanged() {}, onKept() {} })); });
  act(() => tree.root.findAllByType('SearchChoice').find((node: any) => node.props.label === 'Account').props.onChange(newAccount.id));
  assert.deepEqual(guideDraft.readGuideDraft(db)?.account, { id: newAccount.id });
  act(() => tree.root.findAllByType('SearchChoice').find((node: any) => node.props.label === 'Instrument').props.onChange(newInstrument.id));
  press(tree, 'Keep records');
  const transaction = listRecords(db, 'transactions')[0];
  assert.equal(transaction.accountId, newAccount.id);
  assert.equal(transaction.instrumentId, newInstrument.id);
  assert.equal(transaction.quantity, '5');
  assert.equal(transaction.date, '2026-11-03');
  act(() => tree.unmount());
});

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
    '../storage': { backups }, '../transfer': { pickBackup: async () => backup },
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
