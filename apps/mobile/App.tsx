import { appLabel } from "@financial-life/i18n";
import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Image, StatusBar, useColorScheme, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Appbar, BottomNavigation, Drawer, PaperProvider, Text, Button, TouchableRipple, useTheme } from 'react-native-paper';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { Database } from '@financial-life/data/database';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import { syncConfirmation, syncIssue } from '@financial-life/sync/presentation';
import { SyncFeedback, SyncWarning } from './src/SyncFeedback';
import { scheduleAutomaticSync } from '@financial-life/sync/automatic';
import { readConfiguration, today } from './src/storage';
import {Sync} from './src/screens/Sync';
import {mobileSync,openCompanionDatabase} from './src/sync/runtime';
import { ledgerTheme, signal } from './src/theme';
import { Overview } from './src/screens/Overview';
import { UpdateValues } from './src/screens/UpdateValues';
import type { CashSnapshot, EntryRow, Price } from '@financial-life/domain/contracts';
import { rememberObservations } from '@financial-life/domain/valuation-updates';
import { GetStarted } from './src/screens/GetStarted';
import { Welcome } from './src/screens/Welcome';
import { Records } from './src/screens/Records';
import type { EditRequest } from './src/screens/Records';
import { Editor } from './src/screens/Editor';
import { Prices, type PriceRequest, type PriceResult } from './src/screens/Prices';
import { PricingSettings } from './src/screens/PricingSettings';
import { Transfer } from './src/screens/Transfer';
import {
  AppLanguageSettings, AppUnlockSettings, Settings, settingsTitles, TaxResidence, type SettingsPage,
} from './src/screens/Settings';
import { InstrumentGuide } from './src/screens/InstrumentGuide';
import { SharedTaxRules } from './src/screens/SharedTaxRules';
import { ErrorMessage, styles } from './src/components';
import { AppUnlock, useAppUnlock } from './src/AppUnlock';
import { AppLanguageProvider, useAppLanguage } from "./src/AppLanguage";
import { pruneStagedExports } from './src/transfer';
import { useWalkthrough } from './src/useWalkthrough';
import { WalkthroughBanner, WalkthroughExit, WalkthroughHighlight } from './src/WalkthroughUI';
import { guideQuotation, guideScreen, guideSections, guideTab } from './src/walkthrough';
type Tab = 'overview' | 'records' | 'settings';
type Screen = Tab | SettingsPage;
const navigationRailWidth = 200;
const routes = [
  { key: 'overview', title: 'Overview', focusedIcon: 'chart-box-outline' },
  { key: 'records', title: 'Records', focusedIcon: 'format-list-bulleted' },
  { key: 'settings', title: 'Settings', focusedIcon: 'cog-outline' },
] satisfies { key: Tab; title: string; focusedIcon: string }[];

type Startup = { db: Database; welcome: boolean; error?: never } | { db?: never; welcome?: never; error?: string };

function openRecords(): Startup {
  let db: Database | undefined;
  try {
    db = openCompanionDatabase();
    db.exec('CREATE TABLE IF NOT EXISTS mobile_welcome (id INTEGER PRIMARY KEY CHECK (id = 1))');
    const returning = db.prepare(`SELECT 1 FROM mobile_welcome
      UNION ALL SELECT 1 FROM accounts
      UNION ALL SELECT 1 FROM instruments
      UNION ALL SELECT 1 FROM pension_funds
      UNION ALL SELECT 1 FROM mobile_guide_draft
      LIMIT 1`).get();
    return { db, welcome: !returning && !mobileSync(db).status().enrolled };
  } catch (error) {
    db?.close();
    return { error: ErrorMessage(error) };
  }
}

