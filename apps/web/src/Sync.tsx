import { appLabel, dataRecordLabel, formatTimestamp, syncStatusText } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFreshPin } from "./FreshPin.tsx";
import { request, write } from "./api.ts";
import { appUnlock } from "./app-unlock.ts";
import { syncConfirmation, chooseVersion, googleSignInMessage, replacementSources } from "@financial-life/sync/presentation";
import type {
  SyncStatus,
  SyncStart,
  Resolution,
  JoinPreview,
  ReplacementPreview,
} from "@financial-life/sync/presentation";

type Discovery = { action: "create" | "unlock" | "connected" };
type Setup = { action: "unlock" } | { action: "synced"; status: SyncStatus };
type Join = { replacing: false } | (JoinPreview & { replacing: true });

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
  syncing,
  onExchanging,
  onConfirmation,
  onStatus,
  currentStatus,
  onPendingChange,
  active,
}: {
  syncing: boolean;
  onExchanging: (active: boolean) => void;
  onConfirmation: (key?: "syncComplete" | "syncDataLoaded") => void;
  onStatus: (s: SyncStatus) => void;
  currentStatus: SyncStatus | null;
  onPendingChange: (pending: boolean) => void;
  active: boolean;
}) {
  const { language: appLanguage, t: appText } = useAppLanguage();
  const pinConfirmation = useFreshPin();
  const [status, setStatus] = useState<SyncStatus | null>(null),
    [working, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const busy = working || syncing;
  const [savingAutomatic, setSavingAutomatic] = useState<boolean | null>(null);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [accountRevision, setAccountRevision] = useState(0);
  const [setup, setSetup] = useState<"retry" | "create" | "unlock" | "restore" | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const revealVersion = useRef(0);
  const [secret, setSecret] = useState(""),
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
  function hideCode() {
    revealVersion.current++;
    setCode(null);
  }
  useLayoutEffect(() => {
    function clearCodes() {
      hideCode();
      setSecret("");
    }
    if (!active) clearCodes();
    const unsubscribe = appUnlock.subscribe(() => {
      if (appUnlock.snapshot().covered) clearCodes();
    });
    return () => {
      unsubscribe();
      revealVersion.current++;
    };
  }, [active]);
  async function refresh() {
    const s = await request<SyncStatus>("/api/sync/status");
    setStatus(s);
    onStatus(s);
    setRecoveries(await request("/api/sync/recoveries"));
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    setAccountEmail(null);
    if (!active) return;
    const controller = new AbortController();
    void request<{ connected: boolean; email: string | null }>("/api/sync/account", { signal: controller.signal })
      .then(({ connected, email }) => {
        if (controller.signal.aborted) return;
        setGoogleConnected(connected);
        setAccountEmail(email);
      })
      .catch(() => {
        // The account label is optional when Drive is unavailable.
      });
    return () => controller.abort();
  }, [active, accountRevision]);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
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
  async function syncWrite<T>(name: string, body: unknown, pin?: string): Promise<T> {
    onPendingChange(true);
    try {
      return await write<T>("/api/sync/" + name, body, "POST", pin);
    } finally {
      onPendingChange(false);
    }
  }
  async function action<T>(name: string, body: unknown = {}): Promise<T> {
    const pin = name === "join/confirm" || name === "replacement/confirm" ||
      name === "rotate-code" || name === "trash-history"
      ? await pinConfirmation.confirm()
      : undefined;
    return syncWrite<T>(name, body, pin);
  }
  function clearSetup() {
    setSetup(null);
    setSecret("");
    setJoin(null);
    setReplacement(null);
    setConfirmed(false);
  }
  async function discover() {
    setSetup("retry");
    const result = await action<Discovery>("discover");
    setSetup(result.action === "connected" ? null : result.action);
  }
  function showStatus(next: SyncStatus) {
    setStatus(next);
    onStatus(next);
  }
  async function revealCode() {
    const version = revealVersion.current;
    const pin = await pinConfirmation.confirm();
    if (version !== revealVersion.current) return;
    const result = await write<{ code: string }>("/api/sync/reveal-code", {}, "POST", pin);
    if (version === revealVersion.current) setCode(result.code);
  }
  async function copyCode() {
    if (!code) return;
    setError("");
    setMessage("");
    try {
      await navigator.clipboard.writeText(code);
      setMessage(appText("syncCodeCopied"));
    } catch {
      setError(appText("syncCodeCopyFailed"));
    }
  }

  const setupPending = setup === "create" || setup === "unlock" || setup === "restore" || !!join || !!replacement;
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
          {syncing ? appText("syncInProgress") : status ? syncStatusText(appText, status.phase) : appText("loadingSyncStatus")}
        </h2>
        <p role="status">{!syncing && status && (appLanguage === "en" ? status.message : appLabel(appText, status.message) === status.message ? syncStatusText(appText, status.phase) : appLabel(appText, status.message))}</p>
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
            disabled={busy || !status?.enrolled || setupPending || status.rotationPending}
            onClick={() =>
              void run(async () => {
                onExchanging(true);
                onConfirmation();
                try {
                  const result = await write<SyncStart>("/api/sync/now", {});
                  if (result.action === "synced") {
                    showStatus(result.status);
                    onConfirmation(syncConfirmation(result.status, true, false));
                  }
                  if (result.action === "unlock") setSetup("unlock");
                } finally {
                  onExchanging(false);
                }
              })
            }
            aria-busy={syncing}
          >{appText(syncing ? "syncInProgress" : "syncNow")}</button>
          <button disabled={busy} onClick={() => void run(refresh)}>{appText("refreshStatus")}</button>
        </div>
      </section>
      {working && !syncing && <p role="status">{appText("workingYourLocalDataRemainsAvailable")}</p>}
      {error && (
        <p role="alert" className="error-list">
          {appLabel(appText, error)}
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
        <p>
          {appText("googleSignInGrantsAccessToAppCreated")}{" "}
          <a href="https://samsalvatico.github.io/vault-in-time/docs/privacy/" target="_blank" rel="noreferrer">
            {appText("privacyPolicy")}
          </a>
        </p>
        {active && accountEmail && <p className="sync-account-email">{appText("signedInAs", { email: accountEmail })}</p>}
        <div className="form-actions">
          <button
            disabled={busy || setupPending}
            onClick={() =>
              void run(async () => {
                hideCode();
                const result = await action<{ connected: boolean }>("sign-in");
                if (result.connected) {
                  setGoogleConnected(true);
                  setAccountEmail(null);
                  setAccountRevision((value) => value + 1);
                  await discover();
                } else setMessage(googleSignInMessage(result));
              })
            }
          >{appText(googleConnected ? "changeGoogleAccount" : "signInToGoogle")}</button>
          {setup === "retry" && (
            <button disabled={busy} onClick={() => void run(discover)}>{appText("tryAgain")}</button>
          )}
          {status && !status.enrolled && !setupPending && setup !== "retry" && (
            <button disabled={busy} onClick={() => void run(discover)}>{appText("checkGoogleDrive")}</button>
          )}
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                hideCode();
                await action("sign-out");
                setGoogleConnected(false);
                setAccountEmail(null);
                setAccountRevision((value) => value + 1);
                clearSetup();
                setMessage(
                  "Signed out on this desktop. Financial data and pending changes are retained.",
                );
              })
            }
          >{appText("signOutOfGoogle")}</button>
        </div>
        {setup === "create" && (
          <div className="form-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const pin = await pinConfirmation.confirm();
                  setSetup(null);
                  const result = await syncWrite<Setup>("setup", {}, pin);
                  if (result.action === "unlock") setSetup("unlock");
                  else showStatus(result.status);
                })
              }
            >{appText("setUpSync")}</button>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await action("cancel");
                  clearSetup();
                })
              }
            >{appText("cancelConnection")}</button>
          </div>
        )}
        {status?.enrolled && !setupPending && (
          <button disabled={busy} onClick={() => setSetup("restore")}>{appText("recoverSyncConnection")}</button>
        )}
      </section>
      {status?.enrolled && (
        <section>
          <h2>{appText("syncCode")}</h2>
          <p>{appText("syncCodeHelp")}</p>
          {code ? (
            <>
              <p className="sync-secret" data-private>{code}</p>
              <div className="form-actions">
                <button onClick={() => void copyCode()}>{appText("copySyncCode")}</button>
                <button onClick={hideCode}>{appText("hideSyncCode")}</button>
              </div>
            </>
          ) : (
            <button disabled={busy || status.rotationPending} onClick={() => void run(revealCode)}>{appText("showSyncCode")}</button>
          )}
          <div className="form-actions">
            <button disabled={busy || setupPending} onClick={() => {
              if (!status.rotationPending && !window.confirm(appText("confirmSyncCodeRotation"))) return;
              hideCode();
              void run(async () => {
                showStatus(await action<SyncStatus>("rotate-code", { confirmed: true }));
                setMessage(appText("syncCodeRotationComplete"));
              });
            }}>{appText(status.rotationPending ? "retrySyncCodeRotation" : "rotateSyncCode")}</button>
            <button disabled={busy || setupPending || status.rotationPending} onClick={() => setSetup("unlock")}>
              {appText("reconnectWithNewSyncCode")}
            </button>
          </div>
          {status.archivedHistory?.length ? (
            <ul>
              {status.archivedHistory.map((folderId) => (
                <li key={folderId}>
                  <a href={`https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`} target="_blank" rel="noreferrer">
                    {appText("viewArchivedSyncHistory")}
                  </a>{" "}
                  <button disabled={busy || status.rotationPending} onClick={() => {
                    if (!window.confirm(appText("confirmTrashSyncHistory"))) return;
                    void run(async () => showStatus(await action<SyncStatus>("trash-history", { folderId, confirmed: true })));
                  }}>{appText("trashArchivedSyncHistory")}</button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      )}
      {(setup === "unlock" || setup === "restore") && (
        <section>
          <h2>{appText(setup === "restore" ? "restoreLocalEncryptionKey" : "enterSyncCode")}</h2>
          <form onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              if (setup === "restore") {
                await action("restore-key", { secret: secret.trim() });
                clearSetup();
                setMessage(appText("syncCodeRestored"));
                return;
              }
              const result = await action<Join>("join", { secret: secret.trim() });
              clearSetup();
              if (result.replacing) setJoin(result);
            });
          }}>
            <fieldset disabled={busy}>
              <label className="field">{appText("syncCode")}<input
                  type="password"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                />
              </label>
              <div className="form-actions">
                <button
                  className="primary"
                  disabled={!secret.trim() || (setup === "unlock" && status?.phase === "conflict")}
                  type="submit"
                >{appText(setup === "restore" ? "restoreLocalEncryptionKey" : "connectSharedDataset")}</button>
                <button
                  type="button"
                  onClick={() =>
                    void run(async () => {
                      if (setup === "unlock") await action("cancel");
                      clearSetup();
                    })
                  }
                >{appText("cancelConnection")}</button>
              </div>
            </fieldset>
          </form>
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
