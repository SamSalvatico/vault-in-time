import type { Account, CashSnapshot, Transaction, Price, Instrument, OpeningPosition } from './contracts.ts';
import type { Income } from './income.ts';
import type { BondActual, BondForecast, BondPayment } from './bonds.ts';
export const reviewStatusLabels = { draft:'In progress', completed:'Completed', 'completed-exceptions':'Completed with exceptions', 'needs-review':'Needs review', 'not-applicable':'Not applicable' } as const;
export type ReviewStatus = keyof typeof reviewStatusLabels;
export type StatementPosition = { label:string; instrumentId:string|null; quantity:string|null };
export type ReviewEvidence = { balanceDate:string|null; issueDate:string|null; reference:string; notes:string; cash:string|null; positions:StatementPosition[]; positionsComplete:boolean; incomeEntered:boolean };
export type ReviewCheckKey = 'statement'|'cash'|'quantities'|'prices'|'income'|'bonds';
export const reviewCheckLabels:Record<ReviewCheckKey,string> = {statement:'Statement evidence',cash:'Cash balances',quantities:'Investment quantities',prices:'Price observations',income:'Recorded income',bonds:'Bond payment confirmations'};
export type LiveReviewIssue = { message: string; messageKey?: string; messageValues?: Record<string, string | number> };
export type ReviewCheck = {key:ReviewCheckKey; issues:string[]; issueDetails?:LiveReviewIssue[]; fingerprint:string; decision:'ok'|'exception'|null; reason:string; checkedAt:string|null; needsReview:boolean; checkedEvidence:unknown};
export type QuantityComparison = {instrumentId:string|null; label:string; recorded:string|null; statement:string|null; difference:string|null};
export type ReviewPrice = {instrumentId:string; name:string; date:string|null; quote:string|null; ageDays:number|null; outdated:boolean};
export type CashComparison = { date:string; statement:string|null; sameDate:CashSnapshot|null; baseline:CashSnapshot|null; calculated:{value:string|null;calculated:boolean}; difference:string|null; snapshotDifference:string|null; monthEndObserved:boolean };
export type ReviewAccount = { account:Account; status:ReviewStatus; notApplicableReason:string; evidence:ReviewEvidence; comparisonDate:string; quantities:QuantityComparison[]; prices:ReviewPrice[]; cash:CashComparison|null; income:(Income&{instrumentName:string})[]; bonds:BondForecast[]; actuals:BondActual[]; actualNet:string; expectedGross:{coupon:{known:string;unknown:number};principal:{known:string;unknown:number}}; checks:ReviewCheck[]; snapshotHistory:{at:string;date:string;comparison:CashComparison}[]; sources:{transactions:Transaction[];openingPositions?:OpeningPosition[];prices:Price[];cash:CashSnapshot[];instruments:Instrument[];payments:BondPayment[]}; unavailable:boolean };
export type ReviewVersion = {id:string;month:string;accountId:string|null;completedAt:string;payload:ReviewAccount|MonthlyReview};
export type MonthlyReview = {month:string;from:string;to:string;today:string;staleDays:number;status:ReviewStatus;canComplete:boolean;accounts:ReviewAccount[];versions:ReviewVersion[];earlierExceptions:{month:string;accountName:string;check:string;reason:string}[]};
export function previousReviewMonth(today:string){const d=new Date(today+'T12:00:00Z');d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7);}
export function emptyReviewEvidence():ReviewEvidence{return {balanceDate:null,issueDate:null,reference:'',notes:'',cash:null,positions:[],positionsComplete:false,incomeEntered:false};}
