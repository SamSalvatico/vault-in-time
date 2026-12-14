import type { Database } from "../database.ts";
import { randomUUID } from "./crypto.ts";
import { DomainError } from '@financial-life/domain/contracts';
import { parseDate } from '@financial-life/domain/input';
import { receiptLabels } from '@financial-life/domain/bonds';
import type { ActualLink, BondActual, BondCalendar, BondCalendarFilter, BondForecast, BondPayment, BondPaymentInput, BondReceiptInput, ReceiptStatus } from '@financial-life/domain/bonds';
import { Decimal, replayHolding, settlementTotal } from '@financial-life/domain/finance';
import { listRecords } from './records.ts';
import { listIncome } from './income.ts';
const fail=(message:string,status=422):never=>{throw new DomainError(message,status);};
function date(value:unknown):string { if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return fail('Use a real ISO date');try{return parseDate(value,true);}catch{return fail('Use a real ISO date');} }
function decimal(value:unknown):string {if(typeof value!=='string'||value.length>1000||!/^\d+(?:\.\d+)?$/.test(value))return fail('Use a nonnegative decimal amount');return value;}
function note(value:unknown):string {if(value===undefined)return '';if(typeof value!=='string'||value.length>10000)return fail('Use a note of at most 10000 characters');return value;}
export function shiftBondDate(value:string,days:number){const d=new Date(value+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function listBondPayments(db:Database):BondPayment[]{return db.prepare('SELECT id,instrument_id AS instrumentId,date,payment_type AS paymentType,amount,basis,reference_date AS referenceDate,note FROM bond_payments ORDER BY date,payment_type,id').all() as BondPayment[];}
export function saveBondPayment(db:Database,input:BondPaymentInput,id?:string):BondPayment {
 return db.transaction(()=>{
  const old=id?listBondPayments(db).find(p=>p.id===id):undefined;if(id&&!old)fail('Scheduled payment not found',404);
  const instrument=listRecords(db,'instruments').find(i=>i.id===input.instrumentId);if(!instrument||instrument.assetType!=='bond')return fail('Choose an existing bond');
  if(old&&old.instrumentId!==input.instrumentId)return fail('The bond of a saved payment cannot change');
  if(!['coupon','principal'].includes(input.paymentType))return fail('Choose coupon or principal');
  const row:BondPayment={id:id??randomUUID(),instrumentId:instrument.id,date:date(input.date),paymentType:input.paymentType,amount:input.amount===null?null:decimal(input.amount),basis:old?.basis??listBondPayments(db).find(p=>p.instrumentId===instrument.id)?.basis??instrument.quotation,referenceDate:input.referenceDate==null?null:date(input.referenceDate),note:note(input.note)};
  if(row.paymentType==='principal'&&listBondPayments(db).some(p=>p.instrumentId===row.instrumentId&&p.paymentType==='principal'&&p.id!==row.id))return fail('A bond can have only one final maturity repayment',409);
  if(id)db.prepare('UPDATE bond_payments SET date=?,payment_type=?,amount=?,reference_date=?,note=? WHERE id=?').run(row.date,row.paymentType,row.amount,row.referenceDate,row.note,id);
  else db.prepare('INSERT INTO bond_payments(id,instrument_id,date,payment_type,amount,basis,reference_date,note) VALUES(?,?,?,?,?,?,?,?)').run(row.id,row.instrumentId,row.date,row.paymentType,row.amount,row.basis,row.referenceDate,row.note);
  // A coupon changed to principal cannot keep coupon-income evidence.
  db.prepare("DELETE FROM bond_actual_links WHERE payment_id=? AND ((source_kind='income' AND ?<>'coupon') OR (source_kind='redemption' AND ?='coupon' AND combined=0))").run(row.id,row.paymentType,row.paymentType);
  return row;
 }).immediate();
}
export function deleteBondPayment(db:Database,id:string){if(!db.prepare('DELETE FROM bond_payments WHERE id=?').run(id).changes)fail('Scheduled payment not found',404);}
type Receipt={paymentId:string;accountId:string;status:ReceiptStatus;note:string;quantityOverride:string|null;fingerprint:string;needsReview:number};
const receipts=(db:Database)=>db.prepare('SELECT payment_id AS paymentId,account_id AS accountId,status,note,quantity_override AS quantityOverride,fingerprint,needs_review AS needsReview FROM bond_receipts').all() as Receipt[];
const actualKey=(a:{kind:string;id:string})=>`${a.kind}:${a.id}`;
function candidates(db:Database):BondActual[]{const instruments=listRecords(db,'instruments');return [...listIncome(db).filter(i=>i.paymentType==='coupon').map(i=>({kind:'income' as const,id:i.id,instrumentId:i.instrumentId,accountId:i.accountId,date:i.date,amount:i.amount,components:[]})),...listRecords(db,'transactions').filter(t=>t.action==='redemption').map(t=>({kind:'redemption' as const,id:t.id,instrumentId:t.instrumentId,accountId:t.accountId,date:t.date,amount:settlementTotal(t,instruments.find(i=>i.id===t.instrumentId)!.quotation),components:[]}))];}
function compatible(payment:BondPayment,accountId:string,link:ActualLink,all:BondActual[]){return all.find(a=>actualKey(a)===actualKey(link)&&a.instrumentId===payment.instrumentId&&a.accountId===accountId&&(link.kind==='income'?payment.paymentType==='coupon':payment.paymentType==='principal'||link.combined===true));}
type ForecastContext={
 transactions:ReturnType<typeof listRecords<'transactions'>>;
 openings:ReturnType<typeof listRecords<'openingPositions'>>;
 actuals:BondActual[];
};
function forecast(db:Database,p:BondPayment,accountId:string,today:string,receipt?:Receipt,context?:ForecastContext):BondForecast {
 const referenceDate=p.referenceDate??shiftBondDate(p.date,-1),effectiveDate=referenceDate>today?today:referenceDate;
 const matches=(row:{accountId:string;instrumentId:string})=>row.accountId===accountId&&row.instrumentId===p.instrumentId;
 const transactions=(context?.transactions??listRecords(db,'transactions')).filter(matches);
 const opening=(context?.openings??listRecords(db,'openingPositions')).find(matches);
 const derivedQuantity=replayHolding(transactions,p.basis,effectiveDate,opening).quantity,quantity=receipt?.quantityOverride??derivedQuantity;
 const links=(db.prepare('SELECT source_kind AS kind,source_id AS id,combined FROM bond_actual_links WHERE payment_id=? AND account_id=? ORDER BY source_kind,source_id').all(p.id,accountId) as (ActualLink&{combined:number|boolean})[]).map(l=>({...l,combined:Boolean(l.combined)}));
 const all=context?.actuals??candidates(db),valid=links.filter(l=>compatible(p,accountId,l,all));
 const status=(receipt?.status==='received'||receipt?.status==='partial')&&!valid.length?'unconfirmed':receipt?.status??'unconfirmed';
 const row:BondForecast={id:p.id+':'+accountId,paymentId:p.id,instrumentId:p.instrumentId,accountId,date:p.date,paymentType:p.paymentType,basis:p.basis,referenceDate,effectiveDate,quantity,derivedQuantity,quantityOverride:receipt?.quantityOverride??null,overridden:receipt?.quantityOverride!=null,gross:new Decimal(quantity).isZero()?'0':p.amount===null?null:new Decimal(quantity).times(p.amount).div(p.basis==='percentage'?100:1).toString(),status,note:receipt?.note??'',needsReview:false,links:valid};
 row.needsReview=Boolean(receipt&&(receipt.needsReview||links.length!==valid.length||receipt.fingerprint!==fingerprint(p,row,valid,all)));return row;
}
function fingerprint(p:BondPayment,row:BondForecast,links:ActualLink[],all:BondActual[]){return JSON.stringify([p.date,p.paymentType,p.amount,p.basis,p.referenceDate??null,row.quantity,row.quantityOverride,links.slice().sort((a,b)=>actualKey(a).localeCompare(actualKey(b))).map(l=>[actualKey(l),Boolean(l.combined),all.find(a=>actualKey(a)===actualKey(l))])]);}
export function saveBondReceipt(db:Database,paymentId:string,accountId:string,input:BondReceiptInput,today=new Date().toISOString().slice(0,10)){
 return db.transaction(()=>{
  const p=listBondPayments(db).find(p=>p.id===paymentId);if(!p)return fail('Scheduled payment not found',404);
  if(!listRecords(db,'accounts').some(a=>a.id===accountId))return fail('Choose an existing account');
  if(!Object.hasOwn(receiptLabels,input.status))return fail('Choose a receipt status');
  const text=note(input.note),quantityOverride=input.quantityOverride==null?null:decimal(input.quantityOverride),links=input.links??[];
  if(!Array.isArray(links)||links.length>1000||new Set(links.map(actualKey)).size!==links.length)return fail('Choose each actual record once');
  if(input.status==='not-expected'&&!text.trim())return fail('Not expected requires a note');
  if(['received','partial'].includes(input.status)&&!links.length)return fail('Received and Partly received require actual records');
  const all=candidates(db);for(const link of links)if(!link||!compatible(p,accountId,link,all))return fail('Actual records must match this bond, account and payment type. Identify combined redemption coupons explicitly.');
  const old=receipts(db).find(r=>r.paymentId===paymentId&&r.accountId===accountId);
  const receipt:Receipt={paymentId,accountId,status:input.status,note:text,quantityOverride,fingerprint:'',needsReview:0};
  const row=forecast(db,p,accountId,date(today),receipt);row.links=links;
  const changed=old&&old.quantityOverride!==quantityOverride&&old.status!=='unconfirmed';
  db.prepare('INSERT INTO bond_receipts(payment_id,account_id,status,note,quantity_override,quantity_date,fingerprint,needs_review) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(payment_id,account_id) DO UPDATE SET status=excluded.status,note=excluded.note,quantity_override=excluded.quantity_override,quantity_date=excluded.quantity_date,fingerprint=excluded.fingerprint,needs_review=excluded.needs_review').run(paymentId,accountId,input.status,text,quantityOverride,row.effectiveDate,fingerprint(p,row,links,all),changed?1:0);
  db.prepare('DELETE FROM bond_actual_links WHERE payment_id=? AND account_id=?').run(paymentId,accountId);
  for(const link of links)db.prepare('INSERT INTO bond_actual_links(payment_id,account_id,source_kind,source_id,combined) VALUES(?,?,?,?,?)').run(paymentId,accountId,link.kind,link.id,link.combined?1:0);
  return forecast(db,p,accountId,today,receipts(db).find(r=>r.paymentId===paymentId&&r.accountId===accountId));
 }).immediate();
}
function unresolved(r:BondForecast){return r.needsReview||r.status==='unconfirmed'||r.status==='partial';}
function linkedActuals(rows:BondForecast[],all:BondActual[]):BondActual[]{
 const result:BondActual[]=[];
 for(const row of rows)for(const link of row.links){let actual=result.find(a=>actualKey(a)===actualKey(link));if(!actual){const source=all.find(a=>actualKey(a)===actualKey(link));if(!source)continue;actual={...source,components:[]};result.push(actual);}actual.components.push(row.id);}
 return result;
}

export function bondCalendar(db:Database,filter:BondCalendarFilter={}):BondCalendar{
 const today=date(filter.today??new Date().toISOString().slice(0,10)),from=date(filter.from??today),end=new Date(today+'T12:00:00Z');end.setUTCFullYear(end.getUTCFullYear()+1);const to=date(filter.to??shiftBondDate(end.toISOString().slice(0,10),-1));if(from>to)return fail('The end date must follow the start date');
 if(filter.paymentType&&!['coupon','principal'].includes(filter.paymentType))return fail('Choose coupon or principal');if(filter.status&&!Object.hasOwn(receiptLabels,filter.status))return fail('Choose a receipt status');
 const payments=listBondPayments(db),accounts=listRecords(db,'accounts'),instruments=listRecords(db,'instruments'),saved=receipts(db),all=candidates(db);
 if(filter.accountId&&!accounts.some(a=>a.id===filter.accountId))return fail('Unknown account');if(filter.instrumentId&&!instruments.some(i=>i.id===filter.instrumentId))return fail('Unknown bond');
 const context:ForecastContext={transactions:listRecords(db,'transactions'),openings:listRecords(db,'openingPositions'),actuals:all};
 const allRows:BondForecast[]=[];
 for(const p of payments)for(const a of accounts){const receipt=saved.find(r=>r.paymentId===p.id&&r.accountId===a.id),row=forecast(db,p,a.id,today,receipt,context);if(new Decimal(row.quantity).gt(0)||receipt)allRows.push(row);}
 const matches=(r:BondForecast)=>(!filter.accountId||r.accountId===filter.accountId)&&(!filter.instrumentId||r.instrumentId===filter.instrumentId)&&(!filter.paymentType||r.paymentType===filter.paymentType);
 const scope=allRows.filter(r=>matches(r)&&r.date>=from&&r.date<=to),totals={coupon:{known:'0',unknown:0},principal:{known:'0',unknown:0}};
 for(const r of scope)if(r.status!=='not-expected'){if(r.gross===null)totals[r.paymentType].unknown++;else totals[r.paymentType].known=new Decimal(totals[r.paymentType].known).plus(r.gross).toString();}
 const actuals=linkedActuals(scope,all);
 const quality:BondCalendar['quality']=[];
 for(const i of instruments.filter(i=>i.assetType==='bond'&&(!filter.instrumentId||i.id===filter.instrumentId))){
  const held=accounts.some(a=>{
   if(filter.accountId&&a.id!==filter.accountId)return false;
   const matches=(row:{accountId:string;instrumentId:string})=>row.instrumentId===i.id&&row.accountId===a.id;
   return new Decimal(replayHolding(context.transactions.filter(matches),i.quotation,today,context.openings.find(matches)).quantity).gt(0);
  });
  const schedule=payments.filter(p=>p.instrumentId===i.id);
  if(held||schedule.length){
   if(!schedule.length)quality.push({instrumentId:i.id,reason:'Missing schedule'});
   else if(!schedule.some(p=>p.paymentType==='principal'))quality.push({instrumentId:i.id,reason:'Missing final maturity'});
   if(schedule.some(p=>p.amount===null))quality.push({instrumentId:i.id,reason:'Unknown payment amounts'});
  }
 }
 const awaiting=allRows.filter(r=>matches(r)&&r.date<today&&unresolved(r));
 const rows=scope.filter(r=>(!filter.status||r.status===filter.status)&&(!filter.search||[r.id,r.note,accounts.find(a=>a.id===r.accountId)?.name,instruments.find(i=>i.id===r.instrumentId)?.name].join(' ').toLowerCase().includes(filter.search.toLowerCase())));
 return {today,from,to,payments,accountRows:allRows,rows,awaiting,totals,actuals,actualNet:actuals.reduce((sum,a)=>sum.plus(a.amount),new Decimal(0)).toString(),candidates:all,quality,indicators:{dueToday:allRows.filter(r=>matches(r)&&r.date===today&&unresolved(r)).length,due30:allRows.filter(r=>matches(r)&&r.date>=today&&r.date<=shiftBondDate(today,30)&&unresolved(r)).length,past:awaiting.length}};
}
/** F06: scheduled month plus older unresolved components; actual identities count once. */
export function bondMonthlyReview(db:Database,month:string,today=new Date().toISOString().slice(0,10)){
 if(!/^\d{4}-\d{2}$/.test(month))return fail('Use a YYYY-MM review month');const from=date(month+'-01'),next=new Date(from+'T12:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);const to=shiftBondDate(next.toISOString().slice(0,10),-1),calendar=bondCalendar(db,{from,to,today});const rows=[...calendar.rows,...calendar.awaiting.filter(r=>r.date<from)];const actuals=linkedActuals(rows,calendar.candidates);return {rows,actuals,actualNet:actuals.reduce((sum,a)=>sum.plus(a.amount),new Decimal(0)).toString(),totals:calendar.totals,quality:calendar.quality};
}
