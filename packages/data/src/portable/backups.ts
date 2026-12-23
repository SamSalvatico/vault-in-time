import { validateStoredBrokerFormat } from "@financial-life/domain/broker-import";
import { bondCalendar } from './bonds.ts';
import { validateSavedEvidence } from './backup-evidence.ts';
import type { Database } from "../database.ts";
import { randomUUID, sha256 } from "./crypto.ts";
import { assetTypes, DomainError } from '@financial-life/domain/contracts';
import type { BackupConfiguration, BackupRow, BackupSummary, BackupStatus, PortableBackup, RestoreOperation, RestorePreview, RestoreWarning } from '../backups.ts';
import { parseDate } from '@financial-life/domain/input';
import { checkHistories, listRecords, normalizeEntryRow, normalizeMetadata, normalizeOpeningPosition } from './records.ts';
import { listIncome, normalizeIncome } from './income.ts';
import { cashChange, listCashAdjustments } from './cash.ts';
import { Decimal } from '@financial-life/domain/finance';
import { normalizeSaleTaxRate } from '@financial-life/domain/sale-tax';
import { validateTargets } from '@financial-life/domain/planning';
import { reviewStatusLabels } from '@financial-life/domain/reviews';
import { monthlyReview } from './reviews.ts';
const identityTables = ['accounts','instruments'] as const;
const legacyTables = ['transactions','prices','cash_snapshots','import_receipts','eodhd_results','eodhd_receipts','cash_adjustments','manual_save_receipts','income','allocation_configuration','bond_payments','bond_receipts','bond_actual_links','monthly_reviews','review_accounts','review_checks','review_versions','review_dependencies'] as const;
const saleTaxTables = ['sale_tax_default_rates', 'sale_tax_instrument_overrides'] as const;
const openingTables = ['opening_positions'] as const;
const importFormatTables = ['broker_import_formats'] as const;
const disposalTaxTables = ['instrument_tax_settings', 'tax_residence'] as const;
const pensionTables=['pension_funds','pension_snapshots'] as const;
export const portableTables = [...pensionTables, ...identityTables, ...openingTables, ...legacyTables, ...saleTaxTables, ...disposalTaxTables, ...importFormatTables] as const;
const fail=(message:string):never=>{throw new DomainError('Backup: '+message,422,undefined,'invalid_backup');};
function object(value:unknown):Record<string,any>{if(!value||typeof value!=='object'||Array.isArray(value))return fail('expected an object');return value as Record<string,any>;}
function canonical(value:unknown):string {if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical((value as any)[k])).join(',')+'}';}
export function checksum(value:unknown){const {checksum:ignored,...body}=object(value);return sha256(canonical(body));}
export function datasetGeneration(db:Database){return (db.prepare('SELECT generation FROM dataset_generation').get() as {generation:string}).generation;}

