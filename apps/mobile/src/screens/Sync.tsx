import { useEffect, useRef, useState } from "react";
import { setStringAsync } from "expo-clipboard";
import { AppState, View } from "react-native";
import { Button, Checkbox, Text, List, Switch } from "react-native-paper";
import type { Database } from "@financial-life/data/database";
import { mobileSync } from "../sync/runtime";
import { AndroidPairingHost } from "../sync/android-device-pairing";
import {
  chooseVersion,
  approvalMessage,
  isApprovalActive,
  googleSignInMessage,
  replacementSources,
  syncPhaseLabel,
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
export function Sync({
  db,
  onChanged,
  active,
}: {
  db: Database;
  onChanged: () => void;
  active: boolean;
}) {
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
      <Notice>
        Sign in to Google, then choose Sync now to set up this phone or check for
        incoming changes.
      </Notice>
      <Section title="Google account">
        <Notice>
          Devices signed in to the same Google account find the shared dataset
          automatically. Approve a new device from a connected device or use your recovery secret.
        </Notice>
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
          {signedIn ? "Change Google account" : "Sign in to Google"}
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
          >
            Sign out of Google
          </Button>
        )}
      </Section>
      <Section title="Sync settings">
        <List.Item
          title="Automatic sync"
          description="Sync saved changes while the app is open and unlocked. When you open or return to the app, sync if the last exchange was more than 30 minutes ago."
          descriptionNumberOfLines={0}
          right={() => <Switch
            accessibilityLabel="Automatic sync"
            disabled={busy}
            value={status.automaticSync}
            onValueChange={(enabled) => void run(() => { sync.setAutomaticSync(enabled); })}
          />}
        />
        {status.automaticSync && status.automaticSyncError && status.automaticSyncError !== status.message && (
          <Notice>{status.automaticSyncError}</Notice>
        )}
      </Section>
      <Section title={syncPhaseLabel(status.phase)}>
        <Text accessibilityLiveRegion="polite">{status.message}</Text>
        {status.reason && <Notice>{status.reason}</Notice>}
        <Text>
          Pending records: {status.pendingChanges} · Pending batches:{" "}
          {status.pendingUploads}
        </Text>
        <Text>
          Last exchange:{" "}
          {status.lastSyncAt
            ? new Date(status.lastSyncAt).toLocaleString()
            : "None"}
        </Text>
        <Notice>
          Status covers observed changes. An offline device can still have
          pending changes.
        </Notice>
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
        >
          Sync now
        </Button>
        <Button
          disabled={busy}
          onPress={() => run(() => {})}
          contentStyle={{ minHeight: 48 }}
        >
          Refresh status
        </Button>
      </Section>
      {error && <Notice error>{error}</Notice>}
      {message && <Text accessibilityLiveRegion="polite">{message}</Text>}
      {status.blocked && status.phase === "conflict" && (
        <Section title="Resolve conflicting records">
          <Notice>
            Financial views remain readable. Ordinary edits, imports and quote
            saves are disabled until all linked records pass validation.
          </Notice>
          <Button
            mode="outlined"
            disabled={busy}
            onPress={() => run(() => setResolution(sync.resolution()))}
            contentStyle={{ minHeight: 48 }}
          >
            Review current conflicts
          </Button>
          {resolution && (
            <>
              <Text>{resolution.message}</Text>
              {resolution.conflicts.map((c, i) => (
                <Section
                  key={i}
                  title={`${c.record.table} · ${c.record.key.join(" / ")}`}
                >
                  {c.versions.map((v, j) => (
                    <Row
                      key={v.batchId}
                      title={`Version ${j + 1}`}
                      detail={`Batch ${v.batchId}`}
                    >
                      <Text selectable>{JSON.stringify(v.rows, null, 2)}</Text>
                      {v.rows === null && (
                        <Notice>
                          This version deletes the complete record.
                        </Notice>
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
                      >
                        Use version {j + 1} for record {i + 1}
                      </Button>
                    </Row>
                  ))}
                </Section>
              ))}
              <List.Accordion title="Linked records and local data">
                <Text selectable>
                  {JSON.stringify(resolution.records, null, 2)}
                </Text>
              </List.Accordion>
              <Notice>
                Corrections are a JSON array. Each entry contains table, key and
                complete rows, or null to delete. Include linked corrections
                together. The full dataset must pass validation. An empty array
                can confirm valid concurrent resolutions.
              </Notice>
              <Field
                label="Complete record corrections (JSON)"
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
              >
                Validate and save resolution
              </Button>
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
              >
                Export correction draft
              </Button>
            </>
          )}
        </Section>
      )}
      {setup?.action === "create" && (
        <Section title="Save your recovery secret">
          <Notice>
            Save the complete secret in a password manager. You can use it
            to unlock your dataset on another device.
          </Notice>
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
          >
            Copy recovery secret
          </Button>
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
          >
            I saved my recovery secret
          </Button>
          <Button
            disabled={busy}
            onPress={() =>
              run(async () => {
                await sync.cancelSetup(setup.token);
                clearPreview();
              })
            }
            contentStyle={{ minHeight: 48 }}
          >
            Cancel setup
          </Button>
        </Section>
      )}
      {status.enrolled && !setupPending && !approval && requests.length > 0 && (
        <Section title="Device approval requests">
          {requests.map((item) => (
            <Row key={item.requestId} title="New device" detail={`Expires at ${new Date(item.expiresAt).toLocaleTimeString()}`}>
              <Button mode="outlined" disabled={busy} contentStyle={{ minHeight: 48 }}
                onPress={() => run(() => approvalAction({ type: "inspect", requestId: item.requestId }))}>
                Review request
              </Button>
            </Row>
          ))}
        </Section>
      )}
      {(adding || approval) && (
        <Section title={adding ? "Approve this device" : "Approve a new device"}>
          <Text accessibilityLiveRegion="polite">{approvalMessage(approval, adding)}</Text>
          {approval?.phase === "compare" && (
            <Text variant="headlineSmall" selectable accessibilityLiveRegion="polite" style={{ fontVariant: ["tabular-nums"] }}>
              {approval.code}
            </Text>
          )}
          {approval?.phase === "compare" && (
            <Button mode="contained" disabled={busy} contentStyle={{ minHeight: 48 }} onPress={() => run(() => approvalAction({
              type: "approve", requestId: approval.requestId, code: approval.code,
            }))}>{adding ? "Codes match" : "Approve"}</Button>
          )}
          {requestId && (
            <Button mode="outlined" disabled={busy} contentStyle={{ minHeight: 48 }}
              onPress={() => run(() => approvalAction({ type: "cancel", requestId }))}>
              {approval?.phase === "compare" ? "Codes do not match" : "Cancel approval"}
            </Button>
          )}
          {adding && !requestId && (
            <Button mode="contained" disabled={busy} contentStyle={{ minHeight: 48 }}
              onPress={() => run(() => approvalAction({ type: "begin" }))}>Try again</Button>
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
            })}>Use recovery secret</Button>
          )}
          {adding && !requestId && (
            <Button disabled={busy} contentStyle={{ minHeight: 48 }}
              onPress={() => run(async () => { await sync.cancelSetup(); clearPreview(); })}>Cancel setup</Button>
          )}
          {!adding && !requestId && (
            <Button contentStyle={{ minHeight: 48 }} onPress={() => setApproval(null)}>Back to requests</Button>
          )}
        </Section>
      )}
      {setup?.action === "unlock" && (
        <Section title="Unlock shared dataset">
          <Notice>
            Enter the recovery secret saved when the shared dataset was created.
          </Notice>
          <Field
            label="Recovery secret"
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
          >
            Unlock and sync
          </Button>
          <Button
            disabled={busy}
            onPress={() =>
              run(async () => {
                if (!status.enrolled) await sync.cancelSetup();
                clearPreview();
              })
            }
            contentStyle={{ minHeight: 48 }}
          >
            Cancel setup
          </Button>
        </Section>
      )}
      {status.enrolled && !setupPending && (
        <List.Accordion title="Restore local encryption key">
          <Field
            label="Recovery secret"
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
          >
            Restore local encryption key
          </Button>
        </List.Accordion>
      )}
      {status.enrolled && status.phase !== "conflict" && (
        <Section title="Replacement generation">
          <Notice>
            Use after a restore or shared replacement. Publishing starts a new
            generation. Other devices must explicitly join it.
          </Notice>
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
          >
            Preview publishing local dataset
          </Button>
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
              >
                Preview this shared generation
              </Button>
            </View>
          ))}
        </Section>
      )}
      {counts && (
        <Section title="Confirm dataset replacement">
          {Object.entries(counts).map(([table, n]) => (
            <Row
              key={table}
              title={table.replaceAll("_", " ")}
              detail={`${n} incoming rows`}
            />
          ))}
          <Notice>
            The current dataset and pending replica state will be retained in a
            recovery copy before replacement. Pending changes will not be
            replayed into the new dataset.
          </Notice>
          <Checkbox.Item
            label="Retain a recovery copy and replace this phone's dataset"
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
          >
            Confirm replacement
          </Button>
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
          >
            Cancel replacement
          </Button>
        </Section>
      )}
      <Section title="Sync recovery copies">
        <Notice>
          Local recovery copies from connection and generation changes. Export
          contains unencrypted financial records. Store it privately.
        </Notice>
        {sync.recoveryCopies().length === 0 && (
          <Text>No sync recovery copies yet.</Text>
        )}
        {sync.recoveryCopies().map((r) => (
          <Row
            key={r.id}
            title={new Date(r.createdAt).toLocaleString()}
            detail={`${Object.values(r.counts).reduce((a, b) => a + b, 0)} retained rows`}
          >
            <Button
              mode="outlined"
              disabled={busy}
              onPress={() =>
                run(() => shareJson(sync.exportRecovery(r.id), "sync-recovery"))
              }
              contentStyle={{ minHeight: 48 }}
            >
              Export recovery copy
            </Button>
          </Row>
        ))}
      </Section>
    </Page>
    </>
  );
}
