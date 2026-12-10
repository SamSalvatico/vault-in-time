import { appLabel } from "@financial-life/i18n";
import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Image, Keyboard, StatusBar, useColorScheme, useWindowDimensions, View } from 'react-native';
import { Appbar, BottomNavigation, Drawer, PaperProvider, Text, Button, useTheme } from 'react-native-paper';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { Database } from '@financial-life/data/database';
import { isSamplePortfolioEnabled, setSamplePortfolioEnabled } from '@financial-life/data/portable/sample-portfolio-preference';
import { scheduleAutomaticSync } from '@financial-life/sync/automatic';
import { readConfiguration } from './src/storage';
import {Sync} from './src/screens/Sync';
import {mobileSync,openCompanionDatabase} from './src/sync/runtime';
import { ledgerTheme, signal } from './src/theme';
import { Overview } from './src/screens/Overview';
import { Records } from './src/screens/Records';
import type { EditRequest } from './src/screens/Records';
import { Editor } from './src/screens/Editor';
import { Prices } from './src/screens/Prices';
import { PricingSettings } from './src/screens/PricingSettings';
import { Transfer } from './src/screens/Transfer';
import {
  AppLanguageSettings, AppUnlockSettings, SamplePortfolioSettings, Settings, settingsTitles, TaxResidence, type SettingsPage,
} from './src/screens/Settings';
import { InstrumentGuide } from './src/screens/InstrumentGuide';
import { SharedTaxRules } from './src/screens/SharedTaxRules';
import { ErrorMessage, styles } from './src/components';
import { AppUnlock, useAppUnlock } from './src/AppUnlock';
import { AppLanguageProvider, useAppLanguage } from "./src/AppLanguage";
import { pruneStagedExports } from './src/transfer';
type Tab = 'overview' | 'records' | 'prices' | 'settings';
type Screen = Tab | SettingsPage;
const routes = [
  { key: 'overview', title: 'Overview', focusedIcon: 'chart-box-outline' },
  { key: 'records', title: 'Records', focusedIcon: 'format-list-bulleted' },
  { key: 'prices', title: 'Prices', focusedIcon: 'tag-outline' },
  { key: 'settings', title: 'Settings', focusedIcon: 'cog-outline' },
] satisfies { key: Tab; title: string; focusedIcon: string }[];

type Startup = { db: Database; samplePortfolioEnabled: boolean; error?: never } | { db?: never; error?: string };

function openRecords(): Startup {
  try {
    const db = openCompanionDatabase();
    return { db, samplePortfolioEnabled: isSamplePortfolioEnabled(db) };
  } catch (error) {
    return { error: ErrorMessage(error) };
  }
}

