import type { Database } from "../database.ts";
import type { ReportFilter } from '@financial-life/domain/contracts';
import { DomainError } from '@financial-life/domain/contracts';
import { parseDate } from '@financial-life/domain/input';
import type { ReturnFlow, ReturnAmounts, ReturnReport } from '@financial-life/domain/returns';
import { Decimal, replayHolding, settlementTotal } from '@financial-life/domain/finance';
import { listRecords } from './records.ts';
import { listIncome } from './income.ts';
const day=(date:string)=>Date.parse(date+'T00:00:00Z')/86400000;
// One sign variation proves uniqueness by the generalized Descartes rule.
// Multiple variations can also be certified by cumulative-flow bounds below.
// An unbounded numerical search alone cannot establish uniqueness.
export function solveXirr(flows:Pick<ReturnFlow,'date'|'amount'>[]) {
 const daily=new Map<string,InstanceType<typeof Decimal>>();
 for(const f of flows)if(f.amount!==null)daily.set(f.date,(daily.get(f.date)??new Decimal(0)).plus(f.amount));
 const net=[...daily].filter(([,v])=>!v.isZero()).sort(([a],[b])=>a.localeCompare(b));
 const spanDays=net.length?day(net.at(-1)![0])-day(net[0][0]):0;
 const unavailable=(reason:string)=>({xirr:null,reason,spanDays,shortDuration:spanDays>0&&spanDays<365});
 if(spanDays===0)return unavailable('Insufficient elapsed time between nonzero dated cash flows.');
 if(!net.some(([,v])=>v.isNegative())||!net.some(([,v])=>v.isPositive()))return unavailable('Both invested negative and received positive flows are required for a finite solution.');
 const changes=net.slice(1).filter(([,v],i)=>v.isNegative()!==net[i][1].isNegative()).length;
 const orientation=net[0][1].isNegative()?1:-1;
 let running=new Decimal(0);
 const prefixes=net.slice(0,-1).map(([,v])=>{running=running.plus(v.times(orientation));return running;});
 const total=running.plus(net.at(-1)![1].times(orientation));
 // Summation by parts: if every pre-terminal cumulative amount is <=0
 // and the final sum is >=0, NPV has no negative log-rate root. NPV
 // divided by the terminal discount factor is strictly decreasing at
 // nonnegative log rates, so its root is unique. Reverse time and signs
 // for the corresponding nonpositive-rate case (all suffix amounts >=0).
 const cumulativeUnique=(total.gte(0)&&prefixes.every(v=>v.lte(0)))
  ||(total.lte(0)&&prefixes.every(v=>total.minus(v).gte(0)));
 if(changes!==1&&!cumulativeUnique)return unavailable('A stable unique solution is not established: the cash-flow schedule can have ambiguous rates.');
 // At r=0 the NPV is the exact monetary sum; avoid numerical negative zero.
 if(net.reduce((sum,[,v])=>sum.plus(v),new Decimal(0)).isZero())return {xirr:'0',reason:null,spanDays,shortDuration:spanDays<365};
 const scale=Decimal.max(...net.map(([,v])=>v.abs()));
 const terms=net.map(([date,v])=>({amount:v.div(scale).toNumber(),years:(day(date)-day(net[0][0]))/365}));
 if(terms.some(t=>!Number.isFinite(t.amount)||t.amount===0))return unavailable('The cash-flow amounts exceed the supported numerical range.');
 // Scale exponents together to avoid overflow without changing root signs.
 const value=(x:number)=>{const offset=x<0?-terms.at(-1)!.years*x:0;return terms.reduce((sum,t)=>sum+t.amount*Math.exp(-t.years*x-offset),0);};
 let low=-36,high=700,lo=value(low),hi=value(high);
 if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo===0||hi===0||Math.sign(lo)===Math.sign(hi))return unavailable('No stable finite solution in the supported rate range.');
 for(let i=0;i<180;i++){const mid=(low+high)/2,v=value(mid);if(Math.sign(v)===Math.sign(lo)){low=mid;lo=v;}else high=mid;}
 const x=(low+high)/2,rate=Math.expm1(x);
 if(!Number.isFinite(rate)||rate<=-1||Math.abs(value(x))>1e-10)return unavailable('No stable finite solution in the supported rate range.');
 return {xirr:new Decimal(rate).times(100).toString(),reason:null,spanDays,shortDuration:spanDays<365};
}
function amounts(flows:ReturnFlow[]):ReturnAmounts {
 const sum=(sources:ReturnFlow['source'][])=>flows.filter(f=>sources.includes(f.source)).reduce((a,f)=>a.plus(f.amount??0),new Decimal(0));
 const knownOpening=sum(['opening']).negated().toString(),knownClosing=sum(['closing']).toString();
 const complete=flows.every(f=>f.amount!==null),opening=flows.some(f=>f.source==='opening'&&f.amount===null)?null:knownOpening,closing=flows.some(f=>f.source==='closing'&&f.amount===null)?null:knownClosing;
 const firstTrackedDate=flows.flatMap(f=>f.firstTrackedDate?[f.firstTrackedDate]:[]).sort()[0];
 const crossesOpening=flows.some(f=>f.firstTrackedDate&&f.date<f.firstTrackedDate);
 const reason=crossesOpening
  ? 'The period includes an opening position date. Known amounts are partial.'
  : 'A required opening or closing price is missing. Known amounts are partial.';
 return {opening,closing,knownOpening,knownClosing,purchases:sum(['buy']).negated().toString(),disposals:sum(['sell','redemption']).toString(),income:sum(['dividend','coupon']).toString(),gain:complete?sum(['opening','closing','buy','sell','redemption','dividend','coupon']).toString():null,complete,...solveXirr(flows),...(!complete?{xirr:null,reason}:{}),...(firstTrackedDate?{firstTrackedDate}:{})};
}
export function investmentReturns(db:Database,from:string,to:string,filter:ReportFilter):ReturnReport {
 for(const date of [from,to]){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new DomainError('Use an ISO report date');parseDate(date,true);}
 if(from>to)throw new DomainError('The end date must be on or after the start date');
 const openingDate=new Date((day(from)-1)*86400000).toISOString().slice(0,10);
 if(openingDate.length!==10)throw new DomainError('Opening boundary is outside the supported date range');
 const accounts=listRecords(db,'accounts').filter(a=>!filter.accountIds?.length||filter.accountIds.includes(a.id));
 const instruments=listRecords(db,'instruments').filter(i=>!filter.assetTypes?.length||filter.assetTypes.includes(i.assetType));
 const trades=listRecords(db,'transactions'),income=listIncome(db),prices=listRecords(db,'prices'),openingPositions=listRecords(db,'openingPositions');
 const flows:ReturnFlow[]=[];
 for(const a of accounts)for(const i of instruments){
  const history=trades.filter(t=>t.accountId===a.id&&t.instrumentId===i.id&&t.date<=to);
  const period=history.filter(t=>t.date>=from),payments=income.filter(p=>p.accountId===a.id&&p.instrumentId===i.id&&p.date>=from&&p.date<=to);
  const position=openingPositions.find(row=>row.accountId===a.id&&row.instrumentId===i.id&&row.date<=to);
  const openingQuantity=replayHolding(history,i.quotation,openingDate,position).quantity,closingQuantity=replayHolding(history,i.quotation,to,position).quantity;
  if(new Decimal(openingQuantity).isZero()&&new Decimal(closingQuantity).isZero()&&!period.length&&!payments.length)continue;
  const base={accountId:a.id,accountName:a.name,instrumentId:i.id,instrumentName:i.name};
  const boundary=(date:string,quantity:string,source:'opening'|'closing')=>{
   const price=prices.filter(p=>p.instrumentId===i.id&&p.date<=date).at(-1);
   const firstTrackedDate=source==='opening'?position?.date:undefined;
   const beforeHistory=firstTrackedDate&&date<firstTrackedDate;
   const held=new Decimal(quantity);
   const amount=beforeHistory?null:held.isZero()?'0':price?held.times(price.quote).div(i.quotation==='percentage'?100:1).times(source==='opening'?-1:1).toString():null;
   flows.push({...base,date,amount,source,sourceId:null,priceDate:held.isZero()?null:price?.date??null,...(firstTrackedDate?{firstTrackedDate}:{})});
  };
  boundary(openingDate,openingQuantity,'opening');
  for(const t of period)flows.push({...base,date:t.date,amount:new Decimal(settlementTotal(t,i.quotation)).times(t.action==='buy'?-1:1).toString(),source:t.action,sourceId:t.id,priceDate:null});
  for(const p of payments)flows.push({...base,date:p.date,amount:p.amount,source:p.paymentType,sourceId:p.id,priceDate:null});
  boundary(to,closingQuantity,'closing');
 }
 flows.sort((a,b)=>a.date.localeCompare(b.date)||a.accountId.localeCompare(b.accountId)||a.instrumentId.localeCompare(b.instrumentId)||a.source.localeCompare(b.source)||String(a.sourceId).localeCompare(String(b.sourceId)));
 const group=(field:'accountId'|'instrumentId',name:'accountName'|'instrumentName')=>[...new Set(flows.map(f=>f[field]))].map(id=>{const selected=flows.filter(f=>f[field]===id);return {id,name:selected[0][name],...amounts(selected)};});
 return {from,to,openingDate,total:amounts(flows),byInstrument:group('instrumentId','instrumentName'),byAccount:group('accountId','accountName'),flows,empty:!flows.length};
}
