import { DomainError, exposuresByAssetType } from '@financial-life/domain/contracts';
import { parseDate } from '@financial-life/domain/input';
import { reviewStatusLabels } from '@financial-life/domain/reviews';
import { Decimal } from '@financial-life/domain/finance';
type Check=(value:any)=>void;
const fail=(message:string):never=>{throw new DomainError('Backup evidence: '+message,422,undefined,'invalid_backup');};
const text:Check=v=>{if(typeof v!=='string')fail('expected text');};
const id:Check=v=>{text(v);if(!v.trim())fail('empty identity');};
const bool:Check=v=>{if(typeof v!=='boolean')fail('expected a boolean');};
const integer:Check=v=>{if(!Number.isSafeInteger(v)||v<0)fail('invalid count');};
const day:Check=v=>{text(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||parseDate(v,true)!==v)fail('invalid date');};
const time:Check=v=>{text(v);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)fail('invalid timestamp');};
const amount:Check=v=>{text(v);if(v.length>1000||!/^\d+(?:\.\d+)?$/.test(v))fail('invalid nonnegative decimal');};
const quote:Check=v=>{text(v);if(v.length>1000||!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v)||!new Decimal(v).isFinite())fail('invalid quote');};
const signed:Check=v=>{text(v);if(v.length>1000||!/^-?\d+(?:\.\d+)?$/.test(v))fail('invalid decimal');};
const nullable=(check:Check):Check=>v=>{if(v!==null)check(v);};
const list=(check:Check):Check=>v=>{if(!Array.isArray(v))fail('expected a list');for(const item of v)check(item);};
const choice=(values:readonly string[]):Check=>v=>{if(!values.includes(v))fail('invalid enum value');};
const shape=(required:Record<string,Check>,optional:Record<string,Check>={}):Check=>v=>{
 if(!v||typeof v!=='object'||Array.isArray(v))fail('expected an object');
 if(Object.keys(required).some(k=>!Object.hasOwn(v,k))||Object.keys(v).some(k=>!Object.hasOwn(required,k)&&!Object.hasOwn(optional,k)))fail('missing or unsupported object fields');
 for(const [k,check]of Object.entries(required))check(v[k]);for(const [k,check]of Object.entries(optional))if(Object.hasOwn(v,k))check(v[k]);
};
const status=choice(Object.keys(reviewStatusLabels)),quotation=choice(['per-unit','percentage']);
const accountFields={id,name:id,institution:id,kind:choice(['bank','broker']),trackingStart:nullable(day),trackingEnd:nullable(day),holdsCash:bool};
const account:Check=v=>{shape(accountFields)(v);if(v.trackingStart&&v.trackingEnd&&v.trackingStart>v.trackingEnd)fail('invalid account tracking range');};
const accountBase=shape({...accountFields,trackingStart:v=>{if(v!=='after-month')day(v);},trackingEnd:v=>{if(v!=='before-month')day(v);}});
const instrument:Check=v=>{shape({id,name:id,isin:nullable(text),assetType:choice(Object.keys(exposuresByAssetType)),exposure:text,quotation,defaultBrokerId:nullable(id),market:nullable(text),eodhdTicker:nullable(text),eodhdExchange:nullable(text),eodhdQuotationConfirmed:bool})(v);if(!exposuresByAssetType[v.assetType as keyof typeof exposuresByAssetType].includes(v.exposure))fail('invalid instrument exposure');};
const tradeFields={id,accountId:id,instrumentId:id,date:day,withinDayOrder:v=>{integer(v);if(v<1)fail('invalid transaction order');},action:choice(['buy','sell','redemption']),quantity:v=>{amount(v);if(new Decimal(v).lte(0))fail('invalid transaction quantity');},quote,fee:amount,actualTotal:nullable(amount),note:text,transactionRef:nullable(text)} satisfies Record<string,Check>;
const trade:Check=v=>{
 shape(tradeFields,{cashAdjustment:bool,grossDisposalProceeds:nullable(amount)})(v);
 if(v.action==='buy'&&v.grossDisposalProceeds!=null)fail('disposal proceeds require a sale or redemption');
};
const price=shape({instrumentId:id,date:day,quote});
const snapshot=shape({accountId:id,date:day,balance:signed});
const adjustment=shape({transactionId:id,accountId:id,date:day,amount:signed});
const incomeFields={id,date:day,accountId:id,instrumentId:id,paymentType:choice(['dividend','coupon']),amount,note:text};
const income=shape(incomeFields),namedIncome=shape({...incomeFields,instrumentName:id});
const payment=shape({id,instrumentId:id,date:day,paymentType:choice(['coupon','principal']),amount:nullable(amount),basis:quotation,referenceDate:nullable(day),note:text});
const actual=shape({kind:choice(['income','redemption']),id,instrumentId:id,accountId:id,date:day,amount:signed,components:list(id)});
const link=shape({kind:choice(['income','redemption']),id},{combined:bool});
const forecast=shape({id,paymentId:id,instrumentId:id,accountId:id,date:day,paymentType:choice(['coupon','principal']),basis:quotation,referenceDate:day,effectiveDate:day,quantity:amount,derivedQuantity:amount,quantityOverride:nullable(amount),overridden:bool,gross:nullable(amount),status:choice(['unconfirmed','partial','received','not-expected']),note:text,needsReview:bool,links:list(link)});
const position=shape({label:text,instrumentId:nullable(id),quantity:nullable(amount)});
const statement:Check=v=>{shape({balanceDate:nullable(day),issueDate:nullable(day),reference:text,notes:text,cash:nullable(signed),positions:list(position),positionsComplete:bool,incomeEntered:bool})(v);const ids=v.positions.filter((p:any)=>p.instrumentId!==null).map((p:any)=>p.instrumentId);if(new Set(ids).size!==ids.length)fail('duplicate statement identity');if(v.positions.length>1000)fail('too many statement positions');};
const quantity=shape({instrumentId:nullable(id),label:text,recorded:nullable(amount),statement:nullable(amount),difference:nullable(signed)});
const reviewPrice=shape({instrumentId:id,name:id,date:nullable(day),quote:nullable(quote),ageDays:nullable(integer),outdated:bool});
const cash=shape({date:day,statement:nullable(signed),sameDate:nullable(snapshot),baseline:nullable(snapshot),calculated:shape({value:nullable(signed),calculated:bool}),difference:nullable(signed),snapshotDifference:nullable(signed),monthEndObserved:bool});
const history=list(shape({at:time,date:day,comparison:cash}));
const subtotal=shape({known:amount,unknown:integer});
const totals=shape({coupon:subtotal,principal:subtotal});
const openingPositions=list(shape({accountId:id,instrumentId:id,date:day,quantity:tradeFields.quantity,remainingCost:amount,sourceReference:id}));
const source=shape({transactions:list(trade),prices:list(price),cash:list(snapshot),instruments:list(instrument),payments:list(payment)},{openingPositions});
const scope=shape({account:accountBase,transactions:list(trade),income:list(namedIncome),bonds:list(forecast),cash:list(snapshot),unavailable:bool},{openingPositions});
const bases:Record<string,Check>={
 statement:shape({balanceDate:nullable(day),issueDate:nullable(day),reference:text,notes:text}),
 cash:shape({cash,adjustments:list(adjustment)}),
 quantities:shape({date:day,quantities:list(quantity),positions:list(position),complete:bool,transactions:list(trade)},{openingPositions}),
 prices:shape({date:day,prices:list(reviewPrice)}),
 income:shape({income:list(namedIncome),entered:bool}),
 bonds:shape({bonds:list(forecast),actuals:list(actual),payments:list(payment),bondQuality:list(shape({instrumentId:id,reason:id}))}),
};
function checkedEvidence(key:string):Check {if(key==='scope')return scope;const basis=bases[key];if(!basis)return ()=>fail('unknown review check');return shape({account:accountBase,basis,issues:list(text),staleDays:integer,comparedAt:time});}
const check:Check=v=>{shape({key:choice(Object.keys(bases)),issues:list(text),fingerprint:id,decision:nullable(choice(['ok','exception'])),reason:text,checkedAt:nullable(time),needsReview:bool,checkedEvidence:nullable(x=>checkedEvidence(v.key)(x))})(v);if(v.decision==='exception'&&!v.reason.trim())fail('missing exception reason');if(v.decision==='ok'&&v.checkedEvidence?.issues?.length)fail('inspected decision retains unresolved checked issues');};
const reviewAccount=shape({account,status,notApplicableReason:text,evidence:statement,comparisonDate:day,quantities:list(quantity),prices:list(reviewPrice),cash:nullable(cash),income:list(namedIncome),bonds:list(forecast),actuals:list(actual),actualNet:signed,expectedGross:totals,checks:list(check),snapshotHistory:history,sources:source,unavailable:bool});
const month:Check=v=>{text(v);if(!/^\d{4}-\d{2}$/.test(v))fail('invalid review month');day(v+'-01');};
const monthly:Check=v=>shape({month,from:day,to:day,today:day,staleDays:integer,status,canComplete:bool,accounts:list(reviewAccount),versions:list(version),earlierExceptions:list(shape({month,accountName:id,check:id,reason:text}))})(v);
const version:Check=v=>shape({id,month,accountId:nullable(id),completedAt:time,payload:v.accountId===null?monthly:reviewAccount})(v);
export function validateSavedEvidence(table:string,column:string,value:unknown,row:Record<string,any>){
 if(table==='review_accounts')({account_json:account,evidence_json:statement,snapshot_history_json:history} as Record<string,Check>)[column]?.(value);
 if(table==='review_checks'&&column==='evidence_json')checkedEvidence(row.check_key)(value);
 if(table==='review_versions'&&column==='payload_json')(row.account_id===null?monthly:reviewAccount)(value);
 if(table==='manual_save_receipts'&&column==='result_json')trade(value);
}
