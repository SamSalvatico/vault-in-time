import { DataTable } from "./DataTable.tsx";
import { RecordSection } from "./RecordSection.tsx";
import { formatMoney } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useFinancialReadOnly } from "./financial-access.tsx";
import { useRecordEditor } from './useRecordEditor.ts';
import { useEffect, useRef, useState } from 'react';
import type { Account,Instrument } from '@financial-life/domain/contracts';
import type { Income as Payment, IncomeInput } from '@financial-life/domain/income';
import { incomeReminder } from '@financial-life/domain/income';
import { displayDate } from '@financial-life/domain/input';
import { request, write } from './api.ts';
import { TableControls,SortHeader,useTableView } from './TableControls.tsx';
import type { TableDefinition } from './table-query.ts';
export function Income({accounts,instruments,revision,onSaved,onPendingChange}:{accounts:Account[];instruments:Instrument[];revision:number;onSaved:()=>void;onPendingChange?:(pending:boolean)=>void}){
 const { language: appLanguage, t: appText } = useAppLanguage();
 const money = (value: string | number | null | undefined) => formatMoney(appLanguage, value);
 const readOnly=useFinancialReadOnly();
 const initial=():IncomeInput=>({date:new Date().toISOString().slice(0,10),accountId:'',instrumentId:'',paymentType:'dividend',amount:'',note:''});
 const [draft,setDraft]=useState(initial),[rows,setRows]=useState<Payment[]>([]),[editing,setEditing]=useState<string|null>(null),[deleting,setDeleting]=useState<string|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[status,setStatus]=useState('');
 const saving=useRef(false);
 const deleteTrigger=useRef<HTMLButtonElement>(null);
 const editor=useRecordEditor({ready:!loading,empty:rows.length===0});
 const cancel=()=>{setEditing(null);setDraft(initial());setError('');editor.close();};
 useEffect(()=>{let live=true;setLoading(true);request<Payment[]>('/api/income').then(r=>{if(live){setRows(r);setError('');}}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[revision]);
 const account=(id:string)=>accounts.find(a=>a.id===id)?.name??id,instrument=(id:string)=>instruments.find(i=>i.id===id)?.name??id;
 const definition:TableDefinition<Payment>={id:'income-records',label:'Income payments',defaultSort:{field:'date',direction:'desc'},search:r=>[r.id,r.note??'',r.accountId,account(r.accountId),r.instrumentId,instrument(r.instrumentId)],fields:[{id:'date',label:'Payment date',type:'date',value:r=>r.date},{id:'account',label:'Account',type:'choice',value:r=>r.accountId,sortValue:r=>account(r.accountId),options:accounts.map(a=>({value:a.id,label:a.name}))},{id:'instrument',label:'Instrument',type:'choice',value:r=>r.instrumentId,sortValue:r=>instrument(r.instrumentId),options:instruments.map(i=>({value:i.id,label:i.name}))},{id:'paymentType',label:'Payment type',type:'choice',value:r=>r.paymentType,options:[{value:'dividend',label:'Dividend'},{value:'coupon',label:'Coupon'}]},{id:'amount',label:'Net amount',unit:'EUR',type:'decimal',value:r=>r.amount}]};
 const view=useTableView(definition,rows);
 async function save(another=false){if(saving.current)return;saving.current=true;setBusy(true);onPendingChange?.(true);setError('');setStatus('');try{await write('/api/income'+(editing?'/'+editing:''),draft,editing?'PATCH':'POST');setDraft(another?{...draft,amount:'',note:''}:initial());setStatus(editing?'Income updated.':'Income saved.');setEditing(null);if(another)editor.show(undefined,'amount');else editor.close(!editing);onSaved();}catch(e){setError((e as Error).message);}finally{saving.current=false;setBusy(false);onPendingChange?.(false);}}
 async function remove(){if(!deleting||saving.current)return;saving.current=true;setBusy(true);onPendingChange?.(true);setError('');try{await request('/api/income/'+deleting,{method:'DELETE'});if(editing===deleting){setEditing(null);setDraft(initial());}setDeleting(null);setStatus('Income deleted.');onSaved();}catch(e){setError((e as Error).message);}finally{saving.current=false;setBusy(false);onPendingChange?.(false);}}
 return <section><h1>{appText("investmentIncome")}</h1><p>{appText("recordNetDividendAndCouponPaymentsOnTheir")}</p><div className="notice"><p>{incomeReminder}</p></div>
 <RecordSection heading={<h2>{appText("recordedIncomePayments")}</h2>} actions={<button className="primary" ref={editor.toggleRef} type="button" disabled={readOnly || busy} aria-expanded={editor.isOpen} aria-controls="income-editor" onClick={e=>editor.isOpen?editor.close():editor.show(e.currentTarget,'date')}>{editor.isOpen?appText("hideIncomeForm"):appText("addIncome")}</button>} messages={<>
 <p role="status" className={loading?'loading':'success'}>{loading?appText("loadingIncomePayments"):status}</p>{error&&<p role="alert" className="error-list">{appText("errorCheckThePaymentAndTryAgain", { error: error })}</p>}

 {deleting&&<div className="notice" key={deleting}>
   <p id="delete-income-help">{appText("deleteThisIncomePaymentHistoricalReturnsWillRecalculate")}</p>
   <div className="form-actions">
     <button disabled={readOnly || busy} onClick={()=>void remove()}>{appText("confirmDeleteIncome")}</button>
     <button autoFocus aria-describedby="delete-income-help" disabled={busy} onClick={()=>{
       setDeleting(null);
       deleteTrigger.current?.focus();
     }}>{appText("cancelDelete")}</button>
   </div>
 </div>}
 </>} editor={
 <div ref={editor.panelRef} id="income-editor" className="record-editor-panel" hidden={!editor.isOpen}><form className="record-editor" onSubmit={e=>{e.preventDefault();void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='another');}} onKeyDown={e=>{if(e.key==='Escape'&&!busy)cancel();}}><fieldset disabled={busy} className="income-fields"><legend>{editing?appText("editIncomePayment"):appText("addIncomePayment")}</legend>
 <label className="field field-date">{appText("paymentDate")}<input name="date" type="date" required value={draft.date} onChange={e=>setDraft({...draft,date:e.target.value})}/></label>
 <label className="field">{appText("paymentAccount")}<select required value={draft.accountId} onChange={e=>setDraft({...draft,accountId:e.target.value})}><option value="">{appText("chooseAccount")}</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
 <label className="field">{appText("paymentInstrument")}<select required value={draft.instrumentId} onChange={e=>setDraft({...draft,instrumentId:e.target.value})}><option value="">{appText("chooseInstrument")}</option>{instruments.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
 <label className="field">{appText("paymentType")}<select value={draft.paymentType} onChange={e=>setDraft({...draft,paymentType:e.target.value as IncomeInput['paymentType']})}><option value="dividend">{appText("dividend")}</option><option value="coupon">{appText("coupon")}</option></select></label>
 <label className="field">{appText("netAmountReceived")}<input name="amount" required inputMode="decimal" value={draft.amount} onChange={e=>setDraft({...draft,amount:e.target.value})} aria-describedby="income-amount-help"/></label><label className="field">{appText("paymentNote")}<input maxLength={10000} value={draft.note??''} onChange={e=>setDraft({...draft,note:e.target.value})}/></label>
 <div className="form-actions"><button className="primary" disabled={readOnly || !accounts.length||!instruments.length}>{busy?appText("savingIncome"):editing?appText("updateIncome"):appText("saveIncome")}</button><button value="another" disabled={readOnly || !accounts.length||!instruments.length}>{appText("saveAndAddAnotherIncome")}</button><button type="button" onClick={cancel}>{appText("cancelIncome")}</button></div></fieldset></form><p id="income-amount-help" className="field-help">{appText("netEurAmountReceivedIncludingZeroUseA")}</p></div>}>

 {(!loading || rows.length > 0) && <TableControls definition={definition} view={view} cardSortLabel={appText("sortRecords")}/>}
 {rows.length ? (
 <DataTable cards aria-label={appText("incomePayments")}><thead><tr>{definition.fields.map(f=><SortHeader key={f.id} field={f} view={view}>{f.label}</SortHeader>)}<th scope="col" className="row-action-cell">{appText("recordActions_95c4083")}</th></tr></thead><tbody role="rowgroup">{view.rows.map(r=><tr role="row" key={r.id} className={editing===r.id?"selected-record":undefined}><td role="cell" data-label={appText("paymentDate")}><time dateTime={r.date}>{displayDate(r.date)}</time><details className="record-details"><summary>{appText("recordDetails")}</summary><p>{appText("incomeIdId", { id: r.id })}</p><p>{r.note||appText("noNote")}</p></details></td><td role="cell" data-label={appText("account")}>{account(r.accountId)}</td><td role="cell" data-label={appText("instrument")}><strong>{instrument(r.instrumentId)}</strong><span hidden id={"income-row-"+r.id}>{instrument(r.instrumentId)} · {account(r.accountId)} · {displayDate(r.date)} · {appText(r.paymentType==='coupon'?"coupon":"dividend")} · {money(r.amount)}</span></td><td role="cell" data-label={appText("paymentType")}>{r.paymentType==='coupon'?appText("coupon"):appText("dividend")}</td><td role="cell" className="numeric" data-label={appText("netAmountReceived")}>{money(r.amount)}</td><td role="cell" className="row-action-cell"><div className="row-actions"><button disabled={readOnly || busy} aria-describedby={"income-row-"+r.id} onClick={e=>{setEditing(r.id);const {id,...values}=r;setDraft(values);setStatus('');editor.show(e.currentTarget,'date');}}>{appText("edit")}</button><button className="danger-action" disabled={readOnly || busy} aria-describedby={"income-row-"+r.id} onClick={event=>{deleteTrigger.current=event.currentTarget;setDeleting(r.id);}}>{appText("delete")}</button></div></td></tr>)}</tbody></DataTable>
 ) : !loading && !error && <p className="empty">{appText("noRecordedIncomePayments")}</p>}
 </RecordSection></section>;
}
