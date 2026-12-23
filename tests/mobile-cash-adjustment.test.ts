import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openDatabase } from '@financial-life/data/node/db';
import { createMetadata, listInstrumentsWithTaxSettings, listRecords, mutateRecord, saveBatch, saveManualTransaction } from '@financial-life/data/portable/records';
import { listCashAdjustments } from '@financial-life/data/portable/cash';
import { updateTaxResidence } from '@financial-life/data/portable/sale-tax';
import { Decimal } from '@financial-life/domain/finance';
import { seedImportDatabase } from './fixtures/imports.ts';
import { assetTypeLabels, updateForm } from '../apps/mobile/src/forms.ts';
import { createTranslator } from '../packages/i18n/src/index.ts';

const editorFile = new URL('../apps/mobile/src/screens/Editor.tsx', import.meta.url);
const recordsFile = new URL('../apps/mobile/src/screens/Records.tsx', import.meta.url);
const mobileRequire = createRequire(editorFile);
const expoRequire = createRequire(realpathSync(mobileRequire.resolve('expo/package.json')));
const React = mobileRequire('react');
const { act, create } = mobileRequire('react-test-renderer');
const { transformSync } = expoRequire('@babel/core');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function loadEditor(onBack?: (handler: () => boolean) => void, fontScale = 1, file = editorFile, copy = async (_value: string) => true) {
  const modules: Record<string, unknown> = {
    '../AppLanguage': { useAppLanguage: () => ({ language: 'en', t: createTranslator('en') }) },
    'react-native': {
      BackHandler: { addEventListener: (_event: string, handler: () => boolean) => {
        onBack?.(handler);
        return { remove() {} };
      } },
      AccessibilityInfo: { announceForAccessibility() {} },
      Keyboard: { dismiss() {} },
      StyleSheet: { hairlineWidth: 1, create: (rules: object) => rules },
      View: 'View', KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'android' }, ScrollView: 'ScrollView',
      useWindowDimensions: () => ({ width: 411, fontScale }),
    },
    'react-native-paper': {
      Appbar: { Header: 'Header', Content: 'HeaderTitle', BackAction: 'BackAction' },
      Button: 'Button', Checkbox: { Item: 'Checkbox' }, Text: 'Text', SegmentedButtons: 'SegmentedButtons',
      Searchbar: 'Searchbar', TouchableRipple: 'TouchableRipple', Icon: 'Icon',
      useTheme: () => ({ colors: {} }),
    },
    'expo-crypto': { randomUUID },
    'expo-clipboard': { setStringAsync: copy },
    '../components': {
      Field: 'Field', Choice: 'Choice', SearchChoice: 'SearchChoice', Notice: 'Notice', styles: {}, ErrorMessage: String,
      Action: 'Action', PrimaryAction: 'Button', Page: 'Page', Row: 'Row', EmptyState: 'EmptyState',
      money: (value: string) => `${new Decimal(value).toFixed(2)} EUR`,
    },
    '../storage': { today: () => '2026-11-02' },
    '../forms': { assetTypeLabels, updateForm },
    '../WalkthroughUI': { WalkthroughHighlight: React.Fragment },
    '../theme': { signal: {}, space: () => 8 },
    './InstrumentGuide': { InstrumentGuide: 'GuideScreen' },
    './SharedTaxRules': { SharedTaxRules: 'SharedTaxRulesScreen' },
    './Pensions': { Pensions: 'Pensions' },
    './Prices': { PriceHistory: 'PriceHistory' },
  };
  const { code } = transformSync(readFileSync(file, 'utf8'), {
    filename: file.pathname, configFile: false, babelrc: false,
    presets: [expoRequire.resolve('@babel/preset-typescript')],
    plugins: [[expoRequire.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }],
      expoRequire.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const exports: any = {};
  new Function('require', 'exports', code)((name: string) => modules[name] ?? mobileRequire(name), exports);
  return file === editorFile ? exports.Editor : exports.Records;
}

test('the transaction editor keeps the action readable and puts validation by the affected control', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  const Editor = loadEditor(undefined, 1.3);
  let tree: any;
  await act(async () => { tree = create(React.createElement(Editor, { db, request: { kind: 'transactions' }, onSaved() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const save = tree.root.findAllByType('Button').find((button: any) => React.Children.toArray(button.props.children).join('') === 'Save transaction');
  assert.ok(save);
  await act(async () => save.props.onPress());
  const account = tree.root.findAllByType('SearchChoice').find((control: any) => control.props.label === 'Account');
  assert.equal(account.parent.findAllByType('Text')[0]?.props.children, 'Select an existing account');
  const action = tree.root.findAllByType('Choice').find((control: any) => control.props.label === 'Action');
  assert.ok(action.props.options.some((option: any) => option.label === 'Redemption'));
});

test('the transaction list confirms a saved correction excluded by search', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  const { account, instrument } = seedImportDatabase(db);
  const trade = { accountId: account.id, instrumentId: instrument.id, action: 'buy', quote: '10', fee: '0', actualTotal: null } as const;
  saveManualTransaction(db, { ...trade, date: '2026-10-25', quantity: '1' });
  const row = saveManualTransaction(db, { ...trade, date: '2026-11-02', quantity: '2.3456' });
  saveManualTransaction(db, { ...trade, date: '2026-11-02', quantity: '3' });
  let copied: string | undefined;
  const Records = loadEditor(undefined, 1, recordsFile, async value => { copied = value; return true; });
  let editedId: string | undefined;
  const view = (savedTransactionId?: string) => React.createElement(Records, {
    db, savedTransactionId, onDismissSave() {}, onEdit(request: { row: { id: string } }) { editedId = request.row.id; },
  });
  let tree: any;
  await act(async () => { tree = create(view()); });
  t.after(async () => { await act(async () => tree.unmount()); });
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Record type: Accounts' }).props.onPress());
  const category = tree.root.findAllByType('TouchableRipple').find((tab: any) => tab.props.accessibilityLabel === 'Transactions');
  await act(async () => category.props.onPress());
  const dates = () => tree.root.findAllByType('Text').filter((node: any) =>
    node.props.accessibilityRole === 'header' && /^\d{2}\//.test(node.props.children)).map((node: any) => node.props.children);
  const trades = () => tree.root.findAllByType('TouchableRipple').filter((node: any) =>
    node.props.accessibilityHint === 'View and edit');
  assert.deepEqual(dates(), ['02/11/2026', '25/10/2026']);
  assert.match(trades()[0].props.accessibilityLabel, /, 3 units$/);
  assert.match(trades()[1].props.accessibilityLabel, /, 2\.3456 units$/);
  const quantity = tree.root.findAllByType('Text').find((node: any) => node.props.children === '2.3456');
  assert.equal(quantity?.props.selectable, true);
  await act(async () => trades()[1].props.onLongPress());
  assert.equal(copied, row.quantity);
  assert.equal(editedId, undefined);
  copied = undefined;
  await act(async () => trades()[1].props.onAccessibilityAction({ nativeEvent: { actionName: 'copyQuantity' } }));
  assert.equal(copied, row.quantity);
  await act(async () => tree.root.findByType('Searchbar').props.onChangeText('2.3456'));
  assert.deepEqual(dates(), ['02/11/2026']);
  assert.equal(trades().length, 1);
  await act(async () => trades()[0].props.onPress());
  assert.equal(editedId, row.id);
  mutateRecord(db, 'transactions', [row.id], { ...row, quantity: '2.3457' });
  await act(async () => tree.update(view(row.id)));
  assert.equal(tree.root.findByType('Searchbar').props.value, '2.3456');
  assert.match(JSON.stringify(tree.toJSON()), /Saved\. This transaction is hidden by the search\./);
  assert.deepEqual(dates(), []);
  const clear = tree.root.findAllByType('Action').find((action: any) => action.props.children === 'Clear search');
  await act(async () => clear.props.onPress());
  assert.equal(tree.root.findByType('Searchbar').props.value, '');
  assert.match(JSON.stringify(tree.toJSON()), /2\.3457/);
});

test('the mobile transaction count reports displayed rows and total matches as search and pagination change', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  const { account, instrument } = seedImportDatabase(db);
  for (let index = 0; index < 36; index++) {
    saveManualTransaction(db, {
      accountId: account.id, instrumentId: instrument.id, action: 'buy', quote: '10', fee: '0', actualTotal: null,
      date: '2026-11-02', quantity: String(index + 1), note: index < 32 ? 'Review batch' : 'Other',
    });
  }
  const Records = loadEditor(undefined, 1, recordsFile);
  let tree: any;
  await act(async () => { tree = create(React.createElement(Records, { db, onDismissSave() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Record type: Accounts' }).props.onPress());
  const category = tree.root.findAllByType('TouchableRipple').find((tab: any) => tab.props.accessibilityLabel === 'Transactions');
  await act(async () => category.props.onPress());
  const count = () => tree.root.findByProps({ accessibilityLiveRegion: 'polite' }).props.children;
  const displayed = () => tree.root.findAllByType('TouchableRipple').filter((row: any) => row.props.accessibilityHint === 'View and edit').length;
  const search = (value: string) => act(async () => tree.root.findByType('Searchbar').props.onChangeText(value));

  assert.equal(count(), 'Showing 30 of 36 transactions');
  assert.equal(displayed(), 30);
  await search('review batch');
  assert.equal(count(), 'Showing 30 of 32 matching transactions');
  assert.equal(displayed(), 30);
  const more = tree.root.findAllByType('Action').find((action: any) => action.props.children === 'Show more records');
  await act(async () => more.props.onPress());
  assert.equal(count(), 'Showing 32 of 32 matching transactions');
  assert.equal(displayed(), 32);
  await search('');
  assert.equal(count(), 'Showing 36 of 36 transactions');
  assert.equal(displayed(), 36);
});

test('the mobile sale editor offers a net cash adjustment with optional fields collapsed', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  const { account, instrument } = seedImportDatabase(db);
  const trade = { accountId: account.id, instrumentId: instrument.id, quantity: '1', fee: '0', actualTotal: null };
  saveBatch(db, { kind: 'cash', rows: [{ accountId: account.id, date: '2026-11-01', balance: '500' }] });
  saveManualTransaction(db, { ...trade, date: '2026-11-01', action: 'buy', quote: '80' });
  const row = saveManualTransaction(db, { ...trade, date: '2026-11-02', action: 'sell', quote: '100', fee: '5' });
  const Editor = loadEditor();
  let savedTransactionId: string | undefined;
  let tree: any;
  await act(async () => { tree = create(React.createElement(Editor, { db, request: { kind: 'transactions', row }, onSaved(id: string) { savedTransactionId = id; } })); });
  try {
    const cashCheckbox = () => tree.root.findAllByType('Checkbox').find((item: any) => item.props.label === 'Adjust broker cash');
    const choice = cashCheckbox();
    assert.ok(choice, 'The cash adjustment is visible with optional fields collapsed');
    assert.equal(choice.props.status, 'unchecked');
    assert.equal(Boolean(choice.props.disabled), false);
    await act(async () => choice.props.onPress());
    const preview = JSON.stringify(tree.toJSON());
    assert.match(preview, /\+95\.00 EUR/);
    assert.match(preview, /595\.00 EUR/);
    const save = tree.root.findAllByType('Button').find((button: any) => React.Children.toArray(button.props.children).join('') === 'Save transaction');
    assert.ok(save);
    await act(async () => save.props.onPress());
    assert.equal(savedTransactionId, row.id);
    assert.equal(listCashAdjustments(db).find(adjustment => adjustment.transactionId === row.id)?.amount, '95');
    assert.equal(listRecords(db, 'cash')[0].balance, '500');

    mutateRecord(db, 'accounts', [account.id], { holdsCash: false });
    const savedSale = listRecords(db, 'transactions').find(trade => trade.id === row.id);
    await act(async () => tree.update(React.createElement(Editor, { db, request: { kind: 'transactions', row: savedSale }, key: 'correction' })));
    assert.equal(cashCheckbox().props.status, 'checked');
    await act(async () => cashCheckbox().props.onPress());
    assert.equal(Boolean(cashCheckbox().props.disabled), false, 'A saved adjustment can be restored while correcting its original trade');
    await act(async () => cashCheckbox().props.onPress());
    assert.match(JSON.stringify(tree.toJSON()), /595\.00 EUR/);
  } finally {
    await act(async () => tree.unmount());
  }
});

test('the mobile instrument form retains a dated zero manual rate when returning from both guides', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  let back: (() => boolean) | undefined;
  const Editor = loadEditor(handler => { back = handler; });
  let tree: any;
  await act(async () => { tree = create(React.createElement(Editor, { db, request: { kind: 'instruments' }, onSaved() {} })); });
  const field = (label: string) => tree.root.findAllByType('Field').find((item: any) => item.props.label === label);
  const button = (label: string) => tree.root.findAllByType('Button').find((item: any) => React.Children.toArray(item.props.children).join('') === label);
  try {
    const taxChoice = tree.root.findAllByType('Choice').find((item: any) => item.props.label === 'Tax treatment');
    assert.ok(taxChoice, 'The instrument form offers a tax choice');
    assert.equal(taxChoice.props.value, 'default');
    await act(async () => field('Name').props.onChange('My instrument'));
    await act(async () => field('Qualifying public-debt share (%)').props.onChange('35'));
    await act(async () => taxChoice.props.onChange('manual'));
    await act(async () => field('Manual tax rate (%)').props.onChange('0'));
    await act(async () => field('Tax effective date').props.onChange('2026-01-03'));
    await act(async () => button('Instrument guide').props.onPress());
    assert.equal(tree.root.findAllByType('GuideScreen').length, 1);
    await act(async () => assert.equal(back?.(), true));
    const taxRules = button('Shared tax rules');
    assert.ok(taxRules);
    await act(async () => taxRules.props.onPress());
    assert.equal(tree.root.findAllByType('SharedTaxRulesScreen').length, 1);
    await act(async () => assert.equal(back?.(), true));
    assert.equal(field('Name').props.value, 'My instrument');
    assert.equal(field('Manual tax rate (%)').props.value, '0');
    assert.equal(field('Tax effective date').props.value, '2026-01-03');
    await act(async () => button('Save instrument').props.onPress());
    assert.deepEqual(listInstrumentsWithTaxSettings(db).find(row => row.name === 'My instrument')?.taxHistory, [{
      effectiveDate: '2026-01-03', mode: 'manual', manualRate: '0', bondEligibility: null, qualifyingPublicDebtShare: '35',
    }]);
  } finally {
    await act(async () => tree.unmount());
  }
});

test('the mobile redemption editor explains missing pre-withholding proceeds and shows the saved estimate after correction', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  mobileRequire('@financial-life/sync/local').initializeReplica(db);
  const { account } = seedImportDatabase(db);
  const instrument = createMetadata(db, 'instruments', { name: 'Stock', assetType: 'stock', quotation: 'per-unit' });
  updateTaxResidence(db, { country: 'IT' });
  const trade = { accountId: account.id, instrumentId: instrument.id, quantity: '1', fee: '0' };
  saveManualTransaction(db, { ...trade, date: '2026-11-01', action: 'buy', quote: '80', actualTotal: null });
  const row = saveManualTransaction(db, { ...trade, date: '2026-11-02', action: 'redemption', quote: '100', fee: '5', actualTotal: '91.10' });
  const Editor = loadEditor();
  let tree: any;
  await act(async () => { tree = create(React.createElement(Editor, { db, request: { kind: 'transactions', row }, onSaved() {} })); });
  try {
    assert.match(JSON.stringify(tree.toJSON()), /Enter disposal proceeds before withholding and fees/);
    const gross = tree.root.findAllByType('Field').find((item: any) => item.props.label === 'Disposal proceeds before withholding (EUR)');
    await act(async () => gross.props.onChange('100'));
    const save = tree.root.findAllByType('Button').find((item: any) => React.Children.toArray(item.props.children).join('') === 'Save transaction');
    await act(async () => save.props.onPress());
    const saved = listRecords(db, 'transactions').find(trade => trade.id === row.id);
    assert.equal(saved?.grossDisposalProceeds, '100');
    assert.equal(saved?.actualTotal, '91.10');
    await act(async () => tree.update(React.createElement(Editor, { db, request: { kind: 'transactions', row: saved }, key: 'correction' })));
    const estimate = JSON.stringify(tree.toJSON());
    assert.match(estimate, /3\.90 EUR/);
    assert.match(estimate, /91\.10 EUR/);
  } finally {
    await act(async () => tree.unmount());
  }
});
