import { useFinancialReadOnly } from "./financial-access.tsx";
import {useFreshPin} from './FreshPin.tsx';
import { AppUnlockSettings } from './AppUnlock.tsx';
import { TaxResidence } from './TaxResidence.tsx';
import { useEffect, useState } from 'react';
import { request, write } from './api.ts';
import { staleAfterDays } from '@financial-life/domain/freshness';
import type { BackupStatus, PortableBackup, RestoreOperation, RestorePreview } from '@financial-life/data/backups';
const operationKey='financial-life-restore-operation';
const attemptKey='financial-life-restore-attempt';
type Attempt={id:string;token:string;checksum:string;recovery:boolean};
export function retainedRestoreOperation():string|null {try{return localStorage.getItem(operationKey);}catch{return null;}}
function retainedAttempt():Attempt|null{try{return JSON.parse(localStorage.getItem(attemptKey)??'null');}catch{return null;}}
const configuration={staleDays:staleAfterDays(import.meta.env.VITE_STALE_AFTER_DAYS)};
const labels:Record<string,string>={accounts:'Accounts',instruments:'Instruments',transactions:'Transactions',prices:'Price observations',cash_snapshots:'Cash snapshots',import_receipts:'Import results',eodhd_results:'Retained fetched quotes',eodhd_receipts:'Price-save results',cash_adjustments:'Cash adjustments',manual_save_receipts:'Manual-save results',income:'Income receipts',allocation_configuration:'Allocation configuration',bond_payments:'Bond schedules',bond_receipts:'Bond receipt decisions',bond_actual_links:'Bond actual links',monthly_reviews:'Monthly reviews',review_accounts:'Review accounts',review_checks:'Review checks',review_versions:'Completion versions',review_dependencies:'Review dependencies',sale_tax_default_rates:'Legacy asset-type rates',sale_tax_instrument_overrides:'Legacy instrument overrides',instrument_tax_settings:'Dated instrument tax settings',tax_residence:'Tax residence'};
export function Settings({
  onPendingChange, onSaved, onOpenGuide, onOpenTaxRules,
  samplePortfolioEnabled, samplePortfolioLoadError, onSamplePortfolioChange, onRetrySamplePortfolio,
}: {
  onPendingChange: (pending: boolean) => void;
  onSaved: () => void;
  onOpenGuide: () => void;
  onOpenTaxRules: () => void;
  samplePortfolioEnabled: boolean | undefined;
  samplePortfolioLoadError: string;
  onSamplePortfolioChange: (enabled: boolean) => Promise<void>;
  onRetrySamplePortfolio: () => void;
}) {
 const readOnly=useFinancialReadOnly();
 const pinConfirmation=useFreshPin();
 const [sampleSaving, setSampleSaving] = useState(false);
 const [sampleSaveError, setSampleSaveError] = useState('');

 async function changeSamplePortfolio() {
  setSampleSaveError('');
  setSampleSaving(true);
  try { await onSamplePortfolioChange(!samplePortfolioEnabled); }
  catch { setSampleSaveError('Could not save the sample portfolio preference. Try again.'); }
  finally { setSampleSaving(false); }
 }
 const [status,setStatus]=useState<BackupStatus|null>(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[selected,setSelected]=useState<PortableBackup|'recovery'|null>(null),[fileName,setFileName]=useState(''),[preview,setPreview]=useState<RestorePreview|null>(null),[confirmed,setConfirmed]=useState(false),[unknown,setUnknown]=useState(false),[attempt,setAttempt]=useState<Attempt|null>(retainedAttempt);
 async function loadStatus(){setError('');try{const id=retainedRestoreOperation();const next=await request<BackupStatus>('/api/backups/status'+(id?'?operationId='+encodeURIComponent(id):''));setStatus(next);if(id){if(next.operation){setMessage(next.operation.message);setUnknown(false);}else{setUnknown(true);setMessage('The server has no saved result for this operation. The outcome is unknown. Check the current records before preparing a new replacement.');}}}catch(e){setError((e as Error).message);}}
 useEffect(()=>{void loadStatus();},[]);
 async function run(name:string,action:()=>Promise<void>){setBusy(name);setError('');setMessage('');onPendingChange(true);try{await action();}catch(e){setError((e as Error).message);}finally{setBusy('');onPendingChange(false);}}
 async function download(){let pin:string;try{pin=await pinConfirmation.confirm();}catch{return;}await run('Preparing backup…',async()=>{const backup=await write<PortableBackup>('/api/backups/download',{configuration},'POST',pin);const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));try{const link=document.createElement('a');link.href=url;link.download='vault-in-time-'+backup.createdAt.replace(/[:.]/g,'-')+'.json';document.body.append(link);link.click();link.remove();setMessage('Backup prepared. Download started; check your browser downloads for the file.');}finally{window.setTimeout(()=>URL.revokeObjectURL(url),1000);}});}
 async function select(file:File|undefined){setPreview(null);setSelected(null);setConfirmed(false);setFileName(file?.name??'');if(!file)return;await run('Reading selected backup…',async()=>{if(file.size>64*1024*1024)throw new Error('The selected file exceeds the 64 MiB restore limit.');let data:unknown;try{data=JSON.parse(await file.text());}catch{throw new Error('The file is not complete JSON. Select the original backup file.');}if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('The selected JSON is not a backup object. Select a complete Vault In Time backup.');setSelected(data as PortableBackup);});}
 async function prepare(source:PortableBackup|'recovery'){setSelected(source);setPreview(null);setConfirmed(false);await run('Validating replacement…',async()=>{const p=await write<RestorePreview>('/api/backups/preview',{backup:source,configuration});setPreview(p);setUnknown(false);});}
 async function apply(source:PortableBackup|'recovery',saved:Attempt){
  let pin:string;try{pin=await pinConfirmation.confirm();}catch{return;}
  try {localStorage.setItem(operationKey,saved.id);localStorage.setItem(attemptKey,JSON.stringify(saved));}
  catch {setError('Browser storage is unavailable. Enable site storage before replacing the dataset. No replacement was sent.');return;}
  setAttempt(saved);setUnknown(true);
  await run('Replacing dataset…',async()=>{try{const result=await write<RestoreOperation>('/api/backups/restore',{backup:source,configuration,token:saved.token,operationId:saved.id,confirm:true},'POST',pin);setMessage(result.message);setUnknown(false);setPreview(null);setConfirmed(false);await loadStatus();}catch(e){setPreview(null);setConfirmed(false);await loadStatus();throw e;}});
 }
 async function restore(){if(!preview||!confirmed||!selected)return;await apply(selected,{id:crypto.randomUUID(),token:preview.token,checksum:selected==='recovery'?'':selected.checksum,recovery:selected==='recovery'});}
 const canRetry=attempt&&status?.operation?.status!=='succeeded'&&(attempt.recovery||selected&&selected!=='recovery'&&selected.checksum===attempt.checksum);

 return <div className="settings-page">
 <h1>Settings</h1>
 <AppUnlockSettings/>
 <TaxResidence onPendingChange={onPendingChange} onSaved={onSaved} onOpenTaxRules={onOpenTaxRules}/>
 <section aria-labelledby="instrument-guide-settings">
  <h2 id="instrument-guide-settings">Instrument classification</h2>
  <p>Identify the asset type and exposure of an instrument.</p>
  <button id="settings-guide-link" type="button" onClick={onOpenGuide}>Instrument guide</button>
 </section>
 <section aria-labelledby="sample-portfolio-settings">
  <h2 id="sample-portfolio-settings">Sample portfolio</h2>
  {samplePortfolioEnabled === undefined ? samplePortfolioLoadError ? <>
    <p role="alert" className="error-list">{samplePortfolioLoadError}</p>
    <button type="button" onClick={onRetrySamplePortfolio}>Retry</button>
  </> : <p role="status">Loading sample portfolio preference…</p> :
    <button type="button" disabled={sampleSaving} onClick={() => void changeSamplePortfolio()}>
      {samplePortfolioEnabled ? 'Disable sample portfolio' : 'Enable sample portfolio'}
    </button>}
  {sampleSaveError && <p role="alert" className="error-list">{sampleSaveError}</p>}
 </section>
 <section aria-labelledby="backup-heading">
 <h2 id="backup-heading" tabIndex={-1}>Backup and restore</h2>
 <p>Download the complete saved dataset, or replace it with a backup from another Vault In Time installation.</p>
 <p className="notice">Backups contain unencrypted personal financial data. Keep the dated JSON file in a private location. Credentials and local deployment settings stay on this instance.</p>
 <fieldset className="settings-fields backup-fields" disabled={Boolean(busy)}>
  <legend>Portable backup</legend>
  <button onClick={()=>void download()}>Download backup</button>
  <label className="field backup-file">Select backup<input type="file" accept=".json,application/json" onChange={e=>void select(e.target.files?.[0])}/></label>
  {fileName&&<p className="field-help">Selected file: {fileName}</p>}
  {selected&&selected!=='recovery'&&<button disabled={readOnly || unknown} onClick={()=>void prepare(selected)}>Preview replacement</button>}
 </fieldset>
 <section className="settings-fields" aria-labelledby="recovery-heading"><h3 id="recovery-heading">Local recovery copy</h3>{status?.recovery?<><p>The dataset from before the most recent successful replacement is available. Captured {new Date(status.recovery.createdAt).toLocaleString()}.</p><button disabled={readOnly || Boolean(busy)} onClick={()=>{setFileName('Local recovery copy');void prepare('recovery');}}>Restore recovery copy</button></>:<p className="field-help">{status?'No recovery copy yet. A validated copy is retained when the first replacement succeeds.':'Loading recovery information…'}</p>}<p className="field-help">One recovery copy is retained across restarts. Downloads exclude this local copy and restore-operation history.</p></section>
 {busy&&<p role="status" className="loading">{busy}</p>}{error&&<div role="alert" className="error-list"><p>{error}</p><p>Financial data changes only after a complete confirmed replacement. Check the operation result if the connection failed.</p></div>}{message&&<p role="status" className={unknown?'notice':'success'}>{message}</p>}
 <div className="form-actions"><button disabled={Boolean(busy)} onClick={()=>void loadStatus()}>Check operation result</button>{canRetry&&<button disabled={readOnly || Boolean(busy)} onClick={()=>void apply(attempt.recovery?'recovery':selected as PortableBackup,attempt)}>Retry same replacement</button>}{retainedRestoreOperation()&&!unknown&&<button disabled={Boolean(busy)} onClick={()=>{try{localStorage.removeItem(operationKey);localStorage.removeItem(attemptKey);setAttempt(null);setMessage('');}catch{setError('Browser storage is unavailable. Enable site storage before dismissing this result.');}}}>Dismiss operation result</button>}</div>
 {unknown&&attempt&&!canRetry&&<p className="notice">Select the same original backup file to retry this operation safely. The retry uses its original operation ID and confirmation.</p>}
 {preview&&<section className="restore-preview" aria-labelledby="restore-preview-heading"><h3 id="restore-preview-heading">Review complete dataset replacement</h3><p>{preview.compatibility}. {preview.conversion}.</p><dl><dt>Backup created</dt><dd>{new Date(preview.incoming.createdAt).toLocaleString()}</dd><dt>Source application version</dt><dd>{preview.incoming.applicationVersion}</dd><dt>Destination application version</dt><dd>{preview.current.applicationVersion}</dd></dl><div className="table-scroll"><table aria-label="Replacement record counts"><thead><tr><th>Record type</th><th className="numeric">Current dataset</th><th className="numeric">Incoming backup</th></tr></thead><tbody>{Object.entries(preview.incoming.counts).map(([key,n])=><tr key={key}><th scope="row">{labels[key]??key}</th><td className="numeric">{preview.current.counts[key]}</td><td className="numeric">{n}</td></tr>)}</tbody></table></div>
 {preview.warnings.length>0&&<div className="notice"><h4>Incomplete saved data</h4><ul>{preview.warnings.map(w=><li key={w}>{w}</li>)}</ul><p>These records remain incomplete after restore. No financial values are invented.</p></div>}{preview.configurationDifferences.length>0&&<div className="notice"><h4>Configuration differences</h4><ul>{preview.configurationDifferences.map(d=><li key={d}>{d}</li>)}</ul><p>Affected current review checks can require inspection. Historical completion versions remain unchanged.</p></div>}
 <div className="notice"><p>{preview.empty?'This is a valid empty backup. Replacement will remove all current financial records and saved review history.':'This action replaces all current financial records, settings, and saved review history with the incoming dataset.'}</p><p>The current dataset becomes the new local recovery copy. A changed backup or destination requires a new preview.</p><label className="checkbox"><input type="checkbox" checked={confirmed} disabled={Boolean(busy)} onChange={e=>setConfirmed(e.target.checked)}/>I understand that this will replace the complete current dataset.</label><div className="form-actions"><button className="primary" disabled={readOnly || Boolean(busy)||!confirmed} onClick={()=>void restore()}>Replace dataset</button><button disabled={Boolean(busy)} onClick={()=>{setPreview(null);setConfirmed(false);}}>Cancel replacement</button></div></div></section>}
 </section>{pinConfirmation.dialog}</div>;
}