export function createBackupService(openMemory: () => Database, applicationVersion: string) {
function keys(value:Record<string,unknown>,required:readonly string[],optional:readonly string[]=[]){if(required.some(k=>!Object.hasOwn(value,k))||Object.keys(value).some(k=>!required.includes(k)&&!optional.includes(k)))fail('missing or unsupported fields: '+required.join(', '));}
function string(value:unknown,nonempty=false){if(typeof value!=='string'||(nonempty&&!value.trim()))fail('expected '+(nonempty?'nonempty ':'')+'text');}
function day(value:unknown){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||parseDate(value,true)!==value)fail('invalid calendar date');}
function timestamp(value:unknown){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)fail('invalid timestamp');}
function decimal(value:unknown,signed=false,positive=false){if(typeof value!=='string'||value.length>1000||!(signed?/^-?\d+(?:\.\d+)?$/:/^\d+(?:\.\d+)?$/).test(value)||(positive&&new Decimal(value).lte(0)))fail('invalid decimal');}
function quote(value:unknown){if(typeof value!=='string'||value.length>1000||!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)||!new Decimal(value).isFinite())fail('invalid quote');}
function count(value:unknown){if(!Number.isSafeInteger(value)||Number(value)<0)fail('invalid nonnegative count');}
function enumeration(value:unknown,values:readonly string[]){if(!values.includes(value as string))fail('unsupported value '+String(value));}
function array(value:unknown):any[]{if(!Array.isArray(value))return fail('expected a list');return value;}
function configuration(value:unknown):BackupConfiguration {const c=object(value);keys(c,['staleDays','priceDateGapDays']);count(c.staleDays);count(c.priceDateGapDays);return c as BackupConfiguration;}
const hash=(v:unknown)=>sha256(canonical(v));
function rows(db:Database){return Object.fromEntries(portableTables.map(t=>{const columns=db.pragma(`table_info(${t})`) as {name:string}[];return [t,db.prepare(`SELECT * FROM ${t} ORDER BY ${columns.map(c=>c.name).join(',')}`).all() as BackupRow[]];}));}
function summary(b:PortableBackup):BackupSummary{return {createdAt:b.createdAt,applicationVersion:b.applicationVersion,counts:Object.fromEntries(portableTables.map(t=>[t,b.data[t].length]))};}
function insertRows(db:Database,data:PortableBackup['data']){for(const t of portableTables){const cols=(db.pragma(`table_info(${t})`) as {name:string}[]).map(c=>c.name);const insert=db.prepare(`INSERT INTO ${t}(${cols.join(',')}) VALUES(${cols.map(()=>'?').join(',')})`);for(const row of data[t])insert.run(...cols.map(c=>row[c]));}}
const dateKeys=new Set(['date','firstTrackedDate','tracking_start','tracking_end','reference_date','quantity_date','from_date','to_date','trackingStart','trackingEnd','referenceDate','effectiveDate','effective_date','comparisonDate','balanceDate','issueDate','sourceDate','priceDate','from','to','today']);
const amountKeys=new Set(['amount','balance','quantity','quote','fee','remaining_cost','actual_total','actualTotal','grossDisposalProceeds','gross_disposal_proceeds','quantity_override','quantityOverride','derivedQuantity','gross','recorded','statement','difference','snapshotDifference','actualNet','known','remainingCost','averageCost','value','purchaseCost','total','investmentValue','cashValue','knownSubtotal','unrealizedProfitLoss']);
const boolKeys=new Set(['holdsCash','cashAdjustment','eodhdQuotationConfirmed','positionsComplete','incomeEntered','needsReview','outdated','overridden','unavailable','calculated','canComplete','combined']);
// Historical evidence keeps deleted identities. Validate its typed values without requiring live records.
function nested(value:unknown,key='',depth=0,checkedBasis=false):void {
 if(depth>60)fail('nested evidence is too deep');
 if(value===null)return;
 if(dateKeys.has(key)){if(checkedBasis&&((key==='trackingStart'&&value==='after-month')||(key==='trackingEnd'&&value==='before-month')))return;day(value);return;}
 if(key==='quote'){quote(value);return;}
 if(amountKeys.has(key)||(key==='cash'&&typeof value!=='object')){decimal(value,true);return;}
 if(['at','checkedAt','completedAt'].includes(key)){timestamp(value);return;}
 if(boolKeys.has(key)&&typeof value!=='object'){if(typeof value!=='boolean')fail('invalid boolean '+key);return;}
 if(['ageDays','staleDays','withinDayOrder','unknown'].includes(key)){count(value);if(key==='withinDayOrder'&&value===0)fail('invalid transaction order');return;}
 if(Array.isArray(value)){for(const v of value)nested(v,'',depth+1,checkedBasis);return;}
 if(typeof value==='object'){
  const v=object(value);
  if('action' in v){keys(v,['id','accountId','instrumentId','date','withinDayOrder','action','quantity','quote','fee','actualTotal','note','transactionRef'],['cashAdjustment','grossDisposalProceeds']);enumeration(v.action,['buy','sell','redemption']);decimal(v.quantity,false,true);for(const k of ['quote','fee'])decimal(v[k]);if(v.actualTotal!==null)decimal(v.actualTotal);if(v.grossDisposalProceeds!=null){if(v.action==='buy')fail('disposal proceeds require a sale or redemption');decimal(v.grossDisposalProceeds);}}
  if('institution' in v){keys(v,['id','name','institution','kind','trackingStart','trackingEnd','holdsCash']);enumeration(v.kind,['bank','broker']);string(v.name,true);string(v.institution,true);}
  if('positionsComplete' in v){keys(v,['balanceDate','issueDate','reference','notes','cash','positions','positionsComplete','incomeEntered']);array(v.positions);string(v.reference);string(v.notes);const ids=new Set<string>();for(const p of v.positions){keys(object(p),['label','instrumentId','quantity']);string(p.label);if(p.instrumentId!==null){string(p.instrumentId,true);if(ids.has(p.instrumentId))fail('duplicate statement instrument');ids.add(p.instrumentId);}if(p.quantity!==null)decimal(p.quantity);}}
  if('assetType' in v){enumeration(v.assetType,assetTypes);enumeration(v.quotation,['per-unit','percentage']);}
  if('account' in v&&'checks' in v){keys(v,['account','status','notApplicableReason','evidence','comparisonDate','quantities','prices','cash','income','bonds','actuals','actualNet','expectedGross','checks','snapshotHistory','sources','unavailable']);enumeration(v.status,Object.keys(reviewStatusLabels));for(const k of ['quantities','prices','income','bonds','actuals','checks','snapshotHistory'])array(v[k]);object(v.evidence);object(v.account);keys(object(v.sources),['transactions','prices','cash','instruments','payments'],['openingPositions']);for(const a of Object.values(v.sources))array(a);}
  if('accounts' in v&&'versions' in v){keys(v,['month','from','to','today','staleDays','status','canComplete','accounts','versions','earlierExceptions']);array(v.accounts);array(v.versions);array(v.earlierExceptions);enumeration(v.status,Object.keys(reviewStatusLabels));}
  if('key' in v&&'checkedEvidence' in v){keys(v,['key','issues','fingerprint','decision','reason','checkedAt','needsReview','checkedEvidence']);enumeration(v.key,['statement','cash','quantities','prices','income','bonds']);array(v.issues);if(v.decision!==null)enumeration(v.decision,['ok','exception']);if(v.decision==='exception'&&!v.reason?.trim())fail('exception reason is required');}
  for(const [k,x]of Object.entries(v)){if((k==='id'||k.endsWith('Id'))&&x!==null)string(x,true);nested(x,k,depth+1,checkedBasis||k==='checkedEvidence');}return;
 }
 if(typeof value!=='string'&&typeof value!=='number'&&typeof value!=='boolean')fail('unsupported evidence value');
}
function json(value:unknown){try{return JSON.parse(String(value));}catch{return fail('invalid saved JSON');}}
function validateRows(db:Database,b:PortableBackup){
 for(const t of portableTables){const cols=db.pragma(`table_info(${t})`) as {name:string;type:string;notnull:number;pk:number}[];for(const raw of array(b.data[t])){const r=object(raw);keys(r,cols.map(c=>c.name));for(const c of cols){const v=r[c.name];if(v===null){if(c.notnull||c.pk)fail(t+'.'+c.name+' is required');continue;}if(c.type==='INTEGER'){if(!Number.isSafeInteger(v))fail(t+'.'+c.name+' must be an integer');}else string(v);if(dateKeys.has(c.name))day(v);if(c.name==='quote')quote(v);else if(amountKeys.has(c.name))decimal(v,c.name==='balance'||t==='cash_adjustments');if(c.name==='month'){if(typeof v!=='string'||!/^\d{4}-\d{2}$/.test(v))fail('invalid review month');day(v+'-01');}if(['checked_at','completed_at'].includes(c.name))timestamp(v);if(c.name==='id'||c.name.endsWith('_id')||['fingerprint','check_key','source_kind'].includes(c.name))string(v,true);}
  for(const [key,value] of Object.entries(r))if(key.endsWith('_json')||['result','account_ids','targets'].includes(key)){const parsed=json(value);validateSavedEvidence(t,key,parsed,r);nested(parsed,'',0,t==='review_checks'&&key==='evidence_json');if(key==='account_ids'){const ids=array(parsed);if(!ids.length||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)fail('invalid saved account scope');}if(key==='targets')validateTargets(parsed);if(key==='evidence_json'&&t==='review_accounts'){keys(object(parsed),['balanceDate','issueDate','reference','notes','cash','positions','positionsComplete','incomeEntered']);if(parsed.balanceDate!==null&&parsed.balanceDate.slice(0,7)!==r.month)fail('statement date outside review month');}if(key==='account_json'){keys(object(parsed),['id','name','institution','kind','trackingStart','trackingEnd','holdsCash']);if(parsed.id!==r.account_id)fail('review account identity mismatch');}if(key==='snapshot_history_json')array(parsed);if(key==='payload_json'){const p=object(parsed);if(r.account_id===null){if(p.month!==r.month||!Array.isArray(p.accounts))fail('invalid monthly completion evidence');}else if(p.account?.id!==r.account_id)fail('invalid account completion evidence');}if(t==='manual_save_receipts'){if(!parsed.action)fail('invalid saved transaction receipt');}if(t==='import_receipts'){keys(object(parsed),['importId','created','skipped'],['updated','counts']);if(parsed.counts!==undefined){const counts=object(parsed.counts);keys(counts,['instruments','openingPositions','transactions','prices','priceReplacements']);for(const value of Object.values(counts))count(value);}if(parsed.importId!==r.id)fail('import receipt identity mismatch');count(parsed.created);count(parsed.skipped);if(parsed.updated!==undefined)count(parsed.updated);}if(t==='eodhd_receipts'){keys(object(parsed),['saved']);count(parsed.saved);}}
  if(t==='pension_snapshots') for(const field of ['contributions','value','withdrawals'])decimal(r[field]);
  if(t==='pension_funds'){string(r.name,true);if(r.closed_on!==null)day(r.closed_on);}
  if(t==='broker_import_formats') {
   const format=json(r.format);
   if(canonical(format)!==canonical(validateStoredBrokerFormat(format)))fail('invalid saved import format');
  }
  if(t==='monthly_reviews'||t==='review_accounts')enumeration(r.status,Object.keys(reviewStatusLabels));if(t==='monthly_reviews')count(r.stale_days);if(t==='review_checks'){enumeration(r.check_key,['statement','cash','quantities','prices','income','bonds','scope']);enumeration(r.decision,['ok','exception']);if(r.decision==='exception'&&!r.reason.trim())fail('exception reason is required');if(r.check_key==='scope'&&r.decision!=='exception')fail('Not applicable requires an exception decision');if(r.decision==='ok'&&json(r.evidence_json).issues?.length)fail('An inspected check cannot retain unresolved issues');}if(t==='review_dependencies'){enumeration(r.check_key,['statement','cash','quantities','prices','income','bonds','scope']);enumeration(r.source_kind,['accounts','instruments','transactions','opening_positions','prices','cash_snapshots','cash_adjustments','income','bond_payments','bond_receipts','bond_actual_links']);if(r.from_date&&r.to_date&&r.from_date>r.to_date)fail('invalid dependency date range');}
 }}
 for(const table of saleTaxTables)
  for(const row of b.data[table])normalizeSaleTaxRate(row.rate,'rate');
 for(const row of b.data.instrument_tax_settings)
  for(const field of ['manual_rate','qualifying_public_debt_share'])
   if(row[field]!==null)normalizeSaleTaxRate(row[field],field);
 insertRows(db,b.data);
 if(db.prepare(`SELECT 1 FROM pension_funds f WHERE closed_on IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM pension_snapshots s WHERE s.fund_id=f.id AND s.date=f.closed_on AND
   trim(s.value,'0.')='' AND s.date=(SELECT max(date) FROM pension_snapshots WHERE fund_id=f.id)
 )`).get())fail('closed pension fund needs a final zero balance');
 if((db.pragma('foreign_key_check') as unknown[]).length)fail('invalid relationship');
 for(const k of ['accounts','instruments'] as const)for(const row of listRecords(db,k))normalizeMetadata(db,k,row);
 for(const k of ['transactions','cash'] as const)for(const row of listRecords(db,k))normalizeEntryRow(db,k,row);
 for(const opening of listRecords(db,'openingPositions'))normalizeOpeningPosition(db,opening);
 const trades=listRecords(db,'transactions');checkHistories(db,trades);
 for(const row of listIncome(db))normalizeIncome(db,row);
 for(const a of listCashAdjustments(db)){const t=trades.find(t=>t.id===a.transactionId),account=listRecords(db,'accounts').find(x=>x.id===a.accountId),i=t&&listRecords(db,'instruments').find(x=>x.id===t.instrumentId);if(!t||!i||account?.kind!=='broker'||a.accountId!==t.accountId||a.date!==t.date||!new Decimal(a.amount).eq(cashChange(t,i.quotation)))fail('invalid active cash-adjustment link');}
 for(const p of b.data.bond_payments)if(!b.data.instruments.some(i=>i.id===p.instrument_id&&i.asset_type==='bond'))fail('schedule must reference a bond');
 for(const l of b.data.bond_actual_links){const p=b.data.bond_payments.find(p=>p.id===l.payment_id)!;const source=l.source_kind==='income'?b.data.income.find(i=>i.id===l.source_id&&i.payment_type==='coupon'):b.data.transactions.find(t=>t.id===l.source_id&&t.action==='redemption');if(!source||source.account_id!==l.account_id||source.instrument_id!==p.instrument_id||(l.source_kind==='income'?p.payment_type!=='coupon':p.payment_type!=='principal'&&l.combined!==1))fail('invalid active bond link');}
 for(const r of b.data.bond_receipts){if(r.status==='not-expected'&&!String(r.note).trim())fail('Not expected needs a reason');/* Source deletion may leave a received receipt marked for review without links. */if(['received','partial'].includes(String(r.status))&&!r.needs_review&&!b.data.bond_actual_links.some(l=>l.payment_id===r.payment_id&&l.account_id===r.account_id))fail('confirmed receipt needs actual evidence or Needs review');}
}
function validateBackup(raw:unknown):PortableBackup {
 const b = object(raw);
 keys(b, ['application','formatVersion','applicationVersion','createdAt','configuration','data','checksum']);
 if (b.application !== 'Financial Life' || b.formatVersion !== 1)
  fail('unsupported backup format. Upgrade to an application that supports this format. Only format 1 is supported.');
 string(b.applicationVersion, true);
 timestamp(b.createdAt);
 configuration(b.configuration);
 const data = object(b.data);
 const missingPensions=pensionTables.every(table=>!Object.hasOwn(data,table));
 const missingImportFormats = !Object.hasOwn(data, "broker_import_formats");
 const missingOpenings = !Object.hasOwn(data, "opening_positions");
 const missingSaleTax = saleTaxTables.every(table => !Object.hasOwn(data, table));
 const missingDisposalTax = disposalTaxTables.every(table => !Object.hasOwn(data, table));
 keys(data, [...(missingPensions?[]:pensionTables), ...identityTables, ...legacyTables, ...(missingSaleTax ? [] : saleTaxTables), ...(missingDisposalTax ? [] : disposalTaxTables), ...(missingOpenings ? [] : openingTables), ...(missingImportFormats ? [] : importFormatTables)]);
 if (typeof b.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(b.checksum) || checksum(b) !== b.checksum)
  fail('integrity checksum does not match. Select the original unedited file.');
 const transactions = array(data.transactions);
 const missingProceeds = transactions.some(row => !Object.hasOwn(object(row), 'gross_disposal_proceeds'));
 const backup = { ...b, data: {
  ...data,
  ...(missingPensions ? {pension_funds:[],pension_snapshots:[]} : {}),
  ...(missingOpenings ? { opening_positions: [] } : {}),
  ...(missingImportFormats ? { broker_import_formats: [] } : {}),
  ...(missingSaleTax ? { sale_tax_default_rates: [], sale_tax_instrument_overrides: [] } : {}),
  ...(missingDisposalTax ? { instrument_tax_settings: [], tax_residence: [] } : {}),
  ...(missingProceeds ? { transactions: transactions.map(row => ({ gross_disposal_proceeds: null, ...object(row) })) } : {}),
 } } as PortableBackup;
 if (missingPensions || missingImportFormats || missingOpenings || missingSaleTax || missingDisposalTax || missingProceeds) backup.checksum = checksum(backup);
 const temp = openMemory();
 try {
  validateRows(temp, backup);
 } catch (e) {
  if (e instanceof DomainError) throw e;
  fail('data structure or relationships are invalid: ' + (e as Error).message);
 } finally {
  temp.close();
 }
 return backup;
}
function capture(db:Database,c:BackupConfiguration):PortableBackup {const body={application:'Financial Life' as const,formatVersion:1 as const,applicationVersion,createdAt:new Date().toISOString(),configuration:configuration(c),data:rows(db)};return validateBackup({...body,checksum:checksum(body)});}
function createBackup(db:Database,c:BackupConfiguration){return db.transaction(()=>capture(db,c)).immediate();}
function recovery(db:Database):PortableBackup|null {const row=db.prepare('SELECT backup_json FROM backup_recovery WHERE singleton=1').get() as {backup_json:string}|undefined;return row?validateBackup(json(row.backup_json)):null;}
function incoming(db:Database,b:unknown){return b==='recovery'?recovery(db)??fail('no recovery copy is available'):validateBackup(b);}
function previewToken(db:Database,b:PortableBackup,c:BackupConfiguration){return hash([b.checksum,rows(db),datasetGeneration(db),c]);}
function previewRestore(db:Database,raw:unknown,c:BackupConfiguration):RestorePreview {
 return db.transaction(() => {
  const destination = configuration(c);
  const backup = incoming(db, raw);
  const current = capture(db, destination);
  const warningDetails: RestoreWarning[] = [];
  const inspection = openMemory();
  try {
   insertRows(inspection, backup.data);
   for (const { instrumentId, reason } of bondCalendar(inspection).quality) {
    const instrument = String(backup.data.instruments.find(row => row.id === instrumentId)?.name ?? instrumentId);
    warningDetails.push({ message: `${instrument}: ${reason}.`, messageKey: 'backupBondWarning', messageValues: { instrument, reason } });
   }
  } finally { inspection.close(); }
  if (backup.data.bond_payments.some(payment => payment.amount === null))
   warningDetails.push({ message: 'Some scheduled bond amounts are unknown.', messageKey: 'backupUnknownBondAmounts' });
  if (backup.data.review_accounts.some(account => {
   const evidence = json(account.evidence_json);
   return !evidence.balanceDate || !evidence.positionsComplete || evidence.positions.some((position: any) =>
    position.instrumentId === null || !backup.data.instruments.some(instrument => instrument.id === position.instrumentId));
  })) warningDetails.push({ message: 'Some statement evidence is incomplete or references removed instruments.', messageKey: 'backupIncompleteStatement' });
  if (backup.data.allocation_configuration.some(row => json(row.account_ids).some((id: string) => !backup.data.accounts.some(account => account.id === id))))
   warningDetails.push({ message: 'The saved allocation scope includes an unavailable account. Review the scope before planning.', messageKey: 'backupUnavailableAllocationAccount' });
  if ([...backup.data.transactions, ...backup.data.opening_positions].some(transaction => !backup.data.prices.some(price => price.instrument_id === transaction.instrument_id && String(price.date) <= String(transaction.date))))
   warningDetails.push({ message: 'Some financial dates have no price observation. Reports may be incomplete.', messageKey: 'backupMissingPrices' });
  const configurationDetails = (Object.keys(destination) as (keyof BackupConfiguration)[])
   .filter(key => destination[key] !== backup.configuration[key])
   .map(key => ({ key, backup: backup.configuration[key], destination: destination[key] }));
  return {
   token: previewToken(db, backup, destination),
   incoming: summary(backup),
   current: summary(current),
   empty: portableTables.every(table => backup.data[table].length === 0),
   compatibility: 'Format 1 is supported',
   conversion: 'No conversion required',
   warnings: warningDetails.map(warning => warning.message),
   warningDetails,
   configurationDifferences: configurationDetails.map(({ key, backup, destination }) =>
    `${key}: backup ${backup}; destination ${destination}. Destination configuration stays unchanged.`),
   configurationDetails,
  };
 }).immediate();
}
function backupStatus(db:Database,id?:string):BackupStatus {const row=id?db.prepare('SELECT result_json FROM restore_operations WHERE id=?').get(id) as {result_json:string}|undefined:undefined;const copy=recovery(db);return {generation:datasetGeneration(db),recovery:copy?summary(copy):null,operation:row?json(row.result_json):null};}
function restoreBackup(db:Database,raw:unknown,c:BackupConfiguration,token:string,id:string):RestoreOperation {
 string(id,true);if(id.length>200)fail('operation identity is too long');configuration(c);
 // The retry fingerprint uses the chosen recovery checksum at preview time, before rotation.
 const receipt=db.prepare('SELECT fingerprint,result_json FROM restore_operations WHERE id=?').get(id) as {fingerprint:string;result_json:string}|undefined;
 const identity=hash([raw==='recovery'?'recovery':object(raw).checksum,c,token]);
 if(receipt){if(receipt.fingerprint!==identity)throw new DomainError('Restore operation ID belongs to another replacement',409);const result=json(receipt.result_json) as RestoreOperation;if(result.status==='succeeded')return result;}
 const pending:RestoreOperation={id,status:'not-applied',at:new Date().toISOString(),message:'No replacement committed for this operation. The previous dataset remains. Preview again before a new operation.',generation:datasetGeneration(db)};
 if(!receipt)db.prepare('INSERT INTO restore_operations VALUES(?,?,?)').run(id,identity,JSON.stringify(pending));
 return db.transaction(()=>{const b=incoming(db,raw);if(previewToken(db,b,c)!==token)throw new DomainError('The backup or destination changed. Create a new restore preview.',409,undefined,'restore_preview_required');const previous=capture(db,c); // Validation failure stops before any replacement.
  for(const t of [...portableTables].reverse())db.prepare(`DELETE FROM ${t}`).run();
  insertRows(db,b.data);
 if(db.prepare(`SELECT 1 FROM pension_funds f WHERE closed_on IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM pension_snapshots s WHERE s.fund_id=f.id AND s.date=f.closed_on AND
   trim(s.value,'0.')='' AND s.date=(SELECT max(date) FROM pension_snapshots WHERE fund_id=f.id)
 )`).get())fail('closed pension fund needs a final zero balance'); // Sources precede checks and dependencies, so insert triggers cannot dirty saved decisions.
  const today=new Date().toISOString().slice(0,10);
  for(const row of b.data.monthly_reviews){
   const month=String(row.month),firstDay=month+'-01';
   // A browser can reach a new review month before the server's UTC day does. Keep that month open.
   monthlyReview(db,month,{staleDays:c.staleDays,today:today<firstDay?firstDay:today});
  }
  db.prepare('INSERT INTO backup_recovery VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET backup_json=excluded.backup_json').run(JSON.stringify(previous));
  const generation=randomUUID();db.prepare('UPDATE dataset_generation SET generation=? WHERE singleton=1').run(generation);
  const result:RestoreOperation={id,status:'succeeded',at:new Date().toISOString(),message:'Dataset replaced. The previous dataset is available as the recovery copy.',generation};db.prepare('UPDATE restore_operations SET result_json=? WHERE id=?').run(JSON.stringify(result),id);return result;
 }).immediate();
}
return { validateBackup, createBackup, previewRestore, backupStatus, restoreBackup };
}
