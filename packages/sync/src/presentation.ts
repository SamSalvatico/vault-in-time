import type { createCoordinator } from "./coordinator.ts";
import type { DeviceApprovalState } from "./device-approval.ts";
export type { DeviceApprovalCommand, DeviceApprovalState, JoinPreview } from "./device-approval.ts";
export type DeviceApprovalProgress = Exclude<DeviceApprovalState, { phase: "list" }>;
export const isApprovalActive = (approval: DeviceApprovalProgress | null) =>
  approval?.phase === "waiting" || approval?.phase === "compare" || approval?.phase === "confirmed";
export function approvalMessage(approval: DeviceApprovalProgress | null, adding: boolean) {
  switch (approval?.phase) {
    case "waiting": return adding
      ? "Open Sync on a connected device and choose Review request."
      : "Keep Sync open on both devices while the code loads.";
    case "compare": return "Compare this code with the code on the other device.";
    case "confirmed": return "Waiting for confirmation on the other device.";
    case "cancelled": return "Device approval cancelled.";
    case "expired": return "Device approval expired. Start a new request or use your recovery secret.";
    default: return "Start a device approval request or use your recovery secret.";
  }
}
export type SyncCore = ReturnType<typeof createCoordinator>;
export type SyncStatus = ReturnType<SyncCore["status"]>;
export type SyncStart = Awaited<ReturnType<SyncCore["startSync"]>>;
export function syncIssue(status: SyncStatus | null) {
  if (status?.blocked) return "syncNeedsADecisionFinancialViewsAndExport";
  if (!status?.enrolled) return;
  if (status.phase === "failed") return "syncRetryHelp";
  if (status.automaticSync && status.automaticSyncError) return "syncPausedHelp";
}

export function syncConfirmation(status: SyncStatus, manual: boolean, dataLoaded: boolean) {
  if (syncIssue(status) || status.phase !== "up-to-date" || status.pendingChanges || status.pendingUploads)
    return;
  if (dataLoaded) return "syncDataLoaded";
  if (manual) return "syncComplete";
}
export type Resolution = ReturnType<SyncCore["resolution"]>;
export type EnrollmentPreview = Awaited<
  ReturnType<SyncCore["prepareEnrollment"]>
>;
export type ReplacementPreview = Awaited<
  ReturnType<SyncCore["prepareReplacement"]>
>;
export const syncPhaseLabel = (phase: SyncStatus["phase"]) =>
  ({
    "not-connected": "Not connected",
    preparing: "Setup in progress",
    syncing: "Syncing",
    pending: "Pending changes",
    "up-to-date": "Observed changes exchanged",
    conflict: "Conflicts need review",
    failed: "Sync failed",
    "replacement-required": "Dataset choice required",
  })[phase];
/** Editing JSON stays local to the screen. A bad draft is never silently replaced. */
export function chooseVersion(
  draft: string,
  record: { readonly table: string; readonly key: readonly unknown[] },
  rows: unknown[] | null,
) {
  const changes = JSON.parse(draft);
  if (!Array.isArray(changes))
    throw new Error("Corrections must be a JSON array of complete records.");
  const key = JSON.stringify([record.table, record.key]);
  return JSON.stringify(
    [
      ...changes.filter((c) => JSON.stringify([c.table, c.key]) !== key),
      { ...record, rows },
    ],
    null,
    2,
  );
}
export function replacementSources(details: unknown): string[] {
  const raw = details as { kind?: string; details?: unknown } | null;
  if (raw?.kind !== "generation") return [];
  const list = Array.isArray(raw.details) ? raw.details : [raw.details];
  return list.flatMap((d) =>
    d && typeof d === "object" && typeof d.generationId === "string"
      ? [d.generationId]
      : [],
  );
}

export function googleSignInMessage(result: {
  connected: boolean;
  cancelled?: boolean;
}) {
  return result.connected
    ? "Google sign-in completed. Choose Sync now to synchronize."
    : "Google sign-in was cancelled. Local data and pending changes were retained.";
}
