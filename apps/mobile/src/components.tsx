import { type Translator } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage";
import { ScrollView, StyleSheet, View, Alert, Keyboard, KeyboardAvoidingView, Platform, FlatList, Modal, type TextStyle } from 'react-native';
import { Button, Text, TextInput, useTheme, RadioButton } from 'react-native-paper';
import { useContext, useState, type ComponentProps, type ComponentRef, type ReactNode, type Ref } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Decimal } from '@financial-life/domain/finance';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { dateForPicker, dateFromPicker } from './dates';
import { AppUnlockContext } from './app-unlock-context';
import { signal, space, type SignalTheme } from './theme';
export const money=(value: string|null|undefined)=>value==null?'Unknown':new Decimal(value).toFixed(2)+' EUR';
const figure = { fontFamily: signal.figureFont, fontVariant: ['tabular-nums'] } satisfies TextStyle;
export const styles = StyleSheet.create({
  page: { padding: space('5'), gap: space('4'), paddingBottom: space('6') },
  pageColumn: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space('2'), flexWrap: 'wrap' },
  section: { gap: space('3'), marginTop: space('3') },
  item: { gap: space('2'), padding: space('4') },
  panel: { borderRadius: signal.panelRadius },
  grow: { flex: 1 },
  actions: { flexDirection: 'row', gap: space('2'), flexWrap: 'wrap', marginTop: space('2') },
  amount: { ...figure, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  amountSmall: { ...figure, fontSize: 12, lineHeight: 16, fontWeight: '400' },
  amountLarge: { ...figure, fontSize: 22, lineHeight: 28, fontWeight: '600' },
  field: { marginVertical: space('1'), backgroundColor: 'transparent' },
  fieldOutline: { borderRadius: signal.inputRadius },
  touchTarget: { minHeight: 48 },
});

