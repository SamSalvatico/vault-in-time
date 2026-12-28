import { appLabel, dataRecordLabel, syncStatusText } from "@financial-life/i18n";
import { formatTimestamp } from "@financial-life/i18n";
import { useAppLanguage } from "../AppLanguage";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { setStringAsync } from "expo-clipboard";
import { AppState, Linking, View } from "react-native";
import { Button, Checkbox, Text, List, Switch, useTheme } from "react-native-paper";
import type { Database } from "@financial-life/data/database";
import { mobileSync } from "../sync/runtime";
import {
  chooseVersion,
  googleSignInMessage,
  replacementSources,
} from "@financial-life/sync/presentation";
import type {
  Resolution,
  JoinPreview,
  ReplacementPreview,
} from "@financial-life/sync/presentation";
import { Page, Section, Notice, Field, Row, ErrorMessage } from "../components";
import { shareJson } from "../transfer";
import type { SignalTheme } from "../theme";
import { deleteGuideDraft, readGuideDraft } from "../guide-draft";
import { GuideReplacementChoice } from "./GuideReplacementChoice";

type CodeReveal = { reading: boolean; resume?: (ready: boolean) => void };

export function Sync({
  syncing,
  onSync,
  db,
  onChanged,
  onReturnToGuide,
  active,
  covered,
}: {
  syncing: boolean;
  onSync: () => Promise<void>;
  db: Database;
  onChanged: () => void;
  onReturnToGuide: () => void;
  active: boolean;
  covered: boolean;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const { colors } = useTheme<SignalTheme>();
  const sync = mobileSync(db),
    status = sync.status();
  const [working, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const busy = working || syncing;
  const signedIn = sync.isSignedIn();
  const accountEmail = signedIn ? sync.accountEmail() : null;
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [code, setCode] = useState("");
  const revealRequest = useRef<CodeReveal | null>(null);
  const screenVisible = useRef(false);
  const running = useRef(false);
  const [secret, setSecret] = useState(""),
    [setup, setSetup] = useState<"create" | "unlock" | null>(null),
    [join, setJoin] = useState<JoinPreview | null>(null),
    [replacement, setReplacement] = useState<ReplacementPreview | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const [resolution, setResolution] = useState<Resolution | null>(null),
    [draft, setDraft] = useState("[]");
  const guideDraft = (setup === "unlock" || join || replacement) && readGuideDraft(db);
  const guideChoice = guideDraft && <GuideReplacementChoice disabled={busy} onReturnToGuide={onReturnToGuide} onDelete={() => run(() => {
    deleteGuideDraft(db, guideDraft.id);
    setConfirmed(false);
  })}/>;
  const visibleCode = active && !covered && foreground ? code : "";

  function cancelReveal() {
    const request = revealRequest.current;
    revealRequest.current = null;
    request?.resume?.(false);
  }
  function hideCode() {
    cancelReveal();
    setCode("");
  }
  function obscureCode() {
    // The device credential activity may obscure the screen before it verifies the user.
    if (revealRequest.current?.reading) cancelReveal();
    setCode("");
  }
  useLayoutEffect(() => {
    screenVisible.current = active && !covered;
    if (!active) hideCode();
    else if (covered) obscureCode();
    else if (AppState.currentState === "active") revealRequest.current?.resume?.(true);
  }, [active, covered]);
  useEffect(() => {
    if (!active || !signedIn) setSecret("");
  }, [active, signedIn]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setForeground(state === "active");
      if (state !== "active") {
        obscureCode();
        setSecret("");
      } else if (screenVisible.current) revealRequest.current?.resume?.(true);
    });
    return () => {
      cancelReveal();
      subscription.remove();
    };
  }, []);

  async function run(action: () => Promise<void> | void) {
    if (running.current || syncing) return;
    running.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (e) {
      setError(ErrorMessage(e));
    } finally {
      // Initial publication can fail after enrollment is saved locally.
      if (setup === "create" && sync.status().enrolled) clearPreview();
      running.current = false;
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
  };
  async function showCode() {
    if (!screenVisible.current || AppState.currentState !== "active") return;
    const request: CodeReveal = { reading: false };
    revealRequest.current = request;
    try {
      const result = await sync.revealSyncCode(appText("showSyncCode"), async () => {
        if (revealRequest.current !== request) return false;
        if (screenVisible.current && AppState.currentState === "active") {
          request.reading = true;
          return true;
        }
        return new Promise<boolean>((resolve) => {
          request.resume = (ready) => {
            request.resume = undefined;
            request.reading = ready;
            resolve(ready);
          };
        });
      });
      if (revealRequest.current !== request || !result) return;
      if ("code" in result) setCode(result.code);
      else setError(appText(result.needsDeviceSecurity ? "syncCodeDeviceSecurity" : "syncCodeUnlockFailed"));
    } finally {
      if (revealRequest.current === request) revealRequest.current = null;
    }
  }
  async function discover() {
    setSetup(null);
    const result = await sync.discoverSync();
    setSetup(result.action === "connected" ? null : result.action);
  }
  const counts = join?.counts ?? replacement?.counts;
  const setupPending = !!setup || !!join || !!replacement;
  return (
    <Page>
      <Section title={appText("googleAccount")}>
        <Text>{appText("googleSignInGrantsAccessToAppCreated")}</Text>
        <Button
          accessibilityRole="link"
          icon="open-in-new"
          onPress={() => void run(() => Linking.openURL("https://samsalvatico.github.io/vault-in-time/docs/privacy/"))}
          style={{ alignSelf: "flex-start" }}
          contentStyle={{ minHeight: 48 }}
        >
          {appText("privacyPolicy")}
        </Button>
        {accountEmail && <Text>{appText("signedInAs", { email: accountEmail })}</Text>}
        <Button
          mode={signedIn ? "outlined" : "contained"}
          disabled={busy}
          onPress={() =>
            run(async () => {
              hideCode();
              const result = await sync.signIn();
              clearPreview();
              if (result.connected) await discover();
              else setMessage(googleSignInMessage(result));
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
                hideCode();
                const pending = join ?? replacement;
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
      <Section title={syncing ? appText("syncInProgress") : syncStatusText(appText, status.phase)}>
        {!syncing && <Text accessibilityLiveRegion="polite">{appLanguage === "en" ? status.message : appLabel(appText, status.message) === status.message ? syncStatusText(appText, status.phase) : appLabel(appText, status.message)}</Text>}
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
        {status.enrolled ? (
          <>
            <Button
              mode="contained"
              icon="sync"
              disabled={busy || !signedIn || setupPending}
              accessibilityState={{ busy: syncing, disabled: busy || !signedIn || setupPending }}
              onPress={() => run(onSync)}
              contentStyle={{ minHeight: 48 }}
            >{appText(syncing ? "syncInProgress" : "syncNow")}</Button>
            <Button
              disabled={busy}
              onPress={() => run(() => {})}
              contentStyle={{ minHeight: 48 }}
            >{appText("refreshStatus")}</Button>
          </>
        ) : signedIn && !setupPending && (
          <Button mode="outlined" disabled={busy} onPress={() => run(discover)} contentStyle={{ minHeight: 48 }}>
            {appText(error ? "tryAgain" : "checkGoogleDrive")}
          </Button>
        )}
      </Section>
      {error && <Notice error>{appLabel(appText, error)}</Notice>}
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
      {signedIn && setup === "create" && (
        <Button
          mode="contained"
          disabled={busy}
          onPress={() => run(async () => {
            const result = await sync.setupSync();
            if (result.action === "unlock") {
              setSetup("unlock");
            } else {
              clearPreview();
              setMessage("Shared dataset created. Review the current sync status.");
            }
          })}
          contentStyle={{ minHeight: 48 }}
        >{appText("setUpSync")}</Button>
      )}
      {signedIn && setup === "unlock" && (
        <Section title={appText("enterSyncCode")}>
          {guideChoice || <>
            <Field label={appText("syncCode")} value={secret} secret onChange={setSecret} />
            <Button
              mode="contained"
              disabled={busy || !secret.trim()}
              onPress={() => run(async () => {
                const result = await sync.joinWithCode(secret.trim());
                if (result.replacing) {
                  setSecret("");
                  setJoin(result);
                  setSetup(null);
                  setConfirmed(false);
                } else {
                  clearPreview();
                  setMessage("Shared dataset connected. Review the current sync status.");
                }
              })}
              contentStyle={{ minHeight: 48 }}
            >{appText("unlockAndSync")}</Button>
          </>}
          <Button
            disabled={busy}
            onPress={() => run(async () => {
              await sync.cancelSetup();
              clearPreview();
            })}
            contentStyle={{ minHeight: 48 }}
          >{appText("cancelSetup")}</Button>
        </Section>
      )}
      {status.enrolled && !setupPending && (
        <Section title={appText("syncCode")}>
          <Notice>{appText("syncCodeHelp")}</Notice>
          {visibleCode ? (
            <>
              <Text selectable>{visibleCode}</Text>
              <Button
                mode="outlined"
                disabled={busy}
                onPress={() => run(async () => {
                  try {
                    const copied = await setStringAsync(visibleCode, { android: { isSensitive: true } });
                    if (copied) {
                      setMessage(appText("syncCodeCopied"));
                      return;
                    }
                  } catch {
                    // Android may deny clipboard access.
                  }
                  setError(appText("syncCodeCopyFailed"));
                })}
                contentStyle={{ minHeight: 48 }}
              >{appText("copySyncCode")}</Button>
              <Button onPress={hideCode} contentStyle={{ minHeight: 48 }}>
                {appText("hideSyncCode")}
              </Button>
            </>
          ) : (
            <Button
              mode="outlined"
              disabled={busy || !active || covered || !foreground}
              onPress={() => run(showCode)}
              contentStyle={{ minHeight: 48 }}
            >{appText("showSyncCode")}</Button>
          )}
          {signedIn && <Button disabled={busy} onPress={() => setSetup("unlock")} contentStyle={{ minHeight: 48 }}>
            {appText("reconnectWithNewSyncCode")}
          </Button>}
        </Section>
      )}
      {status.enrolled && !setupPending && (
        <List.Accordion title={appText("restoreLocalEncryptionKey")}>
          <Field
            label={appText("syncCode")}
            value={secret}
            secret
            onChange={setSecret}
          />
          <Button
            mode="outlined"
            disabled={busy || !secret.trim()}
            onPress={() =>
              run(async () => {
                await sync.restoreKey(secret.trim());
                setSecret("");
                setMessage(appText("syncCodeRestored"));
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
          {guideChoice || <>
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
              onPress={() => run(async () => {
                if (join) await sync.confirmJoin(join.token, confirmed);
                else await sync.publishReplacement(replacement!.token, confirmed);
                clearPreview();
                setMessage("Replacement completed. Review the current sync status.");
              })}
              contentStyle={{ minHeight: 48 }}
            >{appText("confirmReplacement")}</Button>
          </>}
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
  );
}
