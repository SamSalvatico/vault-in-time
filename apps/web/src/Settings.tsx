import { DataTable } from "./DataTable.tsx";
import { appLabel, dataRecordLabel, errorText, formatDecimal, formatTimestamp, restorePreviewWarnings, restoreResultText } from "@financial-life/i18n";
import { useFinancialReadOnly } from "./financial-access.tsx";
import {useFreshPin} from './FreshPin.tsx';
import { AppUnlockSettings } from './AppUnlock.tsx';
import { AppLanguageControl, useAppLanguage } from "./AppLanguage.tsx";
import { TaxResidence } from './TaxResidence.tsx';
import { PricingSettings } from './PricingSettings.tsx';
import { useEffect, useState } from 'react';
import { RequestError, request, write } from './api.ts';
import { staleAfterDays } from '@financial-life/domain/freshness';
import type { BackupStatus, PortableBackup, RestoreOperation, RestorePreview } from '@financial-life/data/backups';
const operationKey='financial-life-restore-operation';
const attemptKey='financial-life-restore-attempt';
type Attempt={id:string;token:string;checksum:string;recovery:boolean};
export function retainedRestoreOperation():string|null {try{return localStorage.getItem(operationKey);}catch{return null;}}
function retainedAttempt():Attempt|null{try{return JSON.parse(localStorage.getItem(attemptKey)??'null');}catch{return null;}}
const configuration={staleDays:staleAfterDays(import.meta.env.VITE_STALE_AFTER_DAYS)};
export function Settings({
  onPendingChange, onSaved, onOpenGuide, onOpenTaxRules, onImport,
  samplePortfolioEnabled, samplePortfolioLoadError, onSamplePortfolioChange, onRetrySamplePortfolio,
}: {
  onPendingChange: (pending: boolean) => void;
  onSaved: () => void;
  onOpenGuide: () => void;
  onOpenTaxRules: () => void;
  onImport: () => void;
  samplePortfolioEnabled: boolean | undefined;
  samplePortfolioLoadError: string;
  onSamplePortfolioChange: (enabled: boolean) => Promise<void>;
  onRetrySamplePortfolio: () => void;
}) {
 const { language: appLanguage, t: appText } = useAppLanguage();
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
 const [restoreStatus, setRestoreStatus] = useState<RestoreOperation["status"]>();
 const [status,setStatus]=useState<BackupStatus|null>(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[selected,setSelected]=useState<PortableBackup|'recovery'|null>(null),[fileName,setFileName]=useState(''),[preview,setPreview]=useState<RestorePreview|null>(null),[confirmed,setConfirmed]=useState(false),[unknown,setUnknown]=useState(false),[attempt,setAttempt]=useState<Attempt|null>(retainedAttempt);
 async function loadStatus(){setError('');try{const id=retainedRestoreOperation();const next=await request<BackupStatus>('/api/backups/status'+(id?'?operationId='+encodeURIComponent(id):''));setStatus(next);if(id){if(next.operation){setRestoreStatus(next.operation.status);setUnknown(false);}else{setUnknown(true);setMessage('The server has no saved result for this operation. The outcome is unknown. Check the current records before preparing a new replacement.');}}}catch(e){setError(errorLabel(e));}}
 useEffect(()=>{void loadStatus();},[]);
 async function run(name:string,action:()=>Promise<void>){setBusy(name);setError('');setMessage('');setRestoreStatus(undefined);onPendingChange(true);try{await action();}catch(e){setError(errorLabel(e));}finally{setBusy('');onPendingChange(false);}}
 async function download(){let pin:string;try{pin=await pinConfirmation.confirm();}catch{return;}await run('Preparing backup…',async()=>{const backup=await write<PortableBackup>('/api/backups/download',{configuration},'POST',pin);const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));try{const link=document.createElement('a');link.href=url;link.download='vault-in-time-'+backup.createdAt.replace(/[:.]/g,'-')+'.json';document.body.append(link);link.click();link.remove();setMessage('Backup prepared. Download started; check your browser downloads for the file.');}finally{window.setTimeout(()=>URL.revokeObjectURL(url),1000);}});}
 async function select(file:File|undefined){setPreview(null);setSelected(null);setConfirmed(false);setFileName(file?.name??'');if(!file)return;await run('Reading selected backup…',async()=>{if(file.size>64*1024*1024)throw new Error('The selected file exceeds the 64 MiB restore limit.');let data:unknown;try{data=JSON.parse(await file.text());}catch{throw new Error('The file is not complete JSON. Select the original backup file.');}if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('The selected JSON is not a backup object. Select a complete Vault In Time backup.');setSelected(data as PortableBackup);});}
 async function prepare(source:PortableBackup|'recovery'){setSelected(source);setPreview(null);setConfirmed(false);await run('Validating replacement…',async()=>{const p=await write<RestorePreview>('/api/backups/preview',{backup:source,configuration});setPreview(p);setUnknown(false);});}
 async function apply(source:PortableBackup|'recovery',saved:Attempt){
  let pin:string;try{pin=await pinConfirmation.confirm();}catch{return;}
  try {localStorage.setItem(operationKey,saved.id);localStorage.setItem(attemptKey,JSON.stringify(saved));}
  catch {setError('Browser storage is unavailable. Enable site storage before replacing the dataset. No replacement was sent.');return;}
  setAttempt(saved);setUnknown(true);
  await run('Replacing dataset…',async()=>{try{const result=await write<RestoreOperation>('/api/backups/restore',{backup:source,configuration,token:saved.token,operationId:saved.id,confirm:true},'POST',pin);setRestoreStatus(result.status);setUnknown(false);setPreview(null);setConfirmed(false);await loadStatus();}catch(e){setPreview(null);setConfirmed(false);await loadStatus();throw e;}});
 }
 async function restore(){if(!preview||!confirmed||!selected)return;await apply(selected,{id:crypto.randomUUID(),token:preview.token,checksum:selected==='recovery'?'':selected.checksum,recovery:selected==='recovery'});}
 const errorLabel = (error: unknown) => error instanceof RequestError
  ? error.errors.map(issue => errorText(appLanguage, appText, issue)).join(" ")
  : (error as Error).message;
 const previewCopy = preview && restorePreviewWarnings(appLanguage, appText, preview);
 const canRetry=attempt&&status?.operation?.status!=='succeeded'&&(attempt.recovery||selected&&selected!=='recovery'&&selected.checksum===attempt.checksum);

 return <div className="settings-page">
 <h1>{appText("settings")}</h1>
 <AppUnlockSettings/>
 <section aria-labelledby="backup-heading">
 <h2 id="backup-heading" tabIndex={-1}>{appText("backupAndRestore")}</h2>
 <button type="button" onClick={onImport}>{appText("csvImport")}</button>
 <p>{appText("downloadTheCompleteSavedDatasetOrReplaceIt")}</p>
 <p className="notice">{appText("backupsContainUnencryptedPersonalFinancialDataKeepThe")}</p>
 <fieldset className="settings-fields backup-fields" disabled={Boolean(busy)}>
  <legend>{appText("portableBackup")}</legend>
  <button onClick={()=>void download()}>{appText("downloadBackup")}</button>
  <label className="field backup-file">{appText("selectBackup")}<input type="file" accept=".json,application/json" onChange={e=>void select(e.target.files?.[0])}/></label>
  {fileName&&<p className="field-help">{appText("selectedFileFilename", { fileName: fileName })}</p>}
  {selected&&selected!=='recovery'&&<button disabled={readOnly || unknown} onClick={()=>void prepare(selected)}>{appText("previewReplacement")}</button>}
 </fieldset>
 <section className="settings-fields" aria-labelledby="recovery-heading"><h3 id="recovery-heading">{appText("localRecoveryCopy")}</h3>{status?.recovery?<><p>{appText("theDatasetFromBeforeTheMostRecentSuccessful", { value1: formatTimestamp(appLanguage, new Date(status.recovery.createdAt)) })}</p><button disabled={readOnly || Boolean(busy)} onClick={()=>{setFileName('Local recovery copy');void prepare('recovery');}}>{appText("restoreRecoveryCopy")}</button></>:<p className="field-help">{status?appText("noRecoveryCopyYetAValidatedCopyIs"):appText("loadingRecoveryInformation")}</p>}<p className="field-help">{appText("oneRecoveryCopyIsRetainedAcrossRestartsDownloads")}</p></section>
 {busy&&<p role="status" className="loading">{appLabel(appText, busy)}</p>}{error&&<div role="alert" className="error-list"><p>{appLabel(appText, error)}</p><p>{appText("financialDataChangesOnlyAfterACompleteConfirmed")}</p></div>}{(message || restoreStatus) && <p role="status" className={unknown?'notice':'success'}>{restoreStatus ? restoreResultText(appText, restoreStatus) : appLabel(appText, message)}</p>}
 <div className="form-actions"><button disabled={Boolean(busy)} onClick={()=>void loadStatus()}>{appText("checkOperationResult")}</button>{canRetry&&<button disabled={readOnly || Boolean(busy)} onClick={()=>void apply(attempt.recovery?'recovery':selected as PortableBackup,attempt)}>{appText("retrySameReplacement")}</button>}{retainedRestoreOperation()&&!unknown&&<button disabled={Boolean(busy)} onClick={()=>{try{localStorage.removeItem(operationKey);localStorage.removeItem(attemptKey);setAttempt(null);setMessage('');setRestoreStatus(undefined);}catch{setError('Browser storage is unavailable. Enable site storage before dismissing this result.');}}}>{appText("dismissOperationResult")}</button>}</div>
 {unknown&&attempt&&!canRetry&&<p className="notice">{appText("selectTheSameOriginalBackupFileToRetry")}</p>}
 {preview&&<section className="restore-preview" aria-labelledby="restore-preview-heading"><h3 id="restore-preview-heading">{appText("reviewCompleteDatasetReplacement")}</h3><p>{appLabel(appText, preview.compatibility)}. {appLabel(appText, preview.conversion)}.</p><dl><dt>{appText("backupCreated")}</dt><dd>{formatTimestamp(appLanguage, new Date(preview.incoming.createdAt))}</dd><dt>{appText("sourceApplicationVersion")}</dt><dd>{preview.incoming.applicationVersion}</dd><dt>{appText("destinationApplicationVersion")}</dt><dd>{preview.current.applicationVersion}</dd></dl><DataTable aria-label={appText("replacementRecordCounts")}><thead><tr><th>{appText("recordType")}</th><th className="numeric">{appText("currentDataset")}</th><th className="numeric">{appText("incomingBackup")}</th></tr></thead><tbody>{Object.entries(preview.incoming.counts).map(([key,n])=><tr key={key}><th scope="row">{dataRecordLabel(appText, key)}</th><td className="numeric">{formatDecimal(appLanguage, preview.current.counts[key], 0)}</td><td className="numeric">{formatDecimal(appLanguage, n, 0)}</td></tr>)}</tbody></DataTable>
 {preview.warnings.length>0&&<div className="notice"><h4>{appText("incompleteSavedData")}</h4><ul>{previewCopy?.warnings.map((warning, index)=><li key={index}>{warning}</li>)}</ul><p>{appText("theseRecordsRemainIncompleteAfterRestoreNoFinancial")}</p></div>}{preview.configurationDifferences.length>0&&<div className="notice"><h4>{appText("configurationDifferences")}</h4><ul>{previewCopy?.configurationDifferences.map((difference, index)=><li key={index}>{difference}</li>)}</ul><p>{appText("affectedCurrentReviewChecksCanRequireInspectionHistorical")}</p></div>}
 <div className="notice"><p>{preview.empty?appText("thisIsAValidEmptyBackupReplacementWill"):appText("thisActionReplacesAllCurrentFinancialRecordsSettings")}</p><p>{appText("theCurrentDatasetBecomesTheNewLocalRecovery")}</p><label className="checkbox"><input type="checkbox" checked={confirmed} disabled={Boolean(busy)} onChange={e=>setConfirmed(e.target.checked)}/>{appText("iUnderstandThatThisWillReplaceTheComplete")}</label><div className="form-actions"><button className="primary" disabled={readOnly || Boolean(busy)||!confirmed} onClick={()=>void restore()}>{appText("replaceDataset")}</button><button disabled={Boolean(busy)} onClick={()=>{setPreview(null);setConfirmed(false);}}>{appText("cancelReplacement")}</button></div></div></section>}
 </section>
 <PricingSettings onPendingChange={onPendingChange}/>
 <TaxResidence onPendingChange={onPendingChange} onSaved={onSaved} onOpenTaxRules={onOpenTaxRules}/>
 <section aria-labelledby="instrument-guide-settings">
  <h2 id="instrument-guide-settings">{appText("instrumentClassification")}</h2>
  <p>{appText("identifyTheAssetTypeAndExposureOfAn")}</p>
  <button id="settings-guide-link" type="button" onClick={onOpenGuide}>{appText("instrumentGuide")}</button>
 </section>
 <section aria-labelledby="sample-portfolio-settings">
  <h2 id="sample-portfolio-settings">{appText("samplePortfolio")}</h2>
  {samplePortfolioEnabled === undefined ? samplePortfolioLoadError ? <>
    <p role="alert" className="error-list">{samplePortfolioLoadError}</p>
    <button type="button" onClick={onRetrySamplePortfolio}>{appText("retry")}</button>
  </> : <p role="status">{appText("loadingSamplePortfolioPreference")}</p> :
    <button type="button" disabled={sampleSaving} onClick={() => void changeSamplePortfolio()}>
      {samplePortfolioEnabled ? appText("disableSamplePortfolio") : appText("enableSamplePortfolio")}
    </button>}
  {sampleSaveError && <p role="alert" className="error-list">{sampleSaveError}</p>}
 </section>
 <AppLanguageControl inSettings/>
 {pinConfirmation.dialog}</div>;
}
