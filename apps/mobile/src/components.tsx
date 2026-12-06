import { type Translator } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage";
import { ScrollView, StyleSheet, View, Alert, Keyboard, KeyboardAvoidingView, Platform, FlatList, Modal } from 'react-native';
import { Button, Text, TextInput, useTheme, RadioButton } from 'react-native-paper';
import { useContext, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Decimal } from '@financial-life/domain/finance';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { dateForPicker, dateFromPicker } from './dates';
import { AppUnlockContext } from './app-unlock-context';
export const money=(value: string|null|undefined)=>value==null?'Unknown':new Decimal(value).toFixed(2)+' EUR';
export const styles=StyleSheet.create({page:{padding:20,gap:16,paddingBottom:32},row:{flexDirection:'row',alignItems:'center',gap:8,flexWrap:'wrap'},section:{gap:12,marginTop:12},item:{gap:8,padding:16},grow:{flex:1},actions:{flexDirection:'row',gap:8,flexWrap:'wrap',marginTop:8},amount:{fontVariant:['tabular-nums']},field:{marginVertical:4,backgroundColor:'transparent'}});
export function Page({children,scrollRef}: {children:ReactNode;scrollRef?:Ref<ComponentRef<typeof ScrollView>>}) { const theme=useTheme();return <KeyboardAvoidingView style={[styles.grow,{backgroundColor:theme.colors.background}]} behavior={Platform.OS==='ios'?'padding':undefined}><ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>{children}</ScrollView></KeyboardAvoidingView>; }
export function Section({title,children}:{title:string;children:ReactNode}) {return <View style={styles.section}><Text variant="titleLarge" accessibilityRole="header">{title}</Text>{children}</View>;}
export function Field({label,value,onChange,decimal=false,secret=false,multiline=false,date}:{label:string;value:string;onChange:(text:string)=>void;decimal?:boolean;secret?:boolean;multiline?:boolean;date?:'required'|'optional'}) {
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
  const input=<TextInput mode="outlined" outlineStyle={{borderRadius:10}} label={label} accessibilityLabel={label} value={value} onChangeText={onChange} right={date?<TextInput.Icon icon="calendar-outline" accessibilityLabel={appText("openCalendarForLabel", { label: label })} forceTextInputFocus={false} hitSlop={4} onPress={openCalendar}/>:undefined} keyboardType={decimal?(Platform.OS==='ios'?'numbers-and-punctuation':'numeric'):'default'} secureTextEntry={secret} autoCapitalize="none" autoCorrect={false} multiline={multiline} style={[styles.field,date&&styles.grow]}/>;
  return date?<View style={styles.row}>{input}<Button mode="text" textColor={theme.colors.onSurface} accessibilityLabel={appText("useTodayForLabel", { label: label })} contentStyle={{minHeight:48}} onPress={()=>{Keyboard.dismiss();onChange(dateFromPicker(new Date()));}}>{appText("today")}</Button></View>:input;
}
export function Choice({label,value,options,onChange}:{label:string;value:string;options:{label:string;value:string}[];onChange:(v:string)=>void}) {
  const { t: appText } = useAppLanguage();
  return <View style={{gap:4}}><Text variant="labelLarge">{label}</Text><RadioButton.Group value={value} onValueChange={onChange}>{options.map(option=><RadioButton.Item key={option.value} label={option.label} value={option.value} style={{minHeight:48}} labelStyle={{flexShrink:1}} position="leading"/>)}</RadioButton.Group>{options.length===0&&<Text>{appText("createARecordFirst")}</Text>}</View>;
}
export function Row({title,detail,children}:{title:string;detail?:string;children?:ReactNode}) {const theme=useTheme();return <View style={{backgroundColor:theme.colors.surface,borderRadius:16}}><View style={styles.item}><Text variant="titleMedium">{title}</Text>{detail&&<Text selectable>{detail}</Text>}{children}</View></View>;}
export function Notice({children,error=false}:{children:ReactNode;error?:boolean}) {const theme=useTheme();return <Text accessibilityRole={error?'alert':undefined} style={{color:error?theme.colors.error:theme.colors.onSurfaceVariant}}>{children}</Text>;}
export function confirm(t: Translator, title: string, message: string, onConfirm: () => void, destructive = false) {
  Alert.alert(title, message, [
    { text: t("cancel"), style: "cancel" },
    { text: t(destructive ? "delete" : "confirmButton"), style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}
export { ErrorMessage } from './errors';
export function Action({children,onPress,disabled=false}:{children:string;onPress:()=>void;disabled?:boolean}) {return <Button mode="outlined" onPress={onPress} disabled={disabled} contentStyle={{minHeight:48}}>{children}</Button>;}


/** Search keeps long account and instrument lists out of the editor's scroll path. */
export function SearchChoice({label,value,options,onChange}:{label:string;value:string;options:{label:string;value:string}[];onChange:(value:string)=>void}) {
  const { t: appText } = useAppLanguage();
  const [open,setOpen]=useState(false),[search,setSearch]=useState('');
  const covered=useContext(AppUnlockContext)?.covered??false;
  const theme=useTheme(),insets=useSafeAreaInsets();
  const selected=options.find(option=>option.value===value);
  const matches=options.filter(option=>option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  return <View style={{gap:6}}>
    <Text variant="labelLarge">{label}</Text>
    <Button mode="outlined" textColor={theme.colors.onSurface} accessibilityLabel={appText("labelValue2", { label: label, value2: selected?.label ?? appText("selectButton") })} onPress={()=>{setSearch('');setOpen(true);}} contentStyle={{minHeight:52,justifyContent:'flex-start'}} labelStyle={{flexShrink:1,textAlign:'left'}} style={{backgroundColor:theme.colors.surface,borderRadius:10}}>{selected?.label??appText("selectValue1", { value1: label.toLowerCase() })}</Button>
    <Modal visible={open&&!covered} transparent onRequestClose={()=>setOpen(false)}><KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':'height'} style={{flex:1,justifyContent:'center',backgroundColor:'#00000066',paddingTop:insets.top,paddingBottom:insets.bottom}}><View style={{marginHorizontal:20,padding:20,borderRadius:16,backgroundColor:theme.colors.surface,maxHeight:'85%'}}>
      <Text accessibilityRole="header" variant="titleLarge">{appText("selectValue1", { value1: label.toLowerCase() })}</Text>
      <TextInput mode="outlined" outlineStyle={{borderRadius:10}} label={appText("searchValue1", { value1: label.toLowerCase() })} value={search} onChangeText={setSearch} autoCorrect={false} style={{marginVertical:16}}/>
      <FlatList keyboardShouldPersistTaps="handled" data={matches} keyExtractor={option=>option.value} renderItem={({item})=><RadioButton.Item value={item.value} label={item.label} status={value===item.value?'checked':'unchecked'} onPress={()=>{onChange(item.value);setOpen(false);}} color={theme.colors.onSurface} labelStyle={{flexShrink:1}} style={{minHeight:48}}/>} ListEmptyComponent={<Text>{options.length?appText("noMatchesTryAnotherName"):appText("createARecordInRecordsFirst")}</Text>}/>
      <Button onPress={()=>setOpen(false)} textColor={theme.colors.onSurface} contentStyle={{minHeight:48}}>{appText("cancelSelection")}</Button>
    </View></KeyboardAvoidingView></Modal>
  </View>;
}