export function PrimaryAction({ contentStyle, ...props }: Omit<ComponentProps<typeof Button>, 'mode' | 'buttonColor' | 'textColor'>) {
  const { colors } = useTheme();
  return <Button {...props} mode="contained" buttonColor={colors.primaryContainer}
    textColor={colors.onPrimaryContainer} contentStyle={[styles.touchTarget, contentStyle]} />;
}
export function Page({ children, scrollRef }: { children: ReactNode; scrollRef?: Ref<ComponentRef<typeof ScrollView>> }) {
  const theme = useTheme();
  return <KeyboardAvoidingView style={[styles.grow, { backgroundColor: theme.colors.background }]}
    behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, styles.pageColumn]}>
      {children}
    </ScrollView>
  </KeyboardAvoidingView>;
}
export function Section({title,children}:{title:string;children:ReactNode}) {return <View style={styles.section}><Text variant="titleLarge" accessibilityRole="header">{title}</Text>{children}</View>;}
export function EmptyState({ title, afterTitle, description, children }: {
  title: string; afterTitle?: ReactNode; description: string; children?: ReactNode;
}) {
  const { colors } = useTheme();
  return <View style={[styles.panel, { backgroundColor: colors.surface, padding: space('5'), gap: space('3') }]}>
    <Text variant="titleLarge" accessibilityRole="header">{title}</Text>
    {afterTitle}
    <Notice>{description}</Notice>
    {children}
  </View>;
}
export function Field({label,value,onChange,disabled=false,decimal=false,secret=false,multiline=false,date,validationError}:{label:string;value:string;onChange:(text:string)=>void;disabled?:boolean;decimal?:boolean;secret?:boolean;multiline?:boolean;date?:'required'|'optional';validationError?:string}) {
  const { t: appText } = useAppLanguage();
  const theme=useTheme();
  function openCalendar(){
    Keyboard.dismiss();
    DateTimePickerAndroid.open({
      value:dateForPicker(value),mode:'date',
      minimumDate:dateForPicker('0001-01-01'),maximumDate:dateForPicker('9999-12-31'),
      onValueChange:(_event,selected)=>onChange(dateFromPicker(selected)),
      positiveButton:{label:appText("datePickerSet"),textColor:theme.colors.primary},
      negativeButton:{label:appText("cancel"),textColor:theme.colors.primary},
      ...(date==='optional'?{neutralButton:{label:appText("datePickerClear"),textColor:theme.colors.primary},onNeutralButtonPress:()=>onChange('')}:{}),
    });
  }
  const input=<TextInput mode="outlined" outlineStyle={styles.fieldOutline} label={date ? undefined : label} accessibilityLabel={label} error={Boolean(validationError)} accessibilityHint={validationError} value={value} disabled={disabled} onChangeText={onChange} right={date&&!disabled?<TextInput.Icon icon="calendar-outline" accessibilityLabel={appText("openCalendarForLabel", { label: label })} forceTextInputFocus={false} hitSlop={4} onPress={openCalendar}/>:undefined} keyboardType={decimal?(Platform.OS==='ios'?'numbers-and-punctuation':'numeric'):'default'} secureTextEntry={secret} autoCapitalize="none" autoCorrect={false} multiline={multiline} style={[styles.field,date&&styles.grow]} contentStyle={date||decimal?figure:undefined}/>;
  if (!date) return input;
  return <View>
    <Text variant="labelLarge" importantForAccessibility="no">{label}</Text>
    <View style={styles.row}>
      {input}
      <Button mode="text" textColor={theme.colors.onSurface} disabled={disabled} accessibilityLabel={appText("useTodayForLabel", { label: label })}
        contentStyle={styles.touchTarget} onPress={()=>{Keyboard.dismiss();onChange(dateFromPicker(new Date()));}}>{appText("today")}</Button>
    </View>
  </View>;
}
export function Choice({label,value,options,onChange}:{label:string;value:string;options:{label:string;value:string}[];onChange:(v:string)=>void}) {
  const { t: appText } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  return <View style={{gap:4}}><Text variant="labelLarge">{label}</Text><RadioButton.Group value={value} onValueChange={onChange}>{options.map(option=><RadioButton.Item key={option.value} label={option.label} value={option.value} color={colors.selection} style={{minHeight:48}} labelStyle={{flexShrink:1}} position="leading"/>)}</RadioButton.Group>{options.length===0&&<Text>{appText("createARecordFirst")}</Text>}</View>;
}
export function Row({title,detail,detailStyle,children,selectable=true}:{title:string;detail?:string;detailStyle?:TextStyle;children?:ReactNode;selectable?:boolean}) {const theme=useTheme();return <View style={[styles.panel, {backgroundColor:theme.colors.surface}]}><View style={styles.item}><Text variant="titleMedium">{title}</Text>{detail&&<Text selectable={selectable} style={detailStyle}>{detail}</Text>}{children}</View></View>;}
export function Notice({ children, error = false, tone = 'neutral', live = false }: {
  children: ReactNode;
  error?: boolean;
  tone?: 'neutral' | 'success' | 'warning';
  live?: boolean;
}) {
  const { colors } = useTheme<SignalTheme>();
  const color = error ? colors.error : tone === 'neutral' ? colors.onSurfaceVariant : colors[tone];
  return <Text accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion={live ? 'polite' : undefined}
    style={[{ color }, tone === 'warning' && { backgroundColor: colors.warningContainer,
      padding: space('2'), borderRadius: signal.controlRadius }]}>{children}</Text>;
}
export function confirm(t: Translator, title: string, message: string, onConfirm: () => void, destructive = false) {
  Alert.alert(title, message, [
    { text: t("cancel"), style: "cancel" },
    { text: t(destructive ? "delete" : "confirmButton"), style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}
export { ErrorMessage } from './errors';
export function Action({children,onPress,disabled=false,label}:{children:string;onPress?:()=>void;disabled?:boolean;label?:string}) {return <Button mode="outlined" onPress={onPress} disabled={disabled} accessibilityLabel={label} contentStyle={styles.touchTarget}>{children}</Button>;}


/** Search keeps long account and instrument lists out of the editor's scroll path. */
export function SearchChoice({label,value,options,onChange,onExitWalkthrough}:{label:string;value:string;options:{label:string;value:string}[];onChange:(value:string)=>void;onExitWalkthrough?:()=>void}) {
  const { t: appText } = useAppLanguage();
  const [open,setOpen]=useState(false),[search,setSearch]=useState('');
  const covered=useContext(AppUnlockContext)?.covered??false;
  const theme=useTheme<SignalTheme>(),insets=useSafeAreaInsets();
  const selected=options.find(option=>option.value===value);
  const matches=options.filter(option=>option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const heading = <Text accessibilityRole="header" variant="titleLarge">{appText("selectValue1", { value1: label.toLowerCase() })}</Text>;
  const searchField = <TextInput mode="outlined" outlineStyle={styles.fieldOutline}
    label={appText("searchValue1", { value1: label.toLowerCase() })} value={search} onChangeText={setSearch}
    autoCorrect={false} style={{marginVertical:space('4')}}/>;
  const cancel = <Button onPress={()=>setOpen(false)} textColor={theme.colors.onSurface} contentStyle={{minHeight:48}}>{appText("cancelSelection")}</Button>;
  return <View style={{gap:6}}>
    <Text variant="labelLarge">{label}</Text>
    <Button mode="outlined" textColor={theme.colors.onSurface} accessibilityLabel={appText("labelValue2", { label: label, value2: selected?.label ?? appText("selectButton") })} onPress={()=>{setSearch('');setOpen(true);}} contentStyle={{minHeight:52,justifyContent:'flex-start'}} labelStyle={{flexShrink:1,textAlign:'left'}} style={{backgroundColor:theme.colors.surface,borderRadius:signal.controlRadius}}>{selected?.label??appText("selectValue1", { value1: label.toLowerCase() })}</Button>
    <Modal visible={open&&!covered} transparent onRequestClose={()=>setOpen(false)}>
      <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':onExitWalkthrough?undefined:'height'} style={{flex:1,justifyContent:'center',backgroundColor:theme.colors.backdrop,paddingTop:insets.top,paddingBottom:insets.bottom}}>
        <View style={[styles.panel,{marginHorizontal:space('5'),padding:space('5'),backgroundColor:theme.colors.surface,maxHeight:'85%'}]}>
          {onExitWalkthrough ? <Button onPress={() => {setOpen(false);onExitWalkthrough();}} contentStyle={styles.touchTarget}>{appText('guideExit')}</Button> : <>{heading}{searchField}</>}
          <FlatList keyboardShouldPersistTaps="handled" data={matches} keyExtractor={option=>option.value}
            ListHeaderComponent={onExitWalkthrough ? searchField : undefined} ListFooterComponent={onExitWalkthrough ? cancel : undefined}
            renderItem={({item})=><RadioButton.Item value={item.value} label={item.label} status={value===item.value?'checked':'unchecked'} onPress={()=>{onChange(item.value);setOpen(false);}} color={theme.colors.selection} labelStyle={{flexShrink:1}} style={{minHeight:48}}/>}
            ListEmptyComponent={<Text>{options.length?appText("noMatchesTryAnotherName"):appText("createARecordInRecordsFirst")}</Text>}/>
          {!onExitWalkthrough && cancel}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </View>;
}
