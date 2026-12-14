import type { Database } from "../database.ts";
import { randomUUID, sha256 } from "./crypto.ts";
import { DomainError } from '@financial-life/domain/contracts';
import type { Account } from '@financial-life/domain/contracts';
import { parseDate } from '@financial-life/domain/input';
import { emptyReviewEvidence, previousReviewMonth } from '@financial-life/domain/reviews';
import type { CashComparison, LiveReviewIssue, MonthlyReview, ReviewAccount, ReviewCheckKey, ReviewEvidence, ReviewVersion } from '@financial-life/domain/reviews';
import { Decimal, replayHolding } from '@financial-life/domain/finance';
import { listRecords, mutateRecord, saveBatch } from './records.ts';
import { calculatedCash, listCashAdjustments } from './cash.ts';
import { listIncome } from './income.ts';
import { bondMonthlyReview, listBondPayments } from './bonds.ts';

const fail=(message:string,status=422):never=>{throw new DomainError(message,status);};
const hash=(value:unknown)=>sha256(JSON.stringify(value));
const cents=(value:string)=>new Decimal(value).toFixed(2,Decimal.ROUND_HALF_UP);
function day(value:unknown):string {if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return fail('Use a real ISO date');try{return parseDate(value,true);}catch{return fail('Use a real ISO date');}}
function text(value:unknown,max=10000):string {if(typeof value!=='string'||value.length>max)return fail(`Use text of at most ${max} characters`);return value;}
function amount(value:unknown,signed=false):string|null {if(value===null)return null;if(typeof value!=='string'||value.length>1000||!(signed?/^-?\d+(?:\.\d+)?$/:/^\d+(?:\.\d+)?$/).test(value))return fail('Use a decimal amount, or leave it unknown');return value;}
export type ReviewOptions={today?:string;staleDays?:number|string};
export function reviewPeriod(month:string,today=new Date().toISOString().slice(0,10)) {
 today=day(today);month=month||previousReviewMonth(today);if(!/^\d{4}-\d{2}$/.test(month))return fail('Use a YYYY-MM review month');const from=day(month+'-01');const next=new Date(from+'T12:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);next.setUTCDate(0);const to=next.toISOString().slice(0,10);if(from>today)return fail('Choose the current month or an earlier month');return {month,from,to,today};
}
type SavedAccount={accountId:string;accountJson:string;evidenceJson:string;status:ReviewAccount['status'];notApplicableReason:string;snapshotHistoryJson:string};
type SavedCheck={checkKey:string;decision:'ok'|'exception';reason:string;checkedAt:string;fingerprint:string;evidenceJson:string;needsReview:number};
type Dependency={kind:string;id?:string;account?:string;instrument?:string;from?:string;to?:string};
const savedAccounts=(db:Database,month:string)=>db.prepare('SELECT account_id AS accountId,account_json AS accountJson,evidence_json AS evidenceJson,status,not_applicable_reason AS notApplicableReason,snapshot_history_json AS snapshotHistoryJson FROM review_accounts WHERE month=? ORDER BY account_id').all(month) as SavedAccount[];
const savedChecks=(db:Database,month:string,accountId:string)=>db.prepare('SELECT check_key AS checkKey,decision,reason,checked_at AS checkedAt,fingerprint,evidence_json AS evidenceJson,needs_review AS needsReview FROM review_checks WHERE month=? AND account_id=?').all(month,accountId) as SavedCheck[];
export function normalizeReviewEvidence(db:Database,raw:ReviewEvidence,month:string):ReviewEvidence {
 if(!raw||typeof raw!=='object'||!Array.isArray(raw.positions)||raw.positions.length>1000)return fail('Enter statement positions as a list of at most 1000 rows');
 if(typeof raw.positionsComplete!=='boolean'||typeof raw.incomeEntered!=='boolean')return fail('Confirm statement positions and income explicitly');
 const balanceDate=raw.balanceDate===null?null:day(raw.balanceDate),issueDate=raw.issueDate===null?null:day(raw.issueDate);
 if(balanceDate&&balanceDate.slice(0,7)!==month)return fail('The statement balance date must be in the review month');
 const instruments=listRecords(db,'instruments');
 const positions=raw.positions.map(p=>{if(!p||typeof p!=='object')return fail('Enter a statement position');const instrumentId=p.instrumentId===null?null:text(p.instrumentId,1000);if(instrumentId&&!instruments.some(i=>i.id===instrumentId))return fail('Identify an existing instrument, or leave this position unidentified');return {label:text(p.label,1000),instrumentId,quantity:amount(p.quantity)};});
 const ids=positions.flatMap(p=>p.instrumentId?[p.instrumentId]:[]);if(new Set(ids).size!==ids.length)return fail('Enter one combined quantity for each identified instrument');
 return {balanceDate,issueDate,reference:text(raw.reference,1000),notes:text(raw.notes),cash:amount(raw.cash,true),positions,positionsComplete:raw.positionsComplete,incomeEntered:raw.incomeEntered};
}
function prepareReview(db:Database,month:string,options:ReviewOptions={}) {
 const period=reviewPeriod(month,options.today);const stored=db.prepare('SELECT stale_days AS staleDays,status FROM monthly_reviews WHERE month=?').get(period.month) as {staleDays:number;status:MonthlyReview['status']}|undefined;
 const staleDays=options.staleDays===undefined?stored?.staleDays??7:Number(options.staleDays);if(!Number.isSafeInteger(staleDays)||staleDays<0)return fail('Use a nonnegative whole number of stale-price days');
 db.prepare('INSERT INTO monthly_reviews(month,stale_days) VALUES(?,?) ON CONFLICT(month) DO UPDATE SET stale_days=excluded.stale_days').run(period.month,staleDays);
 return {...period,staleDays,storedStatus:stored?.status??'draft'};
}
function accountComparison(db:Database,account:Account,saved:SavedAccount,period:ReturnType<typeof prepareReview>) {
 const {month,from,to,today,staleDays}=period,evidence=JSON.parse(saved.evidenceJson) as ReviewEvidence,comparisonDate=evidence.balanceDate??to;
 const instruments=listRecords(db,'instruments'),allTransactions=listRecords(db,'transactions'),transactions=allTransactions.filter(t=>t.accountId===account.id&&t.date<=to),snapshots=listRecords(db,'cash').filter(s=>s.accountId===account.id&&s.date<=to),adjustments=listCashAdjustments(db).filter(a=>a.accountId===account.id),allPrices=listRecords(db,'prices');
 const openingPositions=listRecords(db,'openingPositions').filter(p=>p.accountId===account.id&&p.date<=to);
 const comparedOpenings=openingPositions.filter(p=>p.date<=comparisonDate);
 const holdings=(date:string)=>instruments.map(i=>({
  instrument:i,
  quantity:replayHolding(transactions.filter(t=>t.instrumentId===i.id),i.quotation,date,openingPositions.find(p=>p.instrumentId===i.id)).quantity,
 })).filter(h=>!new Decimal(h.quantity).isZero());
 const compared=holdings(comparisonDate),monthEnd=holdings(to);
 const quantities:ReviewAccount['quantities']=compared.map(h=>{const p=evidence.positions.find(p=>p.instrumentId===h.instrument.id);const statement=p?.quantity??(p?null:evidence.positionsComplete?'0':null);return {instrumentId:h.instrument.id,label:h.instrument.name,recorded:h.quantity,statement,difference:statement===null?null:new Decimal(h.quantity).minus(statement).toString()};});
 for(const p of evidence.positions)if(!p.instrumentId||!quantities.some(q=>q.instrumentId===p.instrumentId))quantities.push({instrumentId:p.instrumentId,label:p.label||instruments.find(i=>i.id===p.instrumentId)?.name||'Unidentified position',recorded:p.instrumentId&&instruments.some(i=>i.id===p.instrumentId)?'0':null,statement:p.quantity,difference:p.instrumentId&&instruments.some(i=>i.id===p.instrumentId)&&p.quantity!==null?new Decimal(0).minus(p.quantity).toString():null});
 const prices=monthEnd.map(h=>{const p=allPrices.filter(p=>p.instrumentId===h.instrument.id&&p.date<=to).at(-1);const ageDays=p?(Date.parse(to)-Date.parse(p.date))/86400000:null;return {instrumentId:h.instrument.id,name:h.instrument.name,date:p?.date??null,quote:p?.quote??null,ageDays,outdated:ageDays!==null&&ageDays>staleDays};});
 const baseline=snapshots.filter(s=>s.date<=comparisonDate).at(-1),sameDate=snapshots.find(s=>s.date===comparisonDate)??null,calculated=calculatedCash(baseline,adjustments,comparisonDate),statement=evidence.cash===null?null:cents(evidence.cash);
 const cash:CashComparison|null=account.holdsCash?{date:comparisonDate,statement,sameDate,baseline:baseline??null,calculated,difference:statement===null||calculated.value===null?null:new Decimal(statement).minus(cents(calculated.value)).toFixed(2),snapshotDifference:statement===null||!sameDate?null:new Decimal(statement).minus(cents(sameDate.balance)).toFixed(2),monthEndObserved:snapshots.some(s=>s.date===to)}:null;
 const income=listIncome(db).filter(i=>i.accountId===account.id&&i.date>=from&&i.date<=to).map(i=>({...i,instrumentName:instruments.find(x=>x.id===i.instrumentId)?.name??i.instrumentId}));
 const monthlyBonds=bondMonthlyReview(db,month,today),bonds=monthlyBonds.rows.filter(r=>r.accountId===account.id),actuals=monthlyBonds.actuals.filter(a=>a.accountId===account.id),expectedGross={coupon:{known:'0',unknown:0},principal:{known:'0',unknown:0}};
 for(const row of bonds.filter(b=>b.date>=from&&b.date<=to&&b.status!=='not-expected')){if(row.gross===null)expectedGross[row.paymentType].unknown++;else expectedGross[row.paymentType].known=new Decimal(expectedGross[row.paymentType].known).plus(row.gross).toString();}
 const payments=listBondPayments(db).filter(p=>bonds.some(b=>b.paymentId===p.id)),bondQuality=monthlyBonds.quality.filter(q=>monthEnd.some(h=>h.instrument.id===q.instrumentId)||bonds.some(b=>b.instrumentId===q.instrumentId));
 const openingSources=openingPositions.length?{openingPositions}:{};
 const sources={transactions,prices:allPrices.filter(p=>prices.some(x=>x.instrumentId===p.instrumentId&&x.date===p.date)),cash:snapshots,instruments:instruments.filter(i=>transactions.some(t=>t.instrumentId===i.id)||openingPositions.some(p=>p.instrumentId===i.id)||evidence.positions.some(p=>p.instrumentId===i.id)||income.some(p=>p.instrumentId===i.id)||bonds.some(p=>p.instrumentId===i.id)),payments,...openingSources};
 const accountBase={id:account.id,name:account.name,institution:account.institution,kind:account.kind,holdsCash:account.holdsCash,trackingStart:!account.trackingStart||account.trackingStart<=from?from:account.trackingStart>to?'after-month':account.trackingStart,trackingEnd:!account.trackingEnd||account.trackingEnd>=to?to:account.trackingEnd<from?'before-month':account.trackingEnd};
 const definitions:{key:ReviewCheckKey;issues:string[];issueDetails:LiveReviewIssue[];basis:unknown;dependencies:Dependency[]}[]=[];
 const common:Dependency[]=[{kind:'accounts',id:account.id}];
 const issue=(messageKey:string,message:string,messageValues?:LiveReviewIssue['messageValues']):LiveReviewIssue=>({messageKey,message,messageValues});
 const add=(key:ReviewCheckKey,issueDetails:LiveReviewIssue[],basis:unknown,dependencies:Dependency[]=[])=>{
  const issues=issueDetails.map(detail=>detail.message);
  definitions.push({key,issues,issueDetails,basis:{account:accountBase,basis,issues},dependencies:[...common,...dependencies]});
 };
 add('statement', [...(!evidence.balanceDate?[issue('reviewMissingBalanceDate','Missing statement balance date')]:evidence.balanceDate!==to?[issue('reviewBalanceNotMonthEnd','Statement balances are not dated at month-end')]:[]),...(!evidence.reference.trim()?[issue('reviewMissingReference','Missing statement reference')]:[])],{balanceDate:evidence.balanceDate,issueDate:evidence.issueDate,reference:evidence.reference,notes:evidence.notes});
 if(cash)add('cash',[...(statement===null?[issue('reviewUnknownCash','Statement cash is unknown')]:[]),...(!cash.monthEndObserved?[issue('reviewMissingCashSnapshot','Missing observed month-end cash snapshot')]:[]),...(cash.calculated.value===null?[issue('reviewMissingBaseline','Calculated cash has no baseline snapshot')]:[]),...(cash.difference!==null&&!new Decimal(cash.difference).isZero()?[issue('reviewCashDiffers','Statement cash differs from calculated cash')]:[]),...(cash.snapshotDifference!==null&&!new Decimal(cash.snapshotDifference).isZero()?[issue('reviewCashDiffersSameDate','Statement cash differs from the same-date snapshot')]:[])],{cash,adjustments:adjustments.filter(a=>baseline&&a.date>baseline.date&&a.date<=comparisonDate)},[{kind:'cash_snapshots',account:account.id,from:baseline?.date,to:comparisonDate},{kind:'cash_snapshots',account:account.id,from:to,to},{kind:'cash_adjustments',account:account.id,from:baseline?.date,to:comparisonDate}]);
 if(account.kind==='broker'||quantities.length){
  add('quantities',[...(!evidence.positionsComplete?[issue('reviewPositionsIncomplete','Statement positions are not confirmed complete')]:[]),...quantities.flatMap(p=>!p.instrumentId||p.recorded===null?[issue('reviewUnknownInstrument',`Unidentified or unavailable statement instrument: ${p.label}`,{name:p.label})]:p.statement===null?[issue('reviewUnknownQuantity',`Unknown statement quantity: ${p.label}`,{name:p.label})]:p.difference!==null&&!new Decimal(p.difference).isZero()?[issue('reviewQuantityDifference',`Quantity difference: ${p.label}`,{name:p.label})]:[])],{
   date:comparisonDate,quantities,positions:evidence.positions,complete:evidence.positionsComplete,
   transactions:transactions.filter(t=>t.date<=comparisonDate),
   ...(comparedOpenings.length?{openingPositions:comparedOpenings}:{}),
  },[{kind:'transactions',account:account.id,to:comparisonDate},{kind:'opening_positions',account:account.id,to:comparisonDate},...sources.instruments.map(i=>({kind:'instruments',id:i.id}))]);
  add('prices',prices.flatMap(p=>p.date===null?[issue('reviewMissingPrice',`Missing price: ${p.name}`,{name:p.name})]:p.outdated?[issue('reviewOutdatedPrice',`Outdated price: ${p.name}`,{name:p.name})]:[]),{date:to,prices},[{kind:'transactions',account:account.id,to},{kind:'opening_positions',account:account.id,to},...prices.map(p=>({kind:'prices',instrument:p.instrumentId,from:p.date??undefined,to})),...monthEnd.map(h=>({kind:'instruments',id:h.instrument.id}))]);
 }
  add('income',evidence.incomeEntered?[]:[issue('reviewIncomeIncomplete','Statement income is not confirmed entered')],{income,entered:evidence.incomeEntered},[{kind:'income',account:account.id,from,to}]);
 if(bonds.length||bondQuality.length){
  const deps:Dependency[]=[...bonds.flatMap(b=>[{kind:'bond_payments',id:b.paymentId},{kind:'bond_receipts',id:b.paymentId,account:account.id},{kind:'bond_actual_links',id:b.paymentId,account:account.id},{kind:'transactions',account:account.id,instrument:b.instrumentId,to:b.effectiveDate},{kind:'opening_positions',account:account.id,instrument:b.instrumentId,to:b.effectiveDate}]),...actuals.map(a=>({kind:a.kind==='income'?'income':'transactions',id:a.id})),...monthEnd.filter(h=>h.instrument.assetType==='bond').map(h=>({kind:'bond_payments',instrument:h.instrument.id,to}))];
  add('bonds',[...bonds.filter(b=>b.needsReview||b.status==='unconfirmed'||b.status==='partial').map(b=>issue('reviewBondIssue',`${b.paymentType} on ${b.date}: ${b.needsReview?'Needs review':b.status}`,{payment:b.paymentType,date:b.date,status:b.needsReview?'Needs review':b.status})),...bondQuality.map(q=>({message:q.reason}))],{bonds,actuals,payments,bondQuality},deps);
 }
 const savedCheckRows=savedChecks(db,month,account.id);
 const checks=definitions.map(d=>{const previous=savedCheckRows.find(c=>c.checkKey===d.key),fingerprint=hash(d.basis),needsReview=Boolean(previous&&(previous.needsReview||previous.fingerprint!==fingerprint));if(needsReview)db.prepare('UPDATE review_checks SET needs_review=1 WHERE month=? AND account_id=? AND check_key=?').run(month,account.id,d.key);return {key:d.key,issues:d.issues,issueDetails:d.issueDetails,fingerprint,decision:previous?.decision??null,reason:previous?.reason??'',checkedAt:previous?.checkedAt??null,needsReview,checkedEvidence:previous?JSON.parse(previous.evidenceJson):null};});
 const unavailable=!listRecords(db,'accounts').some(a=>a.id===account.id);
 const scope={account:accountBase,transactions,income,bonds,cash:snapshots,unavailable,...openingSources};
 const hasChanged=checks.some(c=>c.needsReview)||savedCheckRows.some(c=>c.checkKey!=='scope'&&!definitions.some(d=>d.key===c.checkKey))||unavailable||(['completed','completed-exceptions'].includes(saved.status)&&checks.some(c=>!c.decision));
 let status=saved.status;if(hasChanged&&status!=='draft'&&status!=='not-applicable')status='needs-review';
 if(status==='not-applicable') {const previousScope=savedCheckRows.find(c=>c.checkKey==='scope');if(previousScope&&(previousScope.needsReview||previousScope.fingerprint!==hash(scope)))status='needs-review';}
 if(status!==saved.status)db.prepare('UPDATE review_accounts SET status=? WHERE month=? AND account_id=?').run(status,month,account.id);
 const result:ReviewAccount={account,status,notApplicableReason:saved.notApplicableReason,evidence,comparisonDate,quantities,prices,cash,income,bonds,actuals,actualNet:actuals.reduce((s,a)=>s.plus(a.amount),new Decimal(0)).toString(),expectedGross,checks,snapshotHistory:JSON.parse(saved.snapshotHistoryJson),sources,unavailable};
 return {result,definitions,scope};
}
function buildReview(db:Database,month:string,options:ReviewOptions={}):MonthlyReview {
 const p=prepareReview(db,month,options),{from,to}=p,accounts=listRecords(db,'accounts'),transactions=listRecords(db,'transactions'),income=listIncome(db),cash=listRecords(db,'cash'),monthlyBonds=bondMonthlyReview(db,p.month,p.today),existing=savedAccounts(db,p.month);
 const openingPositions=listRecords(db,'openingPositions'),instruments=listRecords(db,'instruments');
 const hasHoldings=(accountId:string)=>instruments.some(i=>{
  const matches=(row:{accountId:string;instrumentId:string})=>row.accountId===accountId&&row.instrumentId===i.id;
  return !new Decimal(replayHolding(transactions.filter(matches),i.quotation,to,openingPositions.find(matches)).quantity).isZero();
 });
 const included=accounts.filter(a=>(!a.trackingStart||a.trackingStart<=to)&&(!a.trackingEnd||a.trackingEnd>=from)||transactions.some(t=>t.accountId===a.id&&t.date>=from&&t.date<=to)||income.some(i=>i.accountId===a.id&&i.date>=from&&i.date<=to)||cash.some(s=>s.accountId===a.id&&s.date<=to)||monthlyBonds.rows.some(b=>b.accountId===a.id)||hasHoldings(a.id)||existing.some(e=>e.accountId===a.id));
 for(const a of included)if(!existing.some(e=>e.accountId===a.id))db.prepare('INSERT INTO review_accounts(month,account_id,account_json,evidence_json) VALUES(?,?,?,?)').run(p.month,a.id,JSON.stringify(a),JSON.stringify(emptyReviewEvidence()));
 const results=savedAccounts(db,p.month).map(s=>accountComparison(db,accounts.find(a=>a.id===s.accountId)??JSON.parse(s.accountJson),s,p).result).slice().sort((a,b)=>a.account.name.localeCompare(b.account.name)||a.account.id.localeCompare(b.account.id));
 let status=p.storedStatus;if(status!=='draft'&&(results.some(a=>a.status==='needs-review'||a.status==='draft')||included.some(a=>!existing.some(e=>e.accountId===a.id))))status='needs-review';if(results.some(a=>a.status==='needs-review'))status='needs-review';
 if(status!==p.storedStatus)db.prepare('UPDATE monthly_reviews SET status=? WHERE month=?').run(status,p.month);
 const versions=(db.prepare('SELECT id,month,account_id AS accountId,completed_at AS completedAt,payload_json AS payload FROM review_versions WHERE month=? ORDER BY completed_at,id').all(p.month) as (Omit<ReviewVersion,'payload'>&{payload:string})[]).map(v=>({...v,payload:JSON.parse(v.payload)}));
 const earlierExceptions=(db.prepare("SELECT c.month,a.account_json AS accountJson,c.check_key AS checkKey,c.reason FROM review_checks c JOIN review_accounts a USING(month,account_id) WHERE c.month<? AND c.decision='exception' UNION ALL SELECT month,account_json,'Not applicable',not_applicable_reason FROM review_accounts WHERE month<? AND not_applicable_reason<>'' ORDER BY month DESC").all(p.month,p.month) as {month:string;accountJson:string;checkKey:string;reason:string}[]).map(e=>({month:e.month,accountName:JSON.parse(e.accountJson).name,check:e.checkKey,reason:e.reason}));
 return {month:p.month,from,to,today:p.today,staleDays:p.staleDays,status,canComplete:p.to<p.today&&results.every(a=>['completed','completed-exceptions','not-applicable'].includes(a.status)),accounts:results,versions,earlierExceptions};
}
export function monthlyReview(db:Database,month:string,options:ReviewOptions={}) {return db.transaction(()=>buildReview(db,month,options)).immediate();}
function requireAccount(review:MonthlyReview,id:string){const account=review.accounts.find(a=>a.account.id===id);if(!account)return fail('Account is not included in this review',404);return account;}
function reopenMonth(db:Database,month:string){db.prepare("UPDATE monthly_reviews SET status=CASE WHEN status='draft' THEN 'draft' ELSE 'needs-review' END WHERE month=?").run(month);}
export function saveReviewEvidence(db:Database,month:string,id:string,input:ReviewEvidence,options:ReviewOptions={}) {
 return db.transaction(()=>{const review=buildReview(db,month,options);requireAccount(review,id);const evidence=normalizeReviewEvidence(db,input,month);db.prepare("UPDATE review_accounts SET evidence_json=?,status=CASE WHEN status='draft' THEN 'draft' ELSE 'needs-review' END WHERE month=? AND account_id=?").run(JSON.stringify(evidence),month,id);reopenMonth(db,month);return buildReview(db,month,options);}).immediate();
}
function storeCheck(db:Database,month:string,id:string,key:string,decision:string,reason:string,fingerprint:string,evidence:unknown,dependencies:Dependency[]) {
 db.prepare('DELETE FROM review_dependencies WHERE month=? AND account_id=? AND check_key=?').run(month,id,key);
 db.prepare('INSERT INTO review_checks(month,account_id,check_key,decision,reason,checked_at,fingerprint,evidence_json,needs_review) VALUES(?,?,?,?,?,?,?,?,0) ON CONFLICT(month,account_id,check_key) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,checked_at=excluded.checked_at,fingerprint=excluded.fingerprint,evidence_json=excluded.evidence_json,needs_review=0').run(month,id,key,decision,reason,new Date().toISOString(),fingerprint,JSON.stringify(evidence));
 for(const d of dependencies)db.prepare('INSERT INTO review_dependencies(month,account_id,check_key,source_kind,source_id,scope_account,scope_instrument,from_date,to_date) VALUES(?,?,?,?,?,?,?,?,?)').run(month,id,key,d.kind,d.id??null,d.account??null,d.instrument??null,d.from??null,d.to??null);
}
export function decideReviewCheck(db:Database,month:string,id:string,key:ReviewCheckKey,input:{decision:'ok'|'exception';reason:string;fingerprint:string},options:ReviewOptions={}) {
 return db.transaction(()=>{const review=buildReview(db,month,options),a=requireAccount(review,id),check=a.checks.find(c=>c.key===key);if(!check)return fail('Check is not applicable',404);if(input.fingerprint!==check.fingerprint)return fail('The comparison changed. Refresh and inspect it again.',409);if(!['ok','exception'].includes(input.decision))return fail('Choose inspected or accepted exception');const reason=text(input.reason);if(input.decision==='exception'&&!reason.trim())return fail('An accepted exception requires a reason');if(input.decision==='ok'&&check.issues.length)return fail('Resolve the issues or accept an exception with a reason');
 const prepared=accountComparison(db,a.account,savedAccounts(db,month).find(s=>s.accountId===id)!,prepareReview(db,month,options));storeCheck(db,month,id,key,input.decision,reason,check.fingerprint,{...prepared.definitions.find(d=>d.key===key)!.basis as object,staleDays:review.staleDays,comparedAt:new Date().toISOString()},prepared.definitions.find(d=>d.key===key)!.dependencies);
 db.prepare("UPDATE review_accounts SET status='draft',not_applicable_reason='' WHERE month=? AND account_id=?").run(month,id);reopenMonth(db,month);return buildReview(db,month,options);}).immediate();
}
function retainedAccount(account:ReviewAccount) {
 return {...account,checks:account.checks.map(({issueDetails,...check})=>check)};
}
function version(db:Database,month:string,id:string|null,payload:ReviewAccount|MonthlyReview){
 const retained='account' in payload ? retainedAccount(payload) : {...payload,accounts:payload.accounts.map(retainedAccount)};
const completedAt=new Date().toISOString();db.prepare('INSERT INTO review_versions(id,month,account_id,completed_at,payload_json) VALUES(?,?,?,?,?)').run(randomUUID(),month,id,completedAt,JSON.stringify(retained));return completedAt;}
export function completeReviewAccount(db:Database,month:string,id:string,options:ReviewOptions={}) {
 return db.transaction(()=>{const review=buildReview(db,month,options),a=requireAccount(review,id);if(a.unavailable)return fail('This account is unavailable. Mark it Not applicable with a reason.');if(a.checks.some(c=>!c.decision||c.needsReview))return fail('Inspect and confirm every applicable check before account completion');if(a.status==='not-applicable')return fail('Reopen this account before completing its checks');for(const old of savedChecks(db,month,id).filter(c=>!a.checks.some(current=>current.key===c.checkKey))){db.prepare('DELETE FROM review_dependencies WHERE month=? AND account_id=? AND check_key=?').run(month,id,old.checkKey);db.prepare('DELETE FROM review_checks WHERE month=? AND account_id=? AND check_key=?').run(month,id,old.checkKey);}const status=a.checks.some(c=>c.decision==='exception')?'completed-exceptions':'completed';a.status=status;version(db,month,id,a);db.prepare('UPDATE review_accounts SET status=?,account_json=? WHERE month=? AND account_id=?').run(status,JSON.stringify(a.account),month,id);reopenMonth(db,month);return buildReview(db,month,options);}).immediate();
}
export function markReviewNotApplicable(db:Database,month:string,id:string,reason:string,options:ReviewOptions={}) {
 return db.transaction(()=>{reason=text(reason);if(!reason.trim())return fail('Not applicable requires a reason');const review=buildReview(db,month,options),a=requireAccount(review,id),p=prepareReview(db,month,options),s=savedAccounts(db,month).find(s=>s.accountId===id)!,prepared=accountComparison(db,a.account,s,p);
 const dependencies:Dependency[]=[{kind:'accounts',id},{kind:'transactions',account:id,to:review.to},{kind:'opening_positions',account:id,to:review.to},{kind:'income',account:id,from:review.from,to:review.to},{kind:'cash_snapshots',account:id,to:review.to},...a.bonds.map(b=>({kind:'bond_receipts',id:b.paymentId,account:id}))];storeCheck(db,month,id,'scope','exception',reason,hash(prepared.scope),prepared.scope,dependencies);
 db.prepare("UPDATE review_accounts SET status='not-applicable',not_applicable_reason=?,account_json=? WHERE month=? AND account_id=?").run(reason,JSON.stringify(a.account),month,id);version(db,month,id,{...a,status:'not-applicable',notApplicableReason:reason});reopenMonth(db,month);return buildReview(db,month,options);}).immediate();
}
export function completeMonthlyReview(db:Database,month:string,options:ReviewOptions={}) {
 return db.transaction(()=>{const review=buildReview(db,month,options);if(review.to>=review.today)return fail('The current month stays open until it has ended');if(!review.canComplete)return fail('Complete every account or mark it Not applicable first');review.status=review.accounts.some(a=>a.status==='completed-exceptions'||a.status==='not-applicable')?'completed-exceptions':'completed';const at=version(db,month,null,{...review,versions:[]});db.prepare('UPDATE monthly_reviews SET status=?,completed_at=? WHERE month=?').run(review.status,at,month);return buildReview(db,month,options);}).immediate();
}
export function reopenReview(db:Database,month:string,id:string|undefined,options:ReviewOptions={}) {
 return db.transaction(()=>{const review=buildReview(db,month,options);if(id)requireAccount(review,id);db.prepare('UPDATE review_checks SET needs_review=1 WHERE month=?'+(id?' AND account_id=?':'')).run(...(id?[month,id]:[month]));db.prepare("UPDATE review_accounts SET status='needs-review' WHERE month=?"+(id?' AND account_id=?':'')).run(...(id?[month,id]:[month]));db.prepare("UPDATE monthly_reviews SET status='needs-review' WHERE month=?").run(month);return buildReview(db,month,options);}).immediate();
}
export function applyReviewSnapshot(db:Database,month:string,id:string,options:ReviewOptions={}) {
 return db.transaction(()=>{const review=buildReview(db,month,options),a=requireAccount(review,id);if(!a.cash||!a.evidence.balanceDate||a.evidence.cash===null||a.unavailable)return fail('Enter dated statement cash for an account with cash tracking enabled');const balance=cents(a.evidence.cash),history=[...a.snapshotHistory,{at:new Date().toISOString(),date:a.evidence.balanceDate,comparison:a.cash}];db.prepare('UPDATE review_accounts SET snapshot_history_json=? WHERE month=? AND account_id=?').run(JSON.stringify(history),month,id);if(a.cash.sameDate)mutateRecord(db,'cash',[id,a.evidence.balanceDate],{balance});else saveBatch(db,{kind:'cash',rows:[{accountId:id,date:a.evidence.balanceDate,balance}]},false);return buildReview(db,month,options);}).immediate();
}
