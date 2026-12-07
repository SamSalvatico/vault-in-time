import { appLabel, dataRecordLabel, syncStatusText } from "@financial-life/i18n";
import { formatTimestamp } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useRef, useState } from "react";
import {useFreshPin} from "./FreshPin.tsx";
import { RequestError } from "./api.ts";
import { request, write } from "./api.ts";
import { appUnlock } from "./app-unlock.ts";
import {
  chooseVersion,
  approvalMessage,
  isApprovalActive,
  replacementSources,
} from "@financial-life/sync/presentation";
import type {
  SyncStatus,
  SyncStart,
  Resolution,
  EnrollmentPreview,
  JoinPreview,
  ReplacementPreview,
  DeviceApprovalCommand,
  DeviceApprovalProgress,
  DeviceApprovalState,
} from "@financial-life/sync/presentation";
export function downloadSync(value: unknown, label: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `vault-in-time-${label}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function Sync({
  onStatus,
  currentStatus,
  active,
}: {
  onStatus: (s: SyncStatus) => void;
  currentStatus: SyncStatus | null;
  active: boolean;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const pinConfirmation=useFreshPin();
  const [status, setStatus] = useState<SyncStatus | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [savingAutomatic, setSavingAutomatic] = useState<boolean | null>(null);
  const [enrollment, setEnrollment] = useState<EnrollmentPreview | null>(null);
  const [adding, setAdding] = useState(false);
  const [approval, setApproval] = useState<DeviceApprovalProgress | null>(null);
  const [requests, setRequests] = useState<Extract<DeviceApprovalState, { phase: "list" }>["requests"]>([]);
  const [checkRequests, setCheckRequests] = useState(true);
  const polling = useRef<Promise<void> | null>(null);
  const [unlock, setUnlock] = useState(false),
    [secret, setSecret] = useState(""),
    [join, setJoin] = useState<JoinPreview | null>(null),
    [replacement, setReplacement] = useState<ReplacementPreview | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const [resolution, setResolution] = useState<Resolution | null>(null),
    [draft, setDraft] = useState("[]");
  const [recoveries, setRecoveries] = useState<
    { id: string; createdAt: string; counts: Record<string, number> }[]
  >([]);
  useEffect(() => {
    if (currentStatus) setStatus(currentStatus);
  }, [currentStatus]);
  async function refresh() {
    const s = await request<SyncStatus>("/api/sync/status");
    setStatus(s);
    onStatus(s);
    if (s.enrolled) setEnrollment(null);
    setRecoveries(await request("/api/sync/recoveries"));
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, []);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await polling.current;
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      try {
        await refresh();
      } catch {
        /* Keep the original operation error and existing drafts. */
      }
      setBusy(false);
    }
  }
  const action = async <T,>(name: string, body: unknown = {}):Promise<T> => {
    if(name==='join/confirm'||name==='replacement/confirm')return write<T>('/api/sync/'+name,body,'POST',await pinConfirmation.confirm());
    try {return await write<T>('/api/sync/'+name,body);}
    catch(error) {
      if(!(error instanceof RequestError) || error.code!=='pin_required')throw error;
      const pin=await pinConfirmation.confirm();
      return write<T>('/api/sync/'+name,body,'POST',pin);
    }
  };
  function clearSetup() {
    setEnrollment(null);
    setUnlock(false);
    setSecret("");
    setJoin(null);
    setReplacement(null);
    setConfirmed(false);
    setAdding(false);
    setApproval(null);
    setRequests([]);
  }
  async function showApproval(result: DeviceApprovalState) {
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
      if (adding) await refresh();
    } else {
      setApproval(result);
    }
  }
  const approvalAction = async (command: DeviceApprovalCommand) =>
    showApproval(await action<DeviceApprovalState>("device-approval", command));
  const requestId = isApprovalActive(approval) ? approval?.requestId : undefined;
  useEffect(() => {
    if (!active || busy || (!requestId && (!status?.enrolled || !checkRequests || approval || unlock || join || replacement))) return;
    const command: DeviceApprovalCommand = requestId ? { type: "poll", requestId } : { type: "list" };
    let pollingEnabled = true;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      if (document.visibilityState === "hidden" || appUnlock.requestEpoch() === null) {
        timer = setTimeout(tick, 1000);
        return;
      }
      const current = write<DeviceApprovalState>("/api/sync/device-approval", command).then(async (result) => {
        if (pollingEnabled) await showApproval(result);
      }).catch((failure: unknown) => {
        if (pollingEnabled && requestId && !(failure instanceof RequestError && failure.code === "dataset_busy")) {
          setApproval(null);
          setError(failure instanceof Error ? failure.message : "Could not check device approval.");
        }
      }).finally(() => {
        if (polling.current === current) polling.current = null;
        if (pollingEnabled) timer = setTimeout(tick, requestId ? 1500 : 6000);
      });
      polling.current = current;
    }
    timer = setTimeout(tick, requestId ? 1000 : 500);
    return () => { pollingEnabled = false; clearTimeout(timer); };
  }, [active, busy, requestId, status?.enrolled, checkRequests, approval?.phase, unlock, join, replacement]);

  const setupPending = !!enrollment || unlock || !!join || !!replacement || adding || isApprovalActive(approval);
  const counts = join?.counts ?? replacement?.counts;
  return (
    <div className="sync-settings">
      <h1>{appText("sync")}</h1>
      {pinConfirmation.dialog}
      <p>{appText("exchangeEncryptedFinancialDataWithYourConnectedDevices")}</p>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={savingAutomatic ?? status?.automaticSync ?? true}
          disabled={!status || busy}
          aria-describedby="automatic-sync-help"
          onChange={(event) => {
            const enabled = event.currentTarget.checked;
            setSavingAutomatic(enabled);
            void run(async () => {
              await action<SyncStatus>("automatic-setting", { enabled });
            }).finally(() => setSavingAutomatic(null));
          }}
        />
        {appText("automaticSync")}
      </label>
      <p className="field-help" id="automatic-sync-help">{appText("syncSavedChangesWhileTheAppIsOpen")}</p>
      {status?.automaticSync && status.automaticSyncError && status.automaticSyncError !== status.message && (
        <p className="notice" role="status">{appLabel(appText, status.automaticSyncError)}</p>
      )}
      <section aria-labelledby="sync-status">
        <h2 id="sync-status">
          {status ? syncStatusText(appText, status.phase) : appText("loadingSyncStatus")}
        </h2>
        <p role="status">{status && (appLanguage === "en" ? status.message : appLabel(appText, status.message) === status.message ? syncStatusText(appText, status.phase) : appLabel(appText, status.message))}</p>
        {status?.reason && <p className="notice">{status.reason}</p>}
        {status && (
          <dl className="sync-status-details">
            <div>
              <dt>{appText("pendingRecords")}</dt>
              <dd>{status.pendingChanges}</dd>
            </div>
            <div>
              <dt>{appText("pendingBatches")}</dt>
              <dd>{status.pendingUploads}</dd>
            </div>
            <div>
              <dt>{appText("lastExchange")}</dt>
              <dd>
                {status.lastSyncAt
                  ? formatTimestamp(appLanguage, new Date(status.lastSyncAt))
                  : appText("noCompletedExchange")}
              </dd>
            </div>
          </dl>
        )}
        <p className="field-help">{appText("statusCoversChangesObservedInTheLastExchange")}</p>
        <div className="form-actions">
          <button
            className="primary"
            disabled={busy || !status || setupPending}
            onClick={() =>
              void run(async () => {
                const result = await action<SyncStart>("now");
                if (result.action === "create") {
                  setEnrollment(result);
                } else if (result.action === "unlock") {
                  setAdding(true);
                  await approvalAction({ type: "begin" });
                } else {
                  setStatus(result.status);
                  onStatus(result.status);
                }
              })
            }
          >{appText("syncNow")}</button>
          <button disabled={busy} onClick={() => void run(refresh)}>{appText("refreshStatus")}</button>
        </div>
      </section>
      {busy && <p role="status">{appText("workingYourLocalDataRemainsAvailable")}</p>}
      {error && (
        <p role="alert" className="error-list">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="notice">
          {appLabel(appText, message)}
        </p>
      )}
      {status?.blocked && status.phase === "conflict" && (
        <section>
          <h2>{appText("resolveConflictingRecords")}</h2>
          <p>{appText("financialViewsRemainReadableOrdinaryEditsImportsAnd")}</p>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setResolution(await request("/api/sync/resolution"));
              })
            }
          >{appText("reviewCurrentConflicts")}</button>
          {resolution && (
            <>
              <p>{appLabel(appText, resolution.message ?? "")}</p>
              {resolution.conflicts.map((c, i) => (
                <section className="sync-conflict" key={i}>
                  <h3>
                    {dataRecordLabel(appText, c.record.table)} · {c.record.key.join(" / ")}
                  </h3>
                  <div className="sync-versions">
                    {c.versions.map((v, j) => (
                      <div key={v.batchId}>
                        <h4>{appText("versionValue1", { value1: j + 1 })}</h4>
                        <p className="field-help">{appText("batch")} <code>{v.batchId}</code>
                        </p>
                        <pre>{JSON.stringify(v.rows, null, 2)}</pre>
                        {v.rows === null && (
                          <p>{appText("thisVersionDeletesTheCompleteRecord")}</p>
                        )}
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(async () =>
                              setDraft(chooseVersion(draft, c.record, v.rows)),
                            )
                          }
                        >{appText("useVersionValue1ForRecordValue2", { value1: j + 1, value2: i + 1 })}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
              <details>
                <summary>{appText("allObservedRecordsAndLocalDataForLinked")}</summary>
                <pre>{JSON.stringify(resolution.records, null, 2)}</pre>
              </details>
              <label className="field">{appText("completeRecordCorrectionsJson")}<textarea
                  rows={16}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                />
              </label>
              <p className="field-help">{appText("eachEntryHasTableKeyAndRowsUse")}</p>
              <div className="form-actions">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await action("resolve", {
                        token: resolution.token,
                        changes: JSON.parse(draft),
                      });
                      setResolution(null);
                      setDraft("[]");
                    })
                  }
                >{appText("validateAndSaveResolution")}</button>
                <button
                  disabled={busy}
                  onClick={() =>
                    downloadSync(
                      { token: resolution.token, changes: draft },
                      "resolution-draft",
                    )
                  }
                >{appText("exportCorrectionDraft")}</button>
              </div>
            </>
          )}
        </section>
      )}
      <section>
        <h2>{appText("googleDriveConnection")}</h2>
        <p>{appText("googleSignInGrantsAccessToAppCreated")}</p>
        <div className="form-actions">
          <button
            disabled={busy || setupPending}
            onClick={() =>
              void run(async () => {
                await action("sign-in");
                setCheckRequests(true);
                setMessage(
                  "Google sign-in completed. Choose Sync now when ready.",
                );
              })
            }
          >{appText("signInToGoogle")}</button>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await action("sign-out");
                setCheckRequests(false);
                clearSetup();
                setMessage(
                  "Signed out on this desktop. Financial data and pending changes are retained.",
                );
              })
            }
          >{appText("signOutOfGoogle")}</button>
        </div>
        {enrollment && (
          <fieldset disabled={busy}>
            <legend>{appText("retainYourRecoverySecret")}</legend>
            <p>{appText("saveTheCompleteSecretInAPasswordManager")}</p>
            <p className="sync-secret" data-private>
              {enrollment.secret}
            </p>
            <div className="form-actions">
              <button
                onClick={async () => {
                  setError("");
                  setMessage("");
                  try {
                    await navigator.clipboard.writeText(enrollment.secret);
                    setMessage("Recovery secret copied.");
                  } catch {
                    setError("Could not copy the recovery secret. Select and copy it manually.");
                  }
                }}
              >{appText("copyRecoverySecret")}</button>
              <button
                className="primary"
                onClick={() =>
                  void run(async () => {
                    await action("enroll/confirm", {
                      token: enrollment.token,
                      confirmed: true,
                    });
                    clearSetup();
                  })
                }
              >{appText("iSavedMyRecoverySecret")}</button>
              <button
                onClick={() =>
                  void run(async () => {
                    await action("cancel", { token: enrollment.token });
                    clearSetup();
                  })
                }
              >{appText("cancelEnrollment")}</button>
            </div>
          </fieldset>
        )}
        {status?.enrolled && !setupPending && (
          <button disabled={busy} onClick={() => setUnlock(true)}>{appText("recoverSyncConnection")}</button>
        )}
      </section>
      {status?.enrolled && !setupPending && !approval && requests.length > 0 && (
        <section>
          <h2>{appText("deviceApprovalRequests")}</h2>
          <ul>
            {requests.map((item) => (
              <li key={item.requestId}>
                <button disabled={busy} onClick={() => void run(() => approvalAction({ type: "inspect", requestId: item.requestId }))}>{appText("reviewRequest")}</button>{" "}
                <span className="field-help">{appText("expiresAtValue1", { value1: formatTimestamp(appLanguage, new Date(item.expiresAt), true) })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(adding || approval) && (
        <section>
          <h2>{adding ? appText("approveThisDevice") : appText("approveANewDevice")}</h2>
          <p role="status">{appLabel(appText, approvalMessage(approval, adding))}</p>
          {approval?.phase === "compare" && <p className="sync-secret" aria-live="polite">{approval.code}</p>}
          <div className="form-actions">
            {approval?.phase === "compare" && (
              <button className="primary" disabled={busy} onClick={() => void run(() => approvalAction({
                type: "approve", requestId: approval.requestId, code: approval.code,
              }))}>{adding ? appText("codesMatch") : appText("approve")}</button>
            )}
            {requestId && (
              <button disabled={busy} onClick={() => void run(() => approvalAction({ type: "cancel", requestId }))}>
                {approval?.phase === "compare" ? appText("codesDoNotMatch") : appText("cancelApproval")}
              </button>
            )}
            {adding && !requestId && (
              <button className="primary" disabled={busy} onClick={() => void run(() => approvalAction({ type: "begin" }))}>{appText("tryAgain")}</button>
            )}
            {adding && (
              <button disabled={busy} onClick={() => void run(async () => {
                if (requestId) {
                  try {
                    const result = await action<DeviceApprovalState>("device-approval", { type: "cancel", requestId });
                    if (result.phase === "complete" || result.phase === "preview") return showApproval(result);
                  }
                  catch { await action("cancel"); }
                }
                setAdding(false);
                setApproval(null);
                setUnlock(true);
              })}>{appText("useRecoverySecret")}</button>
            )}
            {adding && !requestId && (
              <button disabled={busy} onClick={() => void run(async () => { await action("cancel"); clearSetup(); })}>{appText("cancelConnection")}</button>
            )}
            {!adding && !requestId && <button onClick={() => setApproval(null)}>{appText("backToRequests")}</button>}
          </div>
        </section>
      )}
      {unlock && (
        <section>
          <h2>{appText("unlockSharedDataset")}</h2>
          <p>{appText("enterTheRecoverySecretSavedWhenTheDataset")}</p>
          <fieldset disabled={busy}>
            <legend>{appText("recoverySecret")}</legend>
            <label className="field">{appText("recoverySecret")}<input
                type="password"
                autoComplete="off"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
            <div className="form-actions">
              <button
                className="primary"
                disabled={!secret || status?.phase === "conflict"}
                onClick={() =>
                  void run(async () => {
                    const preview = await action<JoinPreview>("join/preview", {
                      secret,
                    });
                    if (preview.replacing) {
                      setJoin(preview);
                      setUnlock(false);
                      setConfirmed(false);
                    } else {
                      await action("join/confirm", {
                        token: preview.token,
                        confirmed: true,
                      });
                      clearSetup();
                    }
                  })
                }
              >{appText("connectSharedDataset")}</button>
              {status?.enrolled && (
                <button
                  disabled={!secret}
                  onClick={() =>
                    void run(async () => {
                      await action("restore-key", { secret });
                      clearSetup();
                      setMessage(
                        "Recovery secret restored. Choose Sync now when ready.",
                      );
                    })
                  }
                >{appText("restoreLocalEncryptionKey")}</button>
              )}
              <button
                onClick={() =>
                  void run(async () => {
                    if (!status?.enrolled) await action("cancel");
                    clearSetup();
                  })
                }
              >{appText("cancelConnection")}</button>
            </div>
          </fieldset>
        </section>
      )}
      {status?.enrolled && status.phase !== "conflict" && (
        <section>
          <h2>{appText("replacementGeneration")}</h2>
          <p>{appText("useThisOnlyAfterARestoreOrA")}</p>
          <div className="form-actions">
            <button
              disabled={busy || setupPending}
              onClick={() =>
                void run(async () => {
                  setReplacement(
                    await action("replacement/preview", { source: "local" }),
                  );
                  setJoin(null);
                  setConfirmed(false);
                })
              }
            >{appText("previewPublishingLocalDataset")}</button>
            {replacementSources(status.details).map((id) => (
              <button
                disabled={busy || setupPending}
                key={id}
                onClick={() =>
                  void run(async () => {
                    setReplacement(
                      await action("replacement/preview", { source: id }),
                    );
                    setJoin(null);
                    setConfirmed(false);
                  })
                }
              >{appText("previewSharedGenerationId", { id: id })}
              </button>
            ))}
          </div>
        </section>
      )}
      {counts && (
        <section>
          <h2>{appText("confirmDatasetReplacement")}</h2>
          <dl>
            {Object.entries(counts).map(([table, n]) => (
              <div key={table}>
                <dt>{dataRecordLabel(appText, table)}</dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
          <p>{appText("theCurrentLocalDataAndPendingChangesWill")}</p>
          <label className="checkbox">
            <input
              type="checkbox"
              disabled={busy}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />{appText("retainARecoveryCopyAndReplaceThisDevice")}</label>
          <div className="form-actions">
            <button
              className="primary"
              disabled={busy || !confirmed}
              onClick={() =>
                void run(async () => {
                  await action(join ? "join/confirm" : "replacement/confirm", {
                    token: (join ?? replacement)!.token,
                    confirmed,
                  });
                  clearSetup();
                })
              }
            >{appText("confirmReplacement")}</button>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await action("cancel", {
                    token: (join ?? replacement)!.token,
                  });
                  clearSetup();
                })
              }
            >{appText("cancelReplacement")}</button>
          </div>
        </section>
      )}
      <section>
        <h2>{appText("syncRecoveryCopies")}</h2>
        <p>{appText("theseAreLocalCopiesRetainedBeforeConnectionOr")}</p>
        {recoveries.length === 0 && <p>{appText("noSyncRecoveryCopiesYet")}</p>}
        {recoveries.map((r) => (
          <div key={r.id} className="sync-recovery">
            <p>
              {formatTimestamp(appLanguage, new Date(r.createdAt))} ·{" "}
              {appText("syncRetainedRows", { count: Object.values(r.counts).reduce((a, b) => a + b, 0) })}</p>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () =>
                  downloadSync(
                    await request(
                      "/api/sync/recoveries/" + encodeURIComponent(r.id),
                      {headers:{"x-app-pin":await pinConfirmation.confirm()}},
                    ),
                    "sync-recovery",
                  ),
                )
              }
            >{appText("exportRecoveryCopy")}</button>
          </div>
        ))}
      </section>
    </div>
  );
}