function Companion(){
  const { t: appText } = useAppLanguage();
  const theme=useTheme();
  const brandSymbol=theme.dark?require('./assets/brand/vault-in-time-symbol-white.png'):require('./assets/brand/vault-in-time-symbol-graphite.png');
  const [startup,setStartup]=useState<Startup>({}),[revision,setRevision]=useState(0),[edit,setEdit]=useState<EditRequest|null>(null);
  const [setupAccountId, setSetupAccountId] = useState('');
  const [creatingInstrument, setCreatingInstrument] = useState(false);
  const [createdInstrumentId, setCreatedInstrumentId] = useState<string>();
  const [savedTransactionId, setSavedTransactionId] = useState<string>();
  const [screen, setScreen] = useState<Screen>('overview');
  const [priceRequest,setPriceRequest]=useState<{instrumentId:string;date:string}|null>(null);
  const insets=useSafeAreaInsets(),expanded=useWindowDimensions().width>=840;
  const isSettingsPage = screen in settingsTitles;
  const activeTab = isSettingsPage ? 'settings' : screen;
  const index = routes.findIndex(route => route.key === activeTab);
  useEffect(() => { setStartup(openRecords()); }, []);
  useEffect(() => {
    if (edit || priceRequest) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'overview') return false;
      setPriceRequest(null);
      setScreen(isSettingsPage ? 'settings' : 'overview');
      return true;
    });
    return () => subscription.remove();
  }, [screen, isSettingsPage, edit, priceRequest]);
  const db=startup.db;
  const { covered } = useAppUnlock();
  const available = useRef(false);
  available.current = !covered && !edit && !priceRequest;
  const openedAt = useRef(Date.now());
  useEffect(() => { if (!covered) openedAt.current = Date.now(); }, [covered]);
  useEffect(() => {
    if (!db) return;
    const sync = mobileSync(db);
    let mounted = true;
    const stop = scheduleAutomaticSync({
      active: () => AppState.currentState === 'active' && available.current,
      openedAt: () => openedAt.current,
      ready: sync.status,
      exchange: async (onOpen) => {
        try { await sync.syncAutomatically(onOpen); }
        finally { if (mounted) setRevision((value) => value + 1); }
      },
    });
    return () => { mounted = false; stop(); };
  }, [db]);
  if(!db)return <View style={[styles.page,styles.grow,{paddingTop:insets.top+24,backgroundColor:theme.colors.background}]}><View style={{flexDirection:'row',alignItems:'center',gap:12}}><Image source={brandSymbol} accessible={false} style={{width:32,height:32}} resizeMode="contain"/><Text variant="headlineMedium" accessibilityRole="header">Vault In Time</Text></View><Text accessibilityRole="alert">{startup.error??appText("openingLocalRecords")}</Text>{startup.error&&<Button onPress={() => setStartup(openRecords())}>{appText("retryOpeningDatabase")}</Button>}</View>;
  const changed=()=>setRevision(v=>v+1),config=readConfiguration(db);
  const { samplePortfolioEnabled } = startup;
  const changeSamplePortfolio = (enabled: boolean) => {
    setSamplePortfolioEnabled(db, enabled);
    setStartup({ db, samplePortfolioEnabled: enabled });
  };
  const syncBlocked = mobileSync(db).status().blocked;
  const clearSavedTransaction = () => setSavedTransactionId(undefined);
  const navigate = (next: Screen) => { clearSavedTransaction(); setPriceRequest(null); setScreen(next); };

  const closeEditor = () => {
    setEdit(null);
    setCreatedInstrumentId(undefined);
  };
  const editorHidden = edit !== null || priceRequest !== null;
  return <View style={[styles.grow,{backgroundColor:theme.colors.background}]}>
    {edit && <>
      <View style={[styles.grow, { paddingBottom: insets.bottom }, creatingInstrument && { display: 'none' }]}>
        <Editor db={db} request={edit} active={!creatingInstrument} onClose={closeEditor} onSaved={id => {
          if (screen === 'overview' && edit.kind === 'accounts' && id) setSetupAccountId(id);
          if (screen === 'records' && edit.kind === 'transactions') setSavedTransactionId(id);
          closeEditor();
          changed();
        }}
        onCreateInstrument={screen === 'overview' && edit.kind === 'transactions' ? () => setCreatingInstrument(true) : undefined}
        createdInstrumentId={createdInstrumentId}/>
      </View>
      {creatingInstrument && <View style={{ flex: 1, paddingBottom: insets.bottom }}>
        <Editor db={db} request={{ kind: 'instruments' }} onClose={() => setCreatingInstrument(false)} onSaved={id => {
          Keyboard.dismiss();
          setCreatedInstrumentId(id);
          setCreatingInstrument(false);
          changed();
        }}/>
      </View>}
    </>}
    {priceRequest && <View style={[styles.grow,{paddingTop:insets.top,paddingBottom:insets.bottom}]}>
      <Prices db={db} config={config} onChanged={changed} onPricingSettings={() => navigate('pricing')} initialInstrument={priceRequest.instrumentId}
        initialDate={priceRequest.date} onReturn={() => setPriceRequest(null)}/>
    </View>}
    <View style={[styles.grow,isSettingsPage?undefined:{paddingTop:insets.top},editorHidden?{display:'none'}:undefined]}>
    {isSettingsPage && <Appbar.Header elevated={false} style={{backgroundColor:theme.colors.background}}>
      <Appbar.BackAction accessibilityLabel={appText("backToSettings")} onPress={() => navigate('settings')} />
      <Appbar.Content title={appText(settingsTitles[screen as SettingsPage])} />
    </Appbar.Header>}
    <View style={{flex:1,flexDirection:'row'}}>
      {expanded&&<View style={{width:200,paddingTop:16}}>{routes.map(route=><Drawer.Item key={route.key} label={appLabel(appText, route.title)} icon={route.focusedIcon} active={activeTab===route.key} onPress={()=>navigate(route.key)}/>)}</View>}
      <View style={styles.grow}>
        <View style={[styles.grow,screen!=='overview'?{display:'none'}:undefined]}>
          <Overview db={db} revision={revision} active={screen==='overview'&&!editorHidden} syncBlocked={syncBlocked}
            samplePortfolioEnabled={samplePortfolioEnabled} setupAccountId={setupAccountId} onSelectAccount={setSetupAccountId}
            onCreateAccount={() => setEdit({ kind: 'accounts' })}
            onAddPurchase={(accountId,date) => setEdit({ kind: 'transactions', prefill: { accountId,date } })}
            onRestoreBackup={() => navigate('transfer')} onOpenSync={() => navigate('sync')} onOpenRecords={() => navigate('records')}
            onAddCash={(accountId,date) => setEdit({ kind: 'cash', prefill: { accountId,date } })}
            onOpenPrices={(instrumentId,date) => setPriceRequest({ instrumentId,date })}/>
        </View>
        {screen==='records'&&<Records db={db} savedTransactionId={savedTransactionId} onDismissSave={clearSavedTransaction} onEdit={request=>{clearSavedTransaction();setEdit(request);}}/>}
        {screen==='prices'&&<Prices db={db} config={config} onChanged={changed} onPricingSettings={() => navigate('pricing')}/>}
        {screen==='settings'&&<Settings syncBlocked={syncBlocked} onOpen={navigate}
          samplePortfolioEnabled={samplePortfolioEnabled}/>}
        {screen==='app-language'&&<AppLanguageSettings/>}
        {screen==='app-unlock'&&<AppUnlockSettings/>}
        {screen==='sample-portfolio'&&<SamplePortfolioSettings enabled={samplePortfolioEnabled} onChange={changeSamplePortfolio}/>}
        {screen==='transfer'&&<Transfer db={db} config={config} onChanged={changed}/>}
        {screen==='pricing'&&<PricingSettings db={db} onChanged={changed}/>}
        {screen==='tax-residence'&&<TaxResidence db={db} syncBlocked={syncBlocked} onChanged={changed}/>}
        {screen==='instrument-guide'&&<InstrumentGuide/>}
        {screen==='shared-tax-rules'&&<SharedTaxRules/>}
        <View style={[styles.grow,screen!=='sync'?{display:'none'}:undefined]}><Sync db={db} onChanged={changed} active={screen==='sync'&&!editorHidden} covered={covered}/></View>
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
        onTabPress={({route}) => navigate(route.key)}
        safeAreaInsets={{bottom:insets.bottom}}
        renderIcon={({route,color}) => <MaterialCommunityIcons name={route.focusedIcon as any} size={24} color={color}/>}
      />
    )}
    </View>
  </View>;
}
export default function App(){
  const dark=useColorScheme()==='dark';
  useEffect(pruneStagedExports,[]);
  return <GestureHandlerRootView style={{flex:1}}><SafeAreaProvider><PaperProvider theme={ledgerTheme(dark)} settings={{icon:props=><MaterialCommunityIcons {...props} name={props.name as any}/>}}><StatusBar barStyle={dark?'light-content':'dark-content'}/><AppLanguageProvider><AppUnlock><Companion/></AppUnlock></AppLanguageProvider></PaperProvider></SafeAreaProvider></GestureHandlerRootView>;
}
