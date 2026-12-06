import { useEffect, useRef, useState } from "react";
import {useFreshPin} from "./FreshPin.tsx";
import {RequestError} from "./api.ts";
import { request, write } from "./api.ts";
import { appUnlock } from "./app-unlock.ts";
import {
  chooseVersion,
  approvalMessage,
  isApprovalActive,
  replacementSources,
  syncPhaseLabel,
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
      <h1>Sync</h1>
      {pinConfirmation.dialog}
      <p>
        Exchange encrypted financial data with your connected devices. Choose
        Sync now to set up this device or check for incoming changes.
      </p>
      <label>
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
        />{" "}Automatic sync
      </label>
      <p className="field-help" id="automatic-sync-help">
        Sync saved changes while the app is open and unlocked. When you open or return to the app,
        sync if the last exchange was more than 30 minutes ago.
      </p>
      {status?.automaticSync && status.automaticSyncError && status.automaticSyncError !== status.message && (
        <p className="notice" role="status">{status.automaticSyncError}</p>
      )}
      <section aria-labelledby="sync-status">
        <h2 id="sync-status">
          {status ? syncPhaseLabel(status.phase) : "Loading sync status…"}
        </h2>
        <p role="status">{status?.message}</p>
        {status?.reason && <p className="notice">{status.reason}</p>}
        {status && (
          <dl>
            <dt>Pending records</dt>
            <dd>{status.pendingChanges}</dd>
            <dt>Pending batches</dt>
            <dd>{status.pendingUploads}</dd>
            <dt>Last exchange</dt>
            <dd>
              {status.lastSyncAt
                ? new Date(status.lastSyncAt).toLocaleString()
                : "No completed exchange"}
            </dd>
          </dl>
        )}
        <p className="field-help">
          Status covers changes observed in the last exchange. Another offline
          device can still have pending changes.
        </p>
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
          >
            Sync now
          </button>
          <button disabled={busy} onClick={() => void run(refresh)}>
            Refresh status
          </button>
        </div>
      </section>
      {busy && <p role="status">Working. Your local data remains available.</p>}
      {error && (
        <p role="alert" className="error-list">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {status?.blocked && status.phase === "conflict" && (
        <section>
          <h2>Resolve conflicting records</h2>
          <p>
            Financial views remain readable. Ordinary edits, imports and quote
            saves are disabled until all linked records pass validation.
          </p>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setResolution(await request("/api/sync/resolution"));
              })
            }
          >
            Review current conflicts
          </button>
          {resolution && (
            <>
              <p>{resolution.message}</p>
              {resolution.conflicts.map((c, i) => (
                <section className="sync-conflict" key={i}>
                  <h3>
                    {c.record.table} · {c.record.key.join(" / ")}
                  </h3>
                  <div className="sync-versions">
                    {c.versions.map((v, j) => (
                      <div key={v.batchId}>
                        <h4>Version {j + 1}</h4>
                        <p className="field-help">
                          Batch <code>{v.batchId}</code>
                        </p>
                        <pre>{JSON.stringify(v.rows, null, 2)}</pre>
                        {v.rows === null && (
                          <p>This version deletes the complete record.</p>
                        )}
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(async () =>
                              setDraft(chooseVersion(draft, c.record, v.rows)),
                            )
                          }
                        >
                          Use version {j + 1} for record {i + 1}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
              <details>
                <summary>
                  All observed records and local data for linked corrections
                </summary>
                <pre>{JSON.stringify(resolution.records, null, 2)}</pre>
              </details>
              <label className="field">
                Complete record corrections (JSON)
                <textarea
                  rows={16}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                />
              </label>
              <p className="field-help">
                Each entry has table, key and rows. Use a complete row
                collection, or null to delete. Include linked corrections
                together. The complete dataset is validated before saving. An
                empty array confirms concurrent resolutions only when their
                combined data is valid.
              </p>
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
                >
                  Validate and save resolution
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    downloadSync(
                      { token: resolution.token, changes: draft },
                      "resolution-draft",
                    )
                  }
                >
                  Export correction draft
                </button>
              </div>
            </>
          )}
        </section>
      )}
      <section>
        <h2>Google Drive connection</h2>
        <p>
          Google sign-in grants access to app-created files. It cannot recover
          the encryption secret.
        </p>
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
          >
            Sign in to Google
          </button>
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
          >
            Sign out of Google
          </button>
        </div>
        {enrollment && (
          <fieldset disabled={busy}>
            <legend>Retain your recovery secret</legend>
            <p>
              Save the complete secret in a password manager. You can use it
              to unlock your dataset on another device.
            </p>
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
              >
                Copy recovery secret
              </button>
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
              >
                I saved my recovery secret
              </button>
              <button
                onClick={() =>
                  void run(async () => {
                    await action("cancel", { token: enrollment.token });
                    clearSetup();
                  })
                }
              >
                Cancel enrollment
              </button>
            </div>
          </fieldset>
        )}
        {status?.enrolled && !setupPending && (
          <button disabled={busy} onClick={() => setUnlock(true)}>
            Recover sync connection
          </button>
        )}
      </section>
      {status?.enrolled && !setupPending && !approval && requests.length > 0 && (
        <section>
          <h2>Device approval requests</h2>
          <ul>
            {requests.map((item) => (
              <li key={item.requestId}>
                <button disabled={busy} onClick={() => void run(() => approvalAction({ type: "inspect", requestId: item.requestId }))}>
                  Review request
                </button>{" "}
                <span className="field-help">Expires at {new Date(item.expiresAt).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(adding || approval) && (
        <section>
          <h2>{adding ? "Approve this device" : "Approve a new device"}</h2>
          <p role="status">{approvalMessage(approval, adding)}</p>
          {approval?.phase === "compare" && <p className="sync-secret" aria-live="polite">{approval.code}</p>}
          <div className="form-actions">
            {approval?.phase === "compare" && (
              <button className="primary" disabled={busy} onClick={() => void run(() => approvalAction({
                type: "approve", requestId: approval.requestId, code: approval.code,
              }))}>{adding ? "Codes match" : "Approve"}</button>
            )}
            {requestId && (
              <button disabled={busy} onClick={() => void run(() => approvalAction({ type: "cancel", requestId }))}>
                {approval?.phase === "compare" ? "Codes do not match" : "Cancel approval"}
              </button>
            )}
            {adding && !requestId && (
              <button className="primary" disabled={busy} onClick={() => void run(() => approvalAction({ type: "begin" }))}>
                Try again
              </button>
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
              })}>Use recovery secret</button>
            )}
            {adding && !requestId && (
              <button disabled={busy} onClick={() => void run(async () => { await action("cancel"); clearSetup(); })}>Cancel connection</button>
            )}
            {!adding && !requestId && <button onClick={() => setApproval(null)}>Back to requests</button>}
          </div>
        </section>
      )}
      {unlock && (
        <section>
          <h2>Unlock shared dataset</h2>
          <p>
            Enter the recovery secret saved when the dataset was created.
            Google sign-in finds your dataset but cannot recover this secret.
          </p>
          <fieldset disabled={busy}>
            <legend>Recovery secret</legend>
            <label className="field">
              Recovery secret
              <input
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
              >
                Connect shared dataset
              </button>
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
                >
                  Restore local encryption key
                </button>
              )}
              <button
                onClick={() =>
                  void run(async () => {
                    if (!status?.enrolled) await action("cancel");
                    clearSetup();
                  })
                }
              >
                Cancel connection
              </button>
            </div>
          </fieldset>
        </section>
      )}
      {status?.enrolled && status.phase !== "conflict" && (
        <section>
          <h2>Replacement generation</h2>
          <p>
            Use this only after a restore or a shared dataset replacement.
            Publishing creates a new shared generation. Other devices must
            explicitly join it.
          </p>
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
            >
              Preview publishing local dataset
            </button>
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
              >
                Preview shared generation {id}
              </button>
            ))}
          </div>
        </section>
      )}
      {counts && (
        <section>
          <h2>Confirm dataset replacement</h2>
          <dl>
            {Object.entries(counts).map(([table, n]) => (
              <div key={table}>
                <dt>{table.replaceAll("_", " ")}</dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
          <p>
            The current local data and pending changes will be retained in a
            recovery copy. They will not be replayed into the new dataset.
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              disabled={busy}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Retain a recovery copy and replace this device’s dataset.
          </label>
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
            >
              Confirm replacement
            </button>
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
            >
              Cancel replacement
            </button>
          </div>
        </section>
      )}
      <section>
        <h2>Sync recovery copies</h2>
        <p>
          These are local copies retained before connection or generation
          replacement. Manual JSON backups remain in Settings.
        </p>
        {recoveries.length === 0 && <p>No sync recovery copies yet.</p>}
        {recoveries.map((r) => (
          <div key={r.id} className="sync-recovery">
            <p>
              {new Date(r.createdAt).toLocaleString()} ·{" "}
              {Object.values(r.counts).reduce((a, b) => a + b, 0)} retained rows
            </p>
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
            >
              Export recovery copy
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
