import { appLabel, dataRecordLabel, formatTimestamp, restorePreviewWarnings, restoreResultText } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import {replicaStatus} from '@financial-life/sync/local';
import { useState } from 'react';
import {withFinancialWrite} from '@financial-life/sync/access';
import { Button, Checkbox, Text, useTheme } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import type { Database } from '@financial-life/data/database';
import type { BackupConfiguration, PortableBackup, RestorePreview, RestoreOperation } from '@financial-life/data/backups';
import { Page, Section, Notice, Row, ErrorMessage } from '../components';
import { backups } from '../storage';
import { pickBackup, shareBackup } from '../transfer';
import type { SignalTheme } from '../theme';
import { assertNoGuideDraft, deleteGuideDraft, readGuideDraft } from '../guide-draft';
import { GuideReplacementChoice } from './GuideReplacementChoice';

export function Transfer({ db, config, onChanged, onReturnToGuide }: {
  db: Database; config: BackupConfiguration; onChanged: () => void; onReturnToGuide: () => void;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false);
  const [restoreStatus, setRestoreStatus] = useState<RestoreOperation["status"]>();
  const [pending,setPending]=useState<{raw:unknown;preview:RestorePreview;id:string}|null>(null);
  const previewCopy = pending && restorePreviewWarnings(appLanguage, appText, pending.preview);
  const guideDraft = pending && readGuideDraft(db);
  const status=backups.backupStatus(db),readOnly=replicaStatus(db).blocked;
  const latest=db.prepare('SELECT result_json FROM restore_operations ORDER BY rowid DESC LIMIT 1').get() as {result_json:string}|undefined;
  const operation=latest?JSON.parse(latest.result_json) as RestoreOperation:null;
  async function run(action:()=>Promise<void>|void,financial=false){if(busy)return;setBusy(true);setError('');setMessage('');setRestoreStatus(undefined);try{if(financial)await withFinancialWrite(db,action);else await action();}catch(e){setError(ErrorMessage(e));}finally{setBusy(false);}}
  function preview(raw:unknown){setPending({raw,preview:backups.previewRestore(db,raw,config),id:Crypto.randomUUID()});setConfirmed(false);}
  function recovery():PortableBackup {const row=db.prepare('SELECT backup_json FROM backup_recovery WHERE singleton=1').get() as {backup_json:string}|undefined;if(!row)throw new Error('No recovery copy is available.');return backups.validateBackup(JSON.parse(row.backup_json));}
  return <Page>
    <Notice>{appText("exportsAreUnencryptedFinancialBackupsStoreAndShare")}</Notice>
    <Button mode="contained" icon="export" disabled={busy||!!pending} onPress={()=>run(async()=>{await shareBackup(backups.createBackup(db,config));setMessage('Export opened in Android sharing. Choose Files or a destination to retain the backup.');})} contentStyle={{minHeight:48}}>{appText("exportCompleteDataset")}</Button>
    <Button mode="outlined" icon="import" disabled={busy||readOnly||!!pending} onPress={()=>run(async()=>{const raw=await pickBackup();if(raw!==null)preview(raw);},true)} contentStyle={{minHeight:48}}>{appText("chooseJsonBackup")}</Button>
    <Notice tone="warning">{appText("importReplacesEveryFinancialRecordAndRetainedDesktop")}</Notice>
    {pending&&<Section title={appText("reviewReplacement")}>
      <Text>{appLabel(appText, pending.preview.compatibility)}. {appLabel(appText, pending.preview.conversion)}.</Text>
      <Text>{appText("backupCreatedCreatedat", { createdAt: formatTimestamp(appLanguage, pending.preview.incoming.createdAt) })}</Text>
      <Text>{appText("applicationVersionApplicationversion", { applicationVersion: pending.preview.incoming.applicationVersion })}</Text>
      {Object.keys(pending.preview.incoming.counts).map(table=><Row key={table} title={dataRecordLabel(appText, table)} detail={appText('backupRowCounts', { current: pending.preview.current.counts[table] ?? 0, incoming: pending.preview.incoming.counts[table] })}/>)}
      {pending.preview.empty&&<Notice error>{appText("thisBackupIsEmptyReplacementRemovesAllCurrent")}</Notice>}
      {previewCopy?.warnings.map((warning,index)=><Notice key={index} tone="warning">{warning}</Notice>)}
      {previewCopy?.configurationDifferences.map((warning,index)=><Notice key={'config'+index} tone="warning">{warning}</Notice>)}
      <Notice>{appText("theCurrentDatasetWillBecomeTheRecoveryCopy")}</Notice>
      {guideDraft ? <GuideReplacementChoice disabled={busy} onReturnToGuide={onReturnToGuide} onDelete={() => run(() => {
        deleteGuideDraft(db, guideDraft.id);
        setConfirmed(false);
        onChanged();
      })}/> : <>
        <Checkbox.Item color={colors.selection} label={appText("iConfirmReplacementOfThisPhoneSComplete")} status={confirmed?'checked':'unchecked'} onPress={()=>setConfirmed(!confirmed)} disabled={busy}/>
        <Button mode="contained" disabled={busy||readOnly||!confirmed} loading={busy} onPress={()=>run(()=>{
          assertNoGuideDraft(db);
          const result=backups.restoreBackup(db,pending.raw,config,pending.preview.token,pending.id);
          setRestoreStatus(result.status);setPending(null);setConfirmed(false);onChanged();
        },true)} contentStyle={{minHeight:48}}>{appText("replaceLocalDataset")}</Button>
      </>}
      <Button mode="outlined" disabled={busy} onPress={()=>{setPending(null);setConfirmed(false);}} contentStyle={{minHeight:48}}>{appText("cancelImport")}</Button>
    </Section>}
    <Section title={appText("recoveryCopy")}>
      <Text>{status.recovery?appText("retainedBeforeReplacementCreatedat", { createdAt: formatTimestamp(appLanguage, status.recovery.createdAt) }):appText("noRecoveryCopyYetASuccessfulReplacementRetains")}</Text>
      <Button mode="outlined" disabled={busy||readOnly||!!pending||!status.recovery} onPress={()=>run(()=>preview('recovery'),true)} contentStyle={{minHeight:48}}>{appText("reviewRecoveryRestore")}</Button>
      <Button mode="outlined" disabled={busy||!!pending||!status.recovery} onPress={()=>run(()=>shareBackup(recovery(),'recovery'))} contentStyle={{minHeight:48}}>{appText("exportRecoveryCopy")}</Button>
    </Section>
    {operation&&<Section title={appText("lastReplacement")}><Text>{operation.status==='succeeded'?appText("committed"):appText("notApplied")} · {formatTimestamp(appLanguage, operation.at)}</Text><Notice>{restoreResultText(appText, operation.status)}</Notice></Section>}
    {busy&&<Notice>{appText("workingKeepThisScreenOpenUntilTheOperation")}</Notice>}
    {(message || restoreStatus) && <Text accessibilityLiveRegion="polite">{restoreStatus ? restoreResultText(appText, restoreStatus) : appLabel(appText, message)}</Text>}{!!error&&<Notice error>{appLabel(appText, error)}</Notice>}
  </Page>;
}