function Companion(){
  const { t: appText } = useAppLanguage();
  const theme=useTheme();
  const brandSymbol=theme.dark?require('./assets/brand/vault-in-time-symbol-white.png'):require('./assets/brand/vault-in-time-symbol-graphite.png');
  const [startup,setStartup]=useState<Startup>({}),[revision,setRevision]=useState(0),[edit,setEdit]=useState<EditRequest|null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [overviewDate, setOverviewDate] = useState(today);
  const [updateDate, setUpdateDate] = useState<string>();
  const [visitObservations, setVisitObservations] = useState<Map<string, EntryRow>>(new Map());
  const [savedTransactionId, setSavedTransactionId] = useState<string>();
  const [normalScreen, setScreen] = useState<Screen>('overview');
  const [priceRequest, setPriceRequest] = useState<PriceRequest | null>(null);
  const [priceResult, setPriceResult] = useState<PriceResult>();
  const [priceSettingsOpen, setPriceSettingsOpen] = useState(false);
  const insets=useSafeAreaInsets(),expanded=useWindowDimensions().width>=840;
  const db=startup.db;
  const changed=()=>setRevision(v=>v+1);
  const { covered } = useAppUnlock();
  const guide = useWalkthrough(db, {
    onClose: () => { setPickerOpen(false); setScreen('overview'); },
    onChanged: changed,
    onKept: date => { setOverviewDate(date); changed(); },
  });
  const position = guide.run?.position;
  const targetTab = position && guideTab(position);
  const screen = position ? guideScreen(position) : normalScreen;
  const isSettingsPage = screen in settingsTitles;
  const activeTab = isSettingsPage ? 'settings' : screen;
  const index = routes.findIndex(route => route.key === activeTab);
  const guideEdit = guide.editRequest();
  const currentEdit = edit ?? guideEdit;
  useEffect(() => { setStartup(openRecords()); }, []);
  useEffect(() => {
    if (covered || updateDate || edit || (priceRequest && !priceSettingsOpen)) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (priceSettingsOpen) setPriceSettingsOpen(false);
      else if (position) guide.requestExit();
      else if (pickerOpen) setPickerOpen(false);
      else if (startup.welcome) leaveWelcome('overview');
      else if (screen === 'overview') return false;
      else setScreen(isSettingsPage ? 'settings' : 'overview');
      return true;
    });
    return () => subscription.remove();
  }, [screen, isSettingsPage, updateDate, edit, priceRequest, priceSettingsOpen, pickerOpen, position, covered, startup.welcome, guide.requestExit]);
  const [pensionEditing, setPensionEditing] = useState(false);
  const available = useRef(false);
  available.current = !pensionEditing && !covered && !startup.welcome && !currentEdit && !priceRequest && !updateDate;
  const [exchanging, setExchanging] = useState(false);
  const [confirmation, setConfirmation] = useState<ReturnType<typeof syncConfirmation>>();
  const inFlight = useRef(false);
  async function exchange(trigger: "manual" | "opening" | "changes") {
    if (!db || inFlight.current) return;
    const sync = mobileSync(db);
    const before = datasetGeneration(db);
    inFlight.current = true;
    setExchanging(true);
    setConfirmation(undefined);
    try {
      const result = trigger === "manual"
        ? await sync.startSync()
        : { action: "synced" as const, status: await sync.syncAutomatically(trigger === "opening") };
      if (result.action === "synced") {
        const dataLoaded = datasetGeneration(db) !== before;
        setConfirmation(syncConfirmation(result.status, trigger === "manual", dataLoaded));
      }
    } finally {
      inFlight.current = false;
      setExchanging(false);
      if (trigger !== "manual") changed();
    }
  }
  useEffect(() => {
    if (!confirmation) return;
    const timer = setTimeout(() => setConfirmation(undefined), 5000);
    return () => clearTimeout(timer);
  }, [confirmation]);
  const openedAt = useRef(Date.now());
  useEffect(() => { if (!covered) openedAt.current = Date.now(); }, [covered]);
  useEffect(() => {
    if (!db) return;
    const sync = mobileSync(db);
    return scheduleAutomaticSync({
      active: () => AppState.currentState === 'active' && available.current,
      openedAt: () => openedAt.current,
      ready: sync.status,
      exchange: onOpen => exchange(onOpen ? "opening" : "changes"),
    });
  }, [db]);
  if(!db)return <View style={[styles.page,styles.grow,{paddingTop:insets.top+24,backgroundColor:theme.colors.background}]}><View style={{flexDirection:'row',alignItems:'center',gap:12}}><Image source={brandSymbol} accessible={false} style={{width:32,height:32}} resizeMode="contain"/><Text variant="headlineMedium" accessibilityRole="header">Vault In Time</Text></View><Text accessibilityRole="alert">{startup.error??appText("openingLocalRecords")}</Text>{startup.error&&<Button onPress={() => setStartup(openRecords())}>{appText("retryOpeningDatabase")}</Button>}</View>;
  const config=readConfiguration(db);
  const syncStatus = mobileSync(db).status();
  const syncBlocked = syncStatus.blocked;
  const syncing = exchanging || syncStatus.phase === "syncing";
  const issue = syncIssue(syncStatus);
  const clearSavedTransaction = () => setSavedTransactionId(undefined);
  const openGuide = () => { clearSavedTransaction(); setPickerOpen(true); };
  const navigate = (next: Screen) => {
    if (position) {
      if (targetTab === next) guide.navigate();
      return;
    }
    if (next === 'getting-started') { openGuide(); return; }
    clearSavedTransaction();
    setPriceResult(undefined);
    setScreen(next);
  };
  function leaveWelcome(next: Screen) {
    if (!db) return;
    try { db.prepare('INSERT OR IGNORE INTO mobile_welcome VALUES (1)').run(); }
    catch { /* Let users reach their next screen if saving the preference fails. */ }
    setStartup({ db, welcome: false });
    navigate(next);
  }
  if (startup.welcome) return <View style={[styles.grow, { paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: theme.colors.background }]}>
    <Welcome onStart={() => leaveWelcome('getting-started')} onRestoreBackup={() => leaveWelcome('transfer')}
      onOpenSync={() => leaveWelcome('sync')} onExplore={() => leaveWelcome('overview')}/>
  </View>;
  const visitHidden = !!currentEdit || !!priceRequest || priceSettingsOpen;
  const editorHidden = visitHidden || !!updateDate;
  function savedObservations(records: (CashSnapshot | Price)[]) {
    setVisitObservations(previous => rememberObservations(previous, records));
    changed();
  }
  const draft = guide.run?.draft;
  const picking = pickerOpen && !position;
  return <>
    {picking && <View style={[styles.grow, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <GetStarted db={db} onClose={() => setPickerOpen(false)} onChanged={changed}
        onStart={route => { guide.start(route); setPickerOpen(false); }}
        onResume={draft => { guide.resume(draft); setPickerOpen(false); }}/>
    </View>}
    <View style={[styles.grow,{backgroundColor:theme.colors.background}, position && { paddingTop: insets.top }, picking && { display: 'none' }]}>
    {position && <>
      <WalkthroughBanner position={position} error={guide.error} blocked={syncBlocked} reason={syncStatus.reason ?? undefined}
        leadingInset={expanded && !editorHidden ? navigationRailWidth : 0}
        onExit={guide.requestExit} onSkipCash={guide.canSkipCash ? guide.skipCash : undefined}/>
      <WalkthroughExit visible={guide.exitOpen && !covered} onContinue={guide.continueGuide} onSave={guide.saveAndExit} onDelete={guide.discard}/>
    </>}
    {currentEdit && <View style={[styles.grow, { paddingBottom: insets.bottom }]}>
        <Editor key={currentEdit.kind} db={db} request={currentEdit} onClose={() => setEdit(null)} onSaved={id => {
          if (screen === 'records' && edit?.kind === 'transactions') setSavedTransactionId(id);
          setEdit(null);
          changed();
        }} guide={guideEdit && draft ? {
          accountName: guide.accountName, instrumentName: guide.instrumentName, quotation: guideQuotation(draft.instrument),
          chooseAccountKind: draft.route === 'cash', chooseCashTracking: draft.route === 'purchase' && !draft.cash,
          onChange: guide.recordForm, onSave: guide.saveEditor, onExit: guide.requestExit,
        } : undefined}/>
    </View>}
    {priceRequest && <View style={[styles.grow, { paddingTop: insets.top, paddingBottom: insets.bottom },
      priceSettingsOpen && { display: 'none' }]}>
      <Prices db={db} request={priceRequest} active={!covered && !priceSettingsOpen}
        onPricingSettings={() => setPriceSettingsOpen(true)} onReturn={() => setPriceRequest(null)}
        onSaved={(result, prices) => {
          if (updateDate && prices) savedObservations(prices);
          else changed();
          if (screen === 'records') setPriceResult(result);
          setPriceRequest(null);
        }}/>
    </View>}
    {priceSettingsOpen && <View style={[styles.grow, { paddingBottom: insets.bottom }]}>
      <Appbar.Header mode="small" elevated={false} style={{ backgroundColor: theme.colors.background }}>
        <Appbar.BackAction accessibilityLabel={appText("mobileBackToPrices")} onPress={() => setPriceSettingsOpen(false)} />
        <Appbar.Content title={appText(settingsTitles.pricing)} />
      </Appbar.Header>
      <PricingSettings db={db} onChanged={changed} />
    </View>}
    {updateDate && <View style={[styles.grow, { paddingBottom: insets.bottom }, visitHidden && { display: 'none' }]}>
      <UpdateValues db={db} date={updateDate} revision={revision} saved={visitObservations} active={!covered && !visitHidden}
        readOnly={syncBlocked} onExit={() => setUpdateDate(undefined)} onSaved={savedObservations}
        onQuotes={instrumentIds => setPriceRequest({ kind: 'fetch', valuation: { date: updateDate, instrumentIds } })}
        onTransaction={() => setEdit({ kind: 'transactions', prefill: { date: updateDate } })} />
    </View>}
    <View style={[styles.grow,editorHidden?{display:'none'}:undefined]}>
    {!position && (screen === 'overview' || screen === 'records') && <View style={{ height: insets.top }} />}
    {!position && screen !== 'overview' && screen !== 'records' && <Appbar.Header mode="small" elevated={false} style={{backgroundColor:theme.colors.background}}>
      {isSettingsPage && <Appbar.BackAction accessibilityLabel={appText("backToSettings")} onPress={() => navigate('settings')} />}
      <Appbar.Content title={screen === 'sync' && syncing ? appText("syncInProgress") : isSettingsPage ? appText(settingsTitles[screen as SettingsPage]) : appLabel(appText, routes[index].title)} />
    </Appbar.Header>}
    <View style={{flex:1,flexDirection:'row'}}>
      {expanded&&<View style={{width:navigationRailWidth,paddingTop:16}}>{routes.map(route => {
        const allowed = !position || targetTab === route.key;
        if (!allowed) return <View key={route.key} pointerEvents="none" importantForAccessibility="no-hide-descendants" style={{opacity:0.45}}>
          <Drawer.Item label={appLabel(appText, route.title)} icon={route.focusedIcon} active={activeTab===route.key} disabled/>
        </View>;
        const item = <Drawer.Item key={route.key} label={appLabel(appText, route.title)} icon={route.focusedIcon} active={activeTab===route.key} onPress={()=>navigate(route.key)}/>;
        return position ? <WalkthroughHighlight key={route.key}>{item}</WalkthroughHighlight> : item;
      })}</View>}
      <View style={styles.grow}>
        {issue && !position && screen !== 'sync' && !syncing &&
          <SyncWarning issue={issue} onOpen={() => navigate('sync')} />}
        <View style={[styles.grow, screen !== 'overview' && { display: 'none' }, expanded && { paddingBottom: insets.bottom }]}>
          <Overview key={position ? 'walkthrough' : 'portfolio'} db={db} revision={revision} active={screen==='overview'&&!editorHidden&&!position&&!picking} syncBlocked={syncBlocked}
            date={overviewDate} onDateChange={setOverviewDate}
            onUpdateValues={date => { setVisitObservations(new Map()); setUpdateDate(date); }}
            walkthrough={position ? { preview: guide.run?.preview, reviewing: position.target === 'preview',
              onKeep: guide.keep, onDelete: guide.discard, onAddCash: guide.addCash } : undefined}
            onOpenGuide={openGuide}
            onRestoreBackup={() => navigate('transfer')} onOpenSync={() => navigate('sync')}
            onAddCash={(accountId,date) => setEdit({ kind: 'cash', prefill: { accountId,date } })}
            onOpenPrices={(instrumentId,date) => setPriceRequest({ kind: 'manual', instrumentId, date, fromValuation: true })}/>
        </View>
        {screen==='records'&&<Records db={db} onChanged={changed} onPensionEditing={setPensionEditing} savedTransactionId={savedTransactionId} onDismissSave={clearSavedTransaction}
          onEdit={request=>{clearSavedTransaction();setEdit(request);}}
          priceResult={priceResult} onOpenPrice={request => { setPriceResult(undefined); setPriceRequest(request); }}
          onPricingSettings={() => setPriceSettingsOpen(true)}
          guide={draft && position && { draft, section: position.step === 'preview' ? 'accounts' : guideSections[position.step],
            choosing: position.target === 'record', onOpenSection: guide.openSection, onAdd: guide.openEditor, onSelect: guide.selectRecord }}/>}
        {screen==='settings'&&<Settings syncBlocked={syncBlocked} onOpen={navigate}/>}
        {screen==='app-language'&&<AppLanguageSettings/>}
        {screen==='app-unlock'&&<AppUnlockSettings/>}
        {screen==='transfer'&&<Transfer db={db} config={config} onChanged={changed} onReturnToGuide={openGuide}/>}
        {screen==='pricing'&&<PricingSettings db={db} onChanged={changed}/>}
        {screen==='tax-residence'&&<TaxResidence db={db} syncBlocked={syncBlocked} onChanged={changed}/>}
        {screen==='instrument-guide'&&<InstrumentGuide/>}
        {screen==='shared-tax-rules'&&<SharedTaxRules/>}
        <View style={[styles.grow,screen!=='sync'?{display:'none'}:undefined]}><Sync db={db} syncing={syncing} onSync={() => exchange("manual")} onChanged={changed} onReturnToGuide={openGuide} active={screen==='sync'&&!editorHidden&&!pickerOpen} covered={covered}/></View>
        {!covered && !position && <SyncFeedback
          syncing={syncing && screen !== 'sync'} confirmation={issue ? undefined : confirmation}
          bottom={expanded ? insets.bottom : 0} onOpen={() => navigate('sync')}
          onDismiss={() => setConfirmation(undefined)} />}
      </View>
    </View>
    {!expanded && (
      <BottomNavigation.Bar
        style={{backgroundColor:signal.graphite}}
        activeColor={signal.graphite}
        inactiveColor={signal.navigationText}
        activeIndicatorStyle={{backgroundColor:theme.colors.primaryContainer,borderRadius:signal.navigationRadius}}
        renderLabel={({route,focused}) => (
          <Text variant="labelMedium" style={{color:focused?theme.colors.primaryContainer:signal.navigationText,textAlign:'center'}}>
            {appLabel(appText, route.title)}
          </Text>
        )}
        navigationState={{index,routes:routes.map(route => ({ ...route, title: appLabel(appText, route.title) }))}}
        getAccessibilityLabel={({route}) => route.title}
        renderTouchable={position ? ({ key, route, children, style, ...props }) => route.key === targetTab
          ? <TouchableRipple key={key} {...props} style={[style as StyleProp<ViewStyle>, { borderWidth: 2, borderRadius: 16, borderColor: theme.colors.primaryContainer }]}>{children}</TouchableRipple>
          : <View key={key} pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[style as StyleProp<ViewStyle>, { opacity: 0.45 }]}>{children}</View>
          : undefined}
        onTabPress={({route}) => navigate(route.key)}
        safeAreaInsets={{bottom:insets.bottom}}
        renderIcon={({route,color}) => <MaterialCommunityIcons name={route.focusedIcon as any} size={24} color={color}/>}
      />
    )}
    </View>
  </View></>;
}
export default function App(){
  const dark=useColorScheme()==='dark';
  useEffect(pruneStagedExports,[]);
  return <GestureHandlerRootView style={{flex:1}}><SafeAreaProvider><PaperProvider theme={ledgerTheme(dark)} settings={{icon:props=><MaterialCommunityIcons {...props} name={props.name as any}/>}}><StatusBar barStyle={dark?'light-content':'dark-content'}/><AppLanguageProvider><AppUnlock><Companion/></AppUnlock></AppLanguageProvider></PaperProvider></SafeAreaProvider></GestureHandlerRootView>;
}
