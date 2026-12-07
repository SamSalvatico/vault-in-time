import { appLabel, dataRecordLabel, syncStatusText } from "@financial-life/i18n";
import { formatTimestamp } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import { useEffect, useRef, useState } from "react";
import { setStringAsync } from "expo-clipboard";
import { AppState, View } from "react-native";
import { Button, Checkbox, Text, List, Switch, useTheme } from "react-native-paper";
import type { Database } from "@financial-life/data/database";
import { mobileSync } from "../sync/runtime";
import { AndroidPairingHost } from "../sync/android-device-pairing";
import {
  chooseVersion,
  approvalMessage,
  isApprovalActive,
  googleSignInMessage,
  replacementSources,
} from "@financial-life/sync/presentation";
import type {
  Resolution,
  JoinPreview,
  ReplacementPreview,
  SyncStart,
  DeviceApprovalState,
  DeviceApprovalProgress,
  DeviceApprovalCommand,
} from "@financial-life/sync/presentation";
import { Page, Section, Notice, Field, Row, ErrorMessage } from "../components";
import { shareJson } from "../transfer";
import type { SignalTheme } from "../theme";
export function Sync({
  db,
  onChanged,
  active,
}: {
  db: Database;
  onChanged: () => void;
  active: boolean;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  const sync = mobileSync(db),
    status = sync.status();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const signedIn = sync.isSignedIn();
  const [adding, setAdding] = useState(false);
  const [approval, setApproval] = useState<DeviceApprovalProgress | null>(null);
  const [requests, setRequests] = useState<Extract<DeviceApprovalState, { phase: "list" }>["requests"]>([]);
  const polling = useRef<Promise<void> | null>(null);
  const [secret, setSecret] = useState(""),
    [setup, setSetup] = useState<Exclude<
      SyncStart,
      { action: "synced" }
    > | null>(null),
    [join, setJoin] = useState<JoinPreview | null>(null),
    [replacement, setReplacement] = useState<ReplacementPreview | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const [resolution, setResolution] = useState<Resolution | null>(null),
    [draft, setDraft] = useState("[]");
  async function run(action: () => Promise<void> | void) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await polling.current;
      await action();
    } catch (e) {
      setError(ErrorMessage(e));
    } finally {
      // Initial publication can fail after enrollment is saved locally.
      if (setup?.action === "create" && sync.status().enrolled) clearPreview();
      setBusy(false);
      onChanged();
    }
  }
  const clearPreview = () => {
    setSetup(null);
    setSecret("");
    setJoin(null);
    setReplacement(null);
    setConfirmed(false);
    setAdding(false);
    setApproval(null);
    setRequests([]);
  };
  function showApproval(result: DeviceApprovalState) {
    if (result.phase === "list") {
      setRequests(result.requests);
    } else if (result.phase === "preview") {
      setJoin(result.preview);
      setAdding(false);
      setApproval(null);
      setConfirmed(false);
    } else if (result.phase === "complete") {
      setAdding(false);
      setApproval(null);
      setRequests((current) => current.filter((value) => value.requestId !== result.requestId));
      setMessage(adding ? "Shared dataset connected." : "New device approved.");
      if (adding) onChanged();
    } else {
      setApproval(result);
    }
  }
  const approvalAction = async (command: DeviceApprovalCommand) => showApproval(await sync.deviceApproval(command));
  const requestId = isApprovalActive(approval) ? approval?.requestId : undefined;
  useEffect(() => {
    if (!active || busy || !signedIn || (!requestId && (!status.enrolled || setup || join || replacement || approval))) return;
    const command: DeviceApprovalCommand = requestId ? { type: "poll", requestId } : { type: "list" };
    let pollingEnabled = true;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      if (AppState.currentState !== "active") {
        timer = setTimeout(tick, 1000);
        return;
      }
      const current = sync.deviceApproval(command).then((result) => {
        if (pollingEnabled) showApproval(result);
      }).catch((failure: unknown) => {
        if (pollingEnabled && requestId && !/wait for it to finish|operation is already running/i.test(ErrorMessage(failure))) {
          setApproval(null);
          setError(ErrorMessage(failure));
        }
      }).finally(() => {
        if (polling.current === current) polling.current = null;
        if (pollingEnabled) timer = setTimeout(tick, requestId ? 1500 : 6000);
      });
      polling.current = current;
    }
    timer = setTimeout(tick, requestId ? 1000 : 500);
    return () => { pollingEnabled = false; clearTimeout(timer); };
  }, [active, busy, signedIn, requestId, status.enrolled, approval?.phase, setup, join, replacement, sync]);
  const counts = join?.counts ?? replacement?.counts;
  const setupPending = !!setup || !!join || !!replacement || adding || isApprovalActive(approval);
  return (
    <>
    <AndroidPairingHost pairing={sync.pairing} />
    <Page>
      <Notice>{appText("signInToGoogleThenChooseSyncNow")}</Notice>
      <Section title={appText("googleAccount")}>
        <Notice>{appText("devicesSignedInToTheSameGoogleAccount")}</Notice>
        <Button
          mode={signedIn ? "outlined" : "contained"}
          disabled={busy}
          onPress={() =>
            run(async () => {
              const result = await sync.signIn();
              if (result.connected) clearPreview();
              setMessage(googleSignInMessage(result));
            })
          }
          contentStyle={{ minHeight: 48 }}
        >
          {signedIn ? appText("changeGoogleAccount") : appText("signInToGoogle")}
        </Button>
        {signedIn && (
          <Button
            disabled={busy}
            onPress={() =>
              run(async () => {
                const pending =
                  setup?.action === "create" ? setup : (join ?? replacement);
                if (pending) await sync.cancelSetup(pending.token);
                await sync.signOut();
                clearPreview();
                setMessage(
                  "Signed out on this phone. Local records and pending edits are retained.",
                );
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("signOutOfGoogle")}</Button>
        )}
      </Section>
      <Section title={appText("syncSettings")}>
        <List.Item
          title={appText("automaticSync")}
          description={appText("syncSavedChangesWhileTheAppIsOpen")}
          descriptionNumberOfLines={0}
          right={() => <Switch
            accessibilityLabel={appText("automaticSync")}
            color={colors.selection}
            disabled={busy}
            value={status.automaticSync}
            onValueChange={(enabled) => void run(() => { sync.setAutomaticSync(enabled); })}
          />}
        />
        {status.automaticSync && status.automaticSyncError && status.automaticSyncError !== status.message && (
          <Notice>{appLabel(appText, status.automaticSyncError)}</Notice>
        )}
      </Section>
      <Section title={syncStatusText(appText, status.phase)}>
        <Text accessibilityLiveRegion="polite">{appLanguage === "en" ? status.message : appLabel(appText, status.message) === status.message ? syncStatusText(appText, status.phase) : appLabel(appText, status.message)}</Text>
        {status.reason && <Notice>{status.reason}</Notice>}
        <Text>{appText("pendingRecords_1146998")}{status.pendingChanges} {appText("pendingBatches_f87c7aa")}{" "}
          {status.pendingUploads}
        </Text>
        <Text>{appText("lastExchange_6d3fbde")}{" "}
          {status.lastSyncAt
            ? formatTimestamp(appLanguage, new Date(status.lastSyncAt))
            : appText("none")}
        </Text>
        <Notice>{appText("statusCoversObservedChangesAnOfflineDeviceCan")}</Notice>
        <Button
          mode="contained"
          icon="sync"
          disabled={busy || !signedIn || setupPending}
          loading={busy}
          onPress={() =>
            run(async () => {
              const result = await sync.startSync();
              if (result.action === "synced")
                setMessage("Exchange finished. Review the current status.");
              else if (result.action === "create") setSetup(result);
              else {
                setAdding(true);
                await approvalAction({ type: "begin" });
              }
            })
          }
          contentStyle={{ minHeight: 48 }}
        >{appText("syncNow")}</Button>
        <Button
          disabled={busy}
          onPress={() => run(() => {})}
          contentStyle={{ minHeight: 48 }}
        >{appText("refreshStatus")}</Button>
      </Section>
      {error && <Notice error>{error}</Notice>}
      {message && <Text accessibilityLiveRegion="polite">{appLabel(appText, message)}</Text>}
      {status.blocked && status.phase === "conflict" && (
        <Section title={appText("resolveConflictingRecords")}>
          <Notice>{appText("financialViewsRemainReadableOrdinaryEditsImportsAnd")}</Notice>
          <Button
            mode="outlined"
            disabled={busy}
            onPress={() => run(() => setResolution(sync.resolution()))}
            contentStyle={{ minHeight: 48 }}
          >{appText("reviewCurrentConflicts")}</Button>
          {resolution && (
            <>
              <Text>{appLabel(appText, resolution.message ?? "")}</Text>
              {resolution.conflicts.map((c, i) => (
                <Section
                  key={i}
                  title={appText("tableValue2", { table: dataRecordLabel(appText, c.record.table), value2: c.record.key.join(" / ") })}
                >
                  {c.versions.map((v, j) => (
                    <Row
                      key={v.batchId}
                      title={appText("versionValue1", { value1: j + 1 })}
                      detail={appText("syncBatch", { id: v.batchId })}
                    >
                      <Text selectable>{JSON.stringify(v.rows, null, 2)}</Text>
                      {v.rows === null && (
                        <Notice>{appText("thisVersionDeletesTheCompleteRecord")}</Notice>
                      )}
                      <Button
                        mode="outlined"
                        disabled={busy}
                        onPress={() =>
                          run(() =>
                            setDraft(chooseVersion(draft, c.record, v.rows)),
                          )
                        }
                        contentStyle={{ minHeight: 48 }}
                      >{appText("useVersionValue1ForRecordValue2", { value1: j + 1, value2: i + 1 })}
                      </Button>
                    </Row>
                  ))}
                </Section>
              ))}
              <List.Accordion title={appText("linkedRecordsAndLocalData")}>
                <Text selectable>
                  {JSON.stringify(resolution.records, null, 2)}
                </Text>
              </List.Accordion>
              <Notice>{appText("correctionsAreAJsonArrayEachEntryContains")}</Notice>
              <Field
                label={appText("completeRecordCorrectionsJson")}
                multiline
                value={draft}
                onChange={setDraft}
              />
              <Button
                mode="contained"
                disabled={busy}
                onPress={() =>
                  run(async () => {
                    await sync.resolve(resolution.token, JSON.parse(draft));
                    setResolution(null);
                    setDraft("[]");
                  })
                }
                contentStyle={{ minHeight: 48 }}
              >{appText("validateAndSaveResolution")}</Button>
              <Button
                mode="outlined"
                disabled={busy}
                onPress={() =>
                  run(() =>
                    shareJson(
                      { token: resolution.token, changes: draft },
                      "resolution-draft",
                    ),
                  )
                }
                contentStyle={{ minHeight: 48 }}
              >{appText("exportCorrectionDraft")}</Button>
            </>
          )}
        </Section>
      )}
      {setup?.action === "create" && (
        <Section title={appText("saveYourRecoverySecret")}>
          <Notice>{appText("saveTheCompleteSecretInAPasswordManager")}</Notice>
          <Text selectable>{setup.secret}</Text>
          <Button
            disabled={busy}
            onPress={async () => {
              setError("");
              setMessage("");
              try {
                if (await setStringAsync(setup.secret, { android: { isSensitive: true } })) {
                  setMessage("Recovery secret copied.");
                  return;
                }
              } catch {
                // The secret remains selectable.
              }
              setError("Could not copy the recovery secret. Select and copy it manually.");
            }}
            contentStyle={{ minHeight: 48 }}
          >{appText("copyRecoverySecret")}</Button>
          <Button
            mode="contained"
            disabled={busy}
            onPress={() =>
              run(async () => {
                await sync.confirmEnrollment(setup.token, true);
                clearPreview();
                setMessage(
                  "Shared dataset created. Review the current sync status.",
                );
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("iSavedMyRecoverySecret")}</Button>
          <Button
            disabled={busy}
            onPress={() =>
              run(async () => {
                await sync.cancelSetup(setup.token);
                clearPreview();
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("cancelSetup")}</Button>
        </Section>
      )}
      {status.enrolled && !setupPending && !approval && requests.length > 0 && (
        <Section title={appText("deviceApprovalRequests")}>
          {requests.map((item) => (
            <Row key={item.requestId} title={appText("newDevice")} detail={appText("expiresAtValue1", { value1: formatTimestamp(appLanguage, new Date(item.expiresAt), true) })}>
              <Button mode="outlined" disabled={busy} contentStyle={{ minHeight: 48 }}
                onPress={() => run(() => approvalAction({ type: "inspect", requestId: item.requestId }))}>{appText("reviewRequest")}</Button>
            </Row>
          ))}
        </Section>
      )}
      {(adding || approval) && (
        <Section title={adding ? appText("approveThisDevice") : appText("approveANewDevice")}>
          <Text accessibilityLiveRegion="polite">{appLabel(appText, approvalMessage(approval, adding))}</Text>
          {approval?.phase === "compare" && (
            <Text variant="headlineSmall" selectable accessibilityLiveRegion="polite" style={{ fontVariant: ["tabular-nums"] }}>
              {approval.code}
            </Text>
          )}
          {approval?.phase === "compare" && (
            <Button mode="contained" disabled={busy} contentStyle={{ minHeight: 48 }} onPress={() => run(() => approvalAction({
              type: "approve", requestId: approval.requestId, code: approval.code,
            }))}>{adding ? appText("codesMatch") : appText("approve")}</Button>
          )}
          {requestId && (
            <Button mode="outlined" disabled={busy} contentStyle={{ minHeight: 48 }}
              onPress={() => run(() => approvalAction({ type: "cancel", requestId }))}>
              {approval?.phase === "compare" ? appText("codesDoNotMatch") : appText("cancelApproval")}
            </Button>
          )}
          {adding && !requestId && (
            <Button mode="contained" disabled={busy} contentStyle={{ minHeight: 48 }}
              onPress={() => run(() => approvalAction({ type: "begin" }))}>{appText("tryAgain")}</Button>
          )}
          {adding && (
            <Button disabled={busy} contentStyle={{ minHeight: 48 }} onPress={() => run(async () => {
              if (requestId) {
                try {
                  const result = await sync.deviceApproval({ type: "cancel", requestId });
                  if (result.phase === "complete" || result.phase === "preview") return showApproval(result);
                }
                catch { await sync.cancelSetup(); }
              }
              setAdding(false);
              setApproval(null);
              setSetup({ action: "unlock" });
            })}>{appText("useRecoverySecret")}</Button>
          )}
          {adding && !requestId && (
            <Button disabled={busy} contentStyle={{ minHeight: 48 }}
              onPress={() => run(async () => { await sync.cancelSetup(); clearPreview(); })}>{appText("cancelSetup")}</Button>
          )}
          {!adding && !requestId && (
            <Button contentStyle={{ minHeight: 48 }} onPress={() => setApproval(null)}>{appText("backToRequests")}</Button>
          )}
        </Section>
      )}
      {setup?.action === "unlock" && (
        <Section title={appText("unlockSharedDataset")}>
          <Notice>{appText("enterTheRecoverySecretSavedWhenTheShared")}</Notice>
          <Field
            label={appText("recoverySecret")}
            value={secret}
            secret
            onChange={setSecret}
          />
          <Button
            mode="contained"
            disabled={busy || !secret}
            onPress={() =>
              run(async () => {
                const preview = await sync.previewDiscoveredJoin(secret);
                setSecret("");
                if (preview.replacing) {
                  setJoin(preview);
                  setSetup(null);
                  setConfirmed(false);
                } else {
                  await sync.confirmJoin(preview.token, true);
                  clearPreview();
                  setMessage(
                    "Shared dataset connected. Review the current sync status.",
                  );
                }
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("unlockAndSync")}</Button>
          <Button
            disabled={busy}
            onPress={() =>
              run(async () => {
                if (!status.enrolled) await sync.cancelSetup();
                clearPreview();
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("cancelSetup")}</Button>
        </Section>
      )}
      {status.enrolled && !setupPending && (
        <List.Accordion title={appText("restoreLocalEncryptionKey")}>
          <Field
            label={appText("recoverySecret")}
            value={secret}
            secret
            onChange={setSecret}
          />
          <Button
            mode="outlined"
            disabled={busy || !secret}
            onPress={() =>
              run(async () => {
                await sync.restoreKey(secret);
                setSecret("");
                setMessage(
                  "Recovery secret restored to Android secure storage.",
                );
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("restoreLocalEncryptionKey")}</Button>
        </List.Accordion>
      )}
      {status.enrolled && status.phase !== "conflict" && (
        <Section title={appText("replacementGeneration")}>
          <Notice>{appText("useAfterARestoreOrSharedReplacementPublishing")}</Notice>
          <Button
            mode="outlined"
            disabled={busy || !signedIn || setupPending}
            onPress={() =>
              run(async () => {
                setReplacement(await sync.prepareReplacement("local"));
                setConfirmed(false);
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("previewPublishingLocalDataset")}</Button>
          {replacementSources(status.details).map((id) => (
            <View key={id}>
              <Text selectable>{id}</Text>
              <Button
                mode="outlined"
                disabled={busy || !signedIn || setupPending}
                onPress={() =>
                  run(async () => {
                    setReplacement(await sync.prepareReplacement(id));
                    setConfirmed(false);
                  })
                }
                contentStyle={{ minHeight: 48 }}
              >{appText("previewThisSharedGeneration")}</Button>
            </View>
          ))}
        </Section>
      )}
      {counts && (
        <Section title={appText("confirmDatasetReplacement")}>
          {Object.entries(counts).map(([table, n]) => (
            <Row
              key={table}
              title={dataRecordLabel(appText, table)}
              detail={appText("syncIncomingRows", { count: n })}
            />
          ))}
          <Notice>{appText("theCurrentDatasetAndPendingReplicaStateWill")}</Notice>
          <Checkbox.Item
            color={colors.selection}
            label={appText("retainARecoveryCopyAndReplaceThisPhone")}
            status={confirmed ? "checked" : "unchecked"}
            disabled={busy}
            onPress={() => setConfirmed(!confirmed)}
            labelStyle={{ flexShrink: 1 }}
          />
          <Button
            mode="contained"
            disabled={busy || !confirmed}
            onPress={() =>
              run(async () => {
                if (join) await sync.confirmJoin(join.token, confirmed);
                else
                  await sync.publishReplacement(replacement!.token, confirmed);
                clearPreview();
                setMessage(
                  "Replacement completed. Review the current sync status.",
                );
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("confirmReplacement")}</Button>
          <Button
            mode="outlined"
            disabled={busy}
            onPress={() =>
              run(async () => {
                await sync.cancelSetup((join ?? replacement)!.token);
                clearPreview();
              })
            }
            contentStyle={{ minHeight: 48 }}
          >{appText("cancelReplacement")}</Button>
        </Section>
      )}
      <Section title={appText("syncRecoveryCopies")}>
        <Notice>{appText("localRecoveryCopiesFromConnectionAndGenerationChanges")}</Notice>
        {sync.recoveryCopies().length === 0 && (
          <Text>{appText("noSyncRecoveryCopiesYet")}</Text>
        )}
        {sync.recoveryCopies().map((r) => (
          <Row
            key={r.id}
            title={formatTimestamp(appLanguage, new Date(r.createdAt))}
            detail={appText("syncRetainedRows", { count: Object.values(r.counts).reduce((a, b) => a + b, 0) })}
          >
            <Button
              mode="outlined"
              disabled={busy}
              onPress={() =>
                run(() => shareJson(sync.exportRecovery(r.id), "sync-recovery"))
              }
              contentStyle={{ minHeight: 48 }}
            >{appText("exportRecoveryCopy")}</Button>
          </Row>
        ))}
      </Section>
    </Page>
    </>
  );
}
