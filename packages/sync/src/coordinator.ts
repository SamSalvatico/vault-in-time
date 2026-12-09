import type { Database } from "@financial-life/data/database";
import type {
  PortableBackup,
  BackupConfiguration,
} from "@financial-life/data/backups";
import { datasetGeneration } from "@financial-life/data/portable/backups";
import { sha256 } from "@financial-life/data/portable/crypto";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";
import { pricingShareError, type PricingKeySync } from "./pricing-key.ts";
import { canonical, exact, object, makeBatch, locator } from "./protocol.ts";
import type { Batch, Change, Identity } from "./protocol.ts";
import { formatRecoverySecret, parseRecoverySecret, hex } from "./crypto.ts";
import type { CryptoAdapter } from "./crypto.ts";
import {
  initializeReplica,
  enrollReplica,
  replicaStatus,
  freezeChanges,
  blockReplica,
  queuedBatches,
} from "./local.ts";
import { replicaToken, applyReplica, financialDataEqual } from "./apply.ts";
import { reconcile } from "./merge.ts";
import type { Conflict } from "./merge.ts";
import { makeGeneration, makePublication } from "./generations.ts";
import type { Generation, Publication } from "./generations.ts";
import { causalClosure, concurrentResolutions } from "./graph.ts";
import {
  initializeSupport,
  property,
  putProperty,
  deleteProperty,
  emptyBackup,
  seedJournal,
} from "./replica-support.ts";
import {
  allBatches,
  allDocuments,
  stageDocument,
  ingest,
  recoveryCopies,
  archiveReplica,
  resetReplicaState,
} from "./replica-store.ts";
import { downloadSnapshot, publishedBatches, uploadPending } from "./remote.ts";
import type { Connection, Drive, Snapshot } from "./remote.ts";
import { discoverDataset } from "./discovery.ts";
import { TemporarySyncError } from "./network.ts";
import { isOpeningSyncDue } from "./automatic.ts";
import { createDeviceApproval } from "./device-approval.ts";
import type { ApprovalDrive, DeviceApprovalCommand, DeviceApprovalState, JoinPreview } from "./device-approval.ts";
import type { DevicePairingFactory } from "./device-pairing.ts";

export interface KeyStore {
  getKey(datasetId: string): Promise<Uint8Array | null>;
  setKey(datasetId: string, key: Uint8Array): Promise<void>;
  deleteKey(datasetId: string): Promise<void>;
}
type Phase =
  | "not-connected"
  | "preparing"
  | "syncing"
  | "pending"
  | "up-to-date"
  | "conflict"
  | "failed"
  | "replacement-required";
type Progress = {
  phase: Phase;
  message: string;
  lastSyncAt: string | null;
  lastError: string | null;
};
type Options = {
  db: Database;
  crypto: CryptoAdapter;
  drive: Drive;
  keys: KeyStore;
  backups: {
    createBackup(
      db: Database,
      configuration: BackupConfiguration,
    ): PortableBackup;
    validateBackup(raw: unknown): PortableBackup;
  };
  configuration: BackupConfiguration | (() => BackupConfiguration);
  webClientId: string;
  approval?: { drive: ApprovalDrive; createPairing: DevicePairingFactory };
  pricingKeys?: PricingKeySync;
};
export type PricingShareStatus = { available: boolean; state: "unchecked" | "ready" | "conflict" | "unavailable";
  revision: string | null };
type PricingSnapshot = Awaited<ReturnType<PricingKeySync["read"]>>;
type Enrollment = {
  token: string;
  connection: Connection;
  generationId: string;
  fingerprint: string;
  keyFingerprint: string;
};
type Rotation = { source: Connection; target: Connection; lineageId: string; generationId: string; keyFingerprint: string };
type ArchivedHistory = { source: Connection; targetId: string };
type Join = {
  token: string;
  connection: Connection;
  fingerprint: string;
  remoteFingerprint: string;
  newKey: boolean;
};
type Replacement = {
  token: string;
  connection: Connection;
  fingerprint: string;
  previous: string[];
  source: string;
  publicationFingerprint: string;
  generationId: string;
};
const operations = new WeakSet<Database>();
export function createCoordinator(options: Options) {
  const { db, drive, crypto, keys, backups, configuration } = options;
  initializeReplica(db);
  initializeSupport(db);
  const pricing = options.pricingKeys && createPricingSettings(db);
  const currentConfiguration = () => typeof configuration === "function" ? configuration() : configuration;
  const capture = () => backups.createBackup(db, currentConfiguration()),
    validate = backups.validateBackup;
  const approval = options.approval && createDeviceApproval({
    ...options.approval,
    newId,
    readKey: keyFor,
    checkScope: async (scope) => {
      await inspectDiscovery(scope.connection);
      if (property<string>(db, "googleAccount") !== scope.accountId ||
          (connection() ? "connected" : "new") !== scope.role)
        throw new Error("This device approval account or dataset changed");
    },
    join: async (c, key, check) => {
      const preview = await stageJoinOperation(c, key, check);
      if (preview.replacing) return preview;
      try {
        await confirmJoinOperation(preview.token, true, check);
      } catch (error) {
        await discardSetupPreviews();
        throw error;
      }
    },
  });
  const fingerprint = () =>
    sha256(canonical([datasetGeneration(db), capture().data, currentConfiguration()]));
  const connection = (previewToken?: string) => {
    if (previewToken === undefined)
      return property<Connection>(db, "connection");
    const preview = property<Join>(db, "pendingJoin");
    return preview?.token === previewToken ? preview.connection : undefined;
  };
  function clearPricingShare() {
    if (!pricing) return;
    db.transaction(() => {
      pricing.setSharedKey(null);
      deleteProperty(db, "pricingShare");
    }).immediate();
  }
  function pricingShareStatus(): PricingShareStatus {
    const available = !!(pricing && connection() && property(db, "googleAccount") && !property(db, "pendingRotation"));
    const state = available ? property<Omit<PricingShareStatus, "available">>(db, "pricingShare") : undefined;
    return { available, state: state?.state ?? "unchecked", revision: state?.revision ?? null };
  }
  function retainPricingShare(snapshot: Pick<PricingSnapshot, "key" | "status" | "revision">) {
    if (!pricing) return;
    db.transaction(() => {
      pricing.setSharedKey(snapshot.key);
      putProperty(db, "pricingShare", { state: snapshot.status, revision: snapshot.revision });
    }).immediate();
  }
  function pricingScope(c: Connection, accountId: string) {
    return "pricingShareHeads:" + sha256(canonical([c.datasetId, c.folderId, accountId]));
  }
  async function refreshPricingShare(c: Connection, key: Uint8Array, reportFailure = false) {
    const accountId = property<string>(db, "googleAccount");
    if (!options.pricingKeys || !accountId || property(db, "pendingRotation")) return;
    const scope = pricingScope(c, accountId), context = { ...c, accountId, key };
    try {
      const snapshot = await options.pricingKeys.read(context, property<string[]>(db, scope));
      retainPricingShare(snapshot);
      if (snapshot.status !== "unavailable") putProperty(db, scope, snapshot.heads);
      await options.pricingKeys.retireKeys(context, snapshot).catch(() => undefined);
    }
    catch (error) {
      if (!(error instanceof TemporarySyncError))
        retainPricingShare({ status: "unavailable", revision: null, key: null });
      if (reportFailure) throw error;
    }
  }
  async function changePricingShare(action: "refresh" | "publish" | "remove", revision?: string, localKeyRevision?: number) {
    const share = options.pricingKeys, c = connection();
    if (!share || !c || !pricingShareStatus().available || operations.has(db))
      throw pricingShareError("Connect to your synchronized dataset and try again.", "pricingShareConnect");
    const value = action === "publish" ? pricing?.localKey() : null;
    if (action === "publish" && localKeyRevision !== pricing?.localKeyRevision())
      throw pricingShareError("The local key changed. Review it and confirm again.", "pricingLocalKeyChanged", "pricing_share_changed");
    if (value === undefined || (action === "publish" && value === null))
      throw pricingShareError("Save a local EODHD API key before sharing it.", "pricingSaveBeforeSharing");
    operations.add(db);
    try {
      await inspectDiscovery(c);
      const key = await keyFor(c);
      const accountId = property<string>(db, "googleAccount")!;
      if (action === "refresh") {
        await refreshPricingShare(c, key, true);
        return;
      }
      const scope = pricingScope(c, accountId);
      try {
        const snapshot = await share.write({ ...c, key, accountId }, revision ?? "", value, property<string[]>(db, scope));
        retainPricingShare(snapshot);
        putProperty(db, scope, snapshot.heads);
      }
      catch (error) {
        await refreshPricingShare(c, key);
        throw error;
      }
    } finally { operations.delete(db); }
  }
  const progress = () =>
    property<Progress>(db, "progress") ?? {
      phase: "not-connected",
      message: "Financial synchronization is not connected",
      lastSyncAt: null,
      lastError: null,
    };
  const generationDecision = (details: unknown) =>
    (details as { kind?: string } | null)?.kind === "generation";
  function requireNoRecordConflict() {
    const s = replicaStatus(db);
    if (s.blocked && !generationDecision(s.details))
      throw new Error(
        "Resolve financial record conflicts before replacing or reconnecting financial data",
      );
  }
  function status() {
    const local = replicaStatus(db),
      p = progress(),
      automaticSync = property<boolean>(db, "automaticSync") ?? true,
      automaticSyncError = property<string>(db, "automaticSyncError") ?? null,
      rotationPending = !!property<Rotation>(db, "pendingRotation"),
      archivedHistory = property<ArchivedHistory[]>(db, "archivedHistory") ?? [],
      canExchangeAutomatically = automaticSync && local.enrolled && !!p.lastSyncAt &&
        !local.blocked && !automaticSyncError && !operations.has(db) && !rotationPending &&
        !property(db, "pendingJoin") && !property(db, "pendingReplacement");
    return {
      ...local,
      ...p,
      automaticSync,
      automaticSyncError,
      ...(rotationPending ? { rotationPending } : {}),
      ...(archivedHistory.length ? { archivedHistory: archivedHistory.map(({ source }) => source.folderId) } : {}),
      pendingRevision: (db.prepare("SELECT seq FROM sqlite_sequence WHERE name='sync_journal'").get() as { seq: number } | undefined)?.seq ?? 0,
      canAutoSync: canExchangeAutomatically &&
        !!(local.pendingChanges || local.pendingUploads || property(db, "automaticSyncRetry") ||
          db.prepare("SELECT 1 FROM sync_documents WHERE uploaded=0 LIMIT 1").get()),
      canAutoSyncOnOpen: canExchangeAutomatically && isOpeningSyncDue(p.lastSyncAt, Date.now()),
      phase: local.blocked
        ? generationDecision(local.details)
          ? "replacement-required"
          : "conflict"
        : local.enrolled &&
            (local.pendingChanges || local.pendingUploads) &&
            p.phase === "up-to-date"
          ? "pending"
          : p.phase,
      connection: connection() ?? null,
    };
  }
  function setAutomaticSync(enabled: boolean) {
    putProperty(db, "automaticSync", enabled);
    return status();
  }
  function pauseAutomaticSync(message: string) {
    putProperty(db, "automaticSyncError", message);
  }
  function resumeAutomaticSync() {
    deleteProperty(db, "automaticSyncError");
  }
  function setProgress(phase: Phase, message: string, lastSyncAt?: string) {
    putProperty(db, "progress", {
      ...progress(),
      phase,
      message,
      lastError: null,
      ...(lastSyncAt ? { lastSyncAt } : {}),
    });
  }
  if (!operations.has(db) && progress().phase === "syncing")
    setProgress(
      "pending",
      "The previous exchange was interrupted; retry the retained changes",
    );
  async function run<T>(operation: () => Promise<T>, { resumeRotation = false } = {}): Promise<T> {
    if (operations.has(db))
      throw new Error("A sync operation is already running");
    if (!resumeRotation && property<Rotation>(db, "pendingRotation"))
      throw new Error("Resume Sync code rotation before changing the Drive connection.");
    operations.add(db);
    try {
      return await operation();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Sync failed; retained local records and pending edits";
      putProperty(db, "progress", {
        ...progress(),
        phase: "failed",
        lastError: message,
        message,
      });
      throw error;
    } finally {
      operations.delete(db);
    }
  }
  function authorizationFailed() {
    clearPricingShare();
    const message =
      "Google Drive access is unavailable. Sign in again or retry secure storage. Local records and pending changes were retained.";
    putProperty(db, "progress", {
      ...progress(),
      phase: "failed",
      lastError: message,
      message,
    });
    return status();
  }
  async function newId() {
    return hex(await crypto.randomBytes(16));
  }
  async function inspectDiscovery(expected?: Connection, allowMissing = false, allowRotation = false) {
    const account = await drive.accountId();
    const retained = property<string>(db, "googleAccount");
    if (retained && retained !== account) {
      clearPricingShare();
      throw new Error("The Google account changed. Sign in to the original Google account and retry. Local records were retained.");
    }
    const observedKey = "observedDataset:" + sha256(account);
    const observed = property<Pick<Connection, "datasetId" | "folderId"> & { lineageId?: string }>(db, observedKey);
    const known = expected ?? observed;
    const pending = property<boolean>(db, "initialPublicationPending") ? expected : undefined;
    const found = await discoverDataset(drive, expected?.webClientId ?? options.webClientId, pending);
    if (known && (!found || found.datasetId !== known.datasetId || found.folderId !== known.folderId)) {
      const successor = allowRotation && found && drive.metadata &&
        (await drive.metadata(found.folderId)).appProperties?.financialLifeLineage === (observed?.lineageId ?? sha256(known.datasetId));
      if (!successor && (found || !expected || !allowMissing)) {
        clearPricingShare();
        throw new Error("The connected dataset is missing or another dataset was found. Check the Google account and restore access to the original Drive folder. Local records were retained.");
      }
    }
    if (found && !known) {
      const metadata = await drive.metadata?.(found.folderId);
      const lineageId = metadata?.appProperties?.financialLifeLineage;
      putProperty(db, observedKey, { datasetId: found.datasetId, folderId: found.folderId,
        ...(lineageId && /^[a-f0-9]{64}$/.test(lineageId) ? { lineageId } : {}) });
    }
    putProperty(db, "googleAccount", account);
    return found;
  }
  async function startSync(beforeCreate?:()=>Promise<void>) {
    return run(async () => {
      const current = connection();
      const found = await inspectDiscovery(current, !!property<boolean>(db, "initialPublicationPending"));
      if (current)
        return { action: "synced" as const, status: await performSync() };
      requireNoRecordConflict();
      if (found) return { action: "unlock" as const };
      await beforeCreate?.();
      return { action: "create" as const, ...await prepareEnrollmentOperation() };
    });
  }
  async function discoverSync() {
    return run(async () => {
      const current = connection();
      const found = await inspectDiscovery(current, !!property<boolean>(db, "initialPublicationPending"));
      if (current) return { action: "connected" as const };
      requireNoRecordConflict();
      return { action: found ? "unlock" as const : "create" as const };
    });
  }
  async function setupSync() {
    return run(async () => {
      const current = connection();
      const found = await inspectDiscovery(current, !!property<boolean>(db, "initialPublicationPending"));
      if (current) return { action: "synced" as const, status: await performSync() };
      requireNoRecordConflict();
      if (found) return { action: "unlock" as const };
      const { pending, key } = await stageEnrollment();
      if (await inspectDiscovery()) {
        await discardSetupPreviews();
        return { action: "unlock" as const };
      }
      return { action: "synced" as const, status: await publishEnrollment(pending, key, { discoveryChecked: true }) };
    });
  }
  async function joinWithCode(code: string) {
    return run(async () => {
      requireNoRecordConflict();
      const current = connection();
      const found = current ? await replacementConnection(current) : await inspectDiscovery(undefined, false, true);
      if (!found) throw new Error("No synchronized dataset was found in Google Drive.");
      const preview = await previewJoinOperation(found, code.trim());
      if (preview.replacing || current) return { ...preview, replacing: true as const };
      try {
        await confirmJoinOperation(preview.token, true);
      } catch (error) {
        await discardSetupPreviews();
        throw error;
      }
      return { replacing: false as const };
    });
  }
  async function replacementConnection(current: Connection) {
    const account = await drive.accountId();
    if (account !== property<string>(db, "googleAccount"))
      throw new Error("Sign in to the original Google account before reconnecting.");
    const found = await discoverDataset(drive, current.webClientId);
    const lineage = property<string>(db, "syncLineage") ?? sha256(current.datasetId);
    if (!found || found.datasetId === current.datasetId || found.folderId === current.folderId ||
        !drive.metadata || (await drive.metadata(found.folderId)).appProperties?.financialLifeLineage !== lineage)
      throw new Error("A rotated sync dataset could not be verified. Your records were retained.");
    return found;
  }
  async function revealSyncCode() {
    if (property(db, "pendingRotation")) throw new Error("Finish rotating the Sync code before showing it.");
    const current = connection();
    if (!current) throw new Error("Financial sync is not connected");
    return { code: formatRecoverySecret(await keyFor(current)) };
  }
  async function previewDiscoveredJoin(secret: string) {
    return run(async () => {
      requireNoRecordConflict();
      const found = await inspectDiscovery(connection());
      if (!found)
        throw new Error("No synchronized dataset was found. Choose Sync now to create one.");
      return previewJoinOperation(found, secret);
    });
  }
  async function deviceApproval(command: DeviceApprovalCommand): Promise<DeviceApprovalState> {
    return run(async () => {
      if (!approval) throw new Error("Device approval is unavailable. Use your recovery secret.");
      const current = connection();
      let found;
      try {
        found = await inspectDiscovery(current);
      } catch (error) {
        if (!(error instanceof TemporarySyncError)) approval.reset();
        throw error;
      }
      const accountId = property<string>(db, "googleAccount");
      if (!found || !accountId) {
        approval.reset();
        throw new Error("No synchronized dataset was found for device approval");
      }
      return approval.command(command, { accountId, connection: found, role: current ? "connected" : "new" });
    });
  }
  async function keyFor(c: Connection) {
    const key = await keys.getKey(c.datasetId);
    if (!key)
      throw new Error("This device is missing its Sync code. Use a saved copy or get it from another connected device.");
    const expected = property<string>(db, "keyFingerprint");
    if (expected && expected !== sha256(hex(key)))
      throw new Error("This device’s Sync code does not match the dataset.");
    return key;
  }
  function identity(): Identity {
    const s = replicaStatus(db);
    if (!s.enrolled) throw new Error("Financial sync is not connected");
    return { datasetId: s.datasetId!, generationId: s.generationId! };
  }
  function freezeAll() {
    while (freezeChanges(db) !== null) {
      /* Each complete bounded batch is durable before the next one. */
    }
  }
  function base() {
    const row = db
      .prepare("SELECT baseline_json FROM sync_state WHERE singleton=1")
      .get() as { baseline_json: string };
    return validate(JSON.parse(row.baseline_json));
  }
  function actor() {
    return db
      .prepare(
        "SELECT id,next_sequence AS sequence FROM sync_actor WHERE singleton=1",
      )
      .get() as { id: string; sequence: number };
  }
  function documents(generation: Generation) {
    return allDocuments(db).filter(
      (d): d is Publication =>
        d.kind === "publication" && d.generation === generation.id,
    );
  }
  function remoteFingerprint(snapshot: Snapshot, generation: Generation) {
    return sha256(
      canonical([
        generation.id,
        snapshot.documents
          .map((d) => d.document)
          .filter(
            (d) => d.kind === "publication" && d.generation === generation.id,
          )
          .map((d) => d.id)
          .sort(),
      ]),
    );
  }
  const publicationFingerprint = (snapshot: Snapshot) =>
    sha256(canonical(snapshot.documents.map((d) => d.document.id).sort()));
  function candidate(snapshot: Snapshot, generation: Generation) {
    const items = publishedBatches(snapshot, generation);
    const result = reconcile(
      emptyBackup(capture()),
      generation,
      items.map((b) => b.batch),
      validate,
    );
    const publications = snapshot.documents
      .map((d) => d.document)
      .filter(
        (d): d is Publication =>
          d.kind === "publication" && d.generation === generation.id,
      );
    const concurrent = concurrentResolutions(
      publications,
      new Map(items.map((b) => [b.batch.id, b.batch])),
    );
    if (result.status !== "ready" || concurrent)
      throw new Error(
        "The shared dataset has unresolved conflicts or incomplete financial history. Resolve it on a connected device first.",
      );
    return result;
  }
  function checkKnown(snapshot: Snapshot, c: Connection) {
    const ids = new Set([
      ...snapshot.batches.map((b) => b.remoteId),
      ...snapshot.documents.map((d) => d.remoteId),
    ]);
    const known = db
      .prepare(
        "SELECT remote_id,body_json FROM sync_documents WHERE uploaded=1 UNION ALL SELECT remote_id,body_json FROM sync_batches WHERE uploaded=1",
      )
      .all() as { remote_id: string | null; body_json: string }[];
    for (const item of known)
      if (
        item.remote_id &&
        JSON.parse(item.body_json).datasetId === c.datasetId &&
        !ids.has(item.remote_id)
      )
        throw new Error(
          "A previously observed immutable Drive file is missing; local data was retained",
        );
  }
  function validateConnection(raw: unknown): Connection {
    const c = object(raw);
    exact(c, ["version", "datasetId", "folderId", "webClientId"]);
    if (
      c.version !== 1 ||
      typeof c.datasetId !== "string" ||
      !c.datasetId ||
      c.datasetId.length > 200 ||
      typeof c.folderId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,200}$/.test(c.folderId) ||
      typeof c.webClientId !== "string" ||
      !/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(c.webClientId)
    )
      throw new Error("Vault In Time sync connection metadata is invalid");
    return { ...c } as Connection;
  }
  function bind(c: Connection, generation: Generation, key: Uint8Array) {
    const previous = connection();
    if (previous?.datasetId !== c.datasetId || previous.folderId !== c.folderId) clearPricingShare();
    putProperty(db, "connection", c);
    putProperty(db, "generation", generation);
    putProperty(db, "keyFingerprint", sha256(hex(key)));
    putProperty(db, "instanceEpoch", datasetGeneration(db));
  }
  function resetForReplacement() {
    const account = property<string>(db, "googleAccount");
    const history = property<ArchivedHistory[]>(db, "archivedHistory");
    const rotation = property<Rotation>(db, "pendingRotation");
    resetReplicaState(db);
    if (account) putProperty(db, "googleAccount", account);
    if (history) putProperty(db, "archivedHistory", history);
    if (rotation) putProperty(db, "pendingRotation", rotation);
  }
  function initializeGeneration(
    c: Connection,
    id: Identity,
    backup: PortableBackup,
    previous: string[],
    key: Uint8Array,
    replace: boolean,
  ) {
    db.transaction(() => {
      const priorLineage = connection()?.datasetId === c.datasetId ? property<string>(db, "syncLineage") : undefined;
      if (replace) {
        archiveReplica(db, capture());
        resetForReplacement();
      }
      enrollReplica(db, id, emptyBackup(backup), []);
      if (replace) applyReplica(db, backup, [], replicaToken(db), validate);
      seedJournal(db, backup);
      freezeAll();
      const generation = makeGeneration(
        id,
        previous,
        replicaStatus(db).frontier,
        c.folderId,
      );
      stageDocument(db, generation);
      bind(c, generation, key);
      const rotation = property<Rotation>(db, "pendingRotation");
      if (rotation?.target.datasetId === c.datasetId) putProperty(db, "syncLineage", rotation.lineageId);
      else if (priorLineage) putProperty(db, "syncLineage", priorLineage);
      putProperty(db, "initialPublicationPending", true);
      setProgress("pending", "Initial encrypted data is ready to upload");
    }).immediate();
  }
  async function prepareEnrollment() {
    return run(prepareEnrollmentOperation);
  }
  async function stageEnrollment() {
    if (replicaStatus(db).enrolled)
      throw new Error("This device is already enrolled");
    await discardSetupPreviews();
    const id = await newId(),
      key = await crypto.randomBytes(32),
      c = validateConnection({
        version: 1,
        datasetId: id,
        folderId: await drive.allocateId(),
        webClientId: options.webClientId,
      });
    const pending: Enrollment = {
      token: await newId(),
      connection: c,
      generationId: await newId(),
      fingerprint: fingerprint(),
      keyFingerprint: sha256(hex(key)),
    };
    putProperty(db, "pendingEnrollment", pending);
    await keys.setKey(id, key);
    return { pending, key };
  }
  async function prepareEnrollmentOperation() {
    const { pending, key } = await stageEnrollment();
    setProgress(
      "preparing",
      "Save the recovery secret separately before publishing",
    );
    return {
      token: pending.token,
      secret: formatRecoverySecret(key),
      connection: pending.connection,
    };
  }
  async function confirmEnrollment(token: string, confirmed: boolean) {
    return run(async () => {
      const p = property<Enrollment>(db, "pendingEnrollment");
      if (!p || p.token !== token)
        throw new Error("Enrollment preview changed. Prepare it again.");
      if (confirmed !== true)
        throw new Error(
          "Confirm that the complete recovery secret was saved separately",
        );
      const key = await keys.getKey(p.connection.datasetId);
      if (!key || sha256(hex(key)) !== p.keyFingerprint)
        throw new Error("Enrollment recovery secret changed. Prepare it again.");
      if (property<string>(db, "googleAccount") && await inspectDiscovery())
        throw new Error("Another dataset already exists. Choose Sync now and unlock the existing dataset instead.");
      return publishEnrollment(p, key);
    });
  }
  async function publishEnrollment(
    enrollment: Enrollment,
    key: Uint8Array,
    discovery: { discoveryChecked?: boolean } = {},
  ) {
    if (enrollment.fingerprint !== fingerprint())
      throw new Error("Financial records changed; prepare enrollment again");
    const { connection, generationId } = enrollment;
    initializeGeneration(
      connection,
      { datasetId: connection.datasetId, generationId },
      capture(),
      [],
      key,
      false,
    );
    deleteProperty(db, "pendingEnrollment");
    return performSync(false, discovery);
  }
  async function previewJoin(raw: unknown, secret: string) {
    return run(() => previewJoinOperation(raw, secret));
  }
  async function previewJoinOperation(raw: unknown, secret: string) {
    approval?.reset();
    return stageJoinOperation(validateConnection(raw), parseRecoverySecret(secret));
  }
  async function stageJoinOperation(c: Connection, key: Uint8Array, check?: () => Promise<void>): Promise<JoinPreview> {
    requireNoRecordConflict();
    const snapshot = await downloadSnapshot(db, drive, crypto, key, c);
    checkKnown(snapshot, c);
    if (snapshot.selection.status !== "ready")
      throw new Error(
        "Shared generations are incomplete or conflicted. Resolve them on a connected device first.",
      );
    const generation = snapshot.selection.generation,
      result = candidate(snapshot, generation);
    await discardSetupPreviews();
    const newKey = (await keys.getKey(c.datasetId)) === null;
    const p: Join = {
      token: await newId(),
      connection: c,
      fingerprint: fingerprint(),
      remoteFingerprint: remoteFingerprint(snapshot, generation),
      newKey,
    };
    await check?.();
    putProperty(db, "pendingJoin", p);
    try {
      await keys.setKey(c.datasetId, key);
      await check?.();
    } catch (error) {
      if (check) await discardSetupPreviews();
      throw error;
    }
    return {
      token: p.token,
      replacing: Object.values(capture().data).some(
        (rows) => rows.length > 0,
      ),
      counts: Object.fromEntries(
        Object.entries(result.backup.data).map(([t, rows]) => [
          t,
          rows.length,
        ]),
      ),
    };
  }
  async function confirmJoin(token: string, confirmed: boolean) {
    return run(() => confirmJoinOperation(token, confirmed));
  }
  async function confirmJoinOperation(token: string, confirmed: boolean, check?: () => Promise<void>) {
    requireNoRecordConflict();
    const p = property<Join>(db, "pendingJoin");
    if (!confirmed || !p || p.token !== token)
      throw new Error("Confirm the replacement and retained recovery copy");
    const current = connection();
    if (current && current.datasetId !== p.connection.datasetId) {
      const found = await replacementConnection(current);
      if (found.datasetId !== p.connection.datasetId || found.folderId !== p.connection.folderId)
        throw new Error("The rotated dataset changed. Preview the connection again.");
    } else if (property<string>(db, "googleAccount")) await inspectDiscovery(p.connection);
    const key = await keys.getKey(p.connection.datasetId);
    if (!key)
      throw new Error("The recovery secret is missing from secure storage");
    const snapshot = await downloadSnapshot(
      db,
      drive,
      crypto,
      key,
      p.connection,
    );
    checkKnown(snapshot, p.connection);
    if (
      snapshot.selection.status !== "ready" ||
      remoteFingerprint(snapshot, snapshot.selection.generation) !==
        p.remoteFingerprint
    )
      throw new Error("Shared data changed; preview the connection again");
    const remoteMetadata = drive.metadata && property(db, "googleAccount") ? await drive.metadata(p.connection.folderId) : undefined;
    const lineage = remoteMetadata?.appProperties?.financialLifeLineage;
    await check?.();
    if (fingerprint() !== p.fingerprint)
      throw new Error("Local records changed; preview the connection again");
    const generation = snapshot.selection.generation,
      result = candidate(snapshot, generation);
    db.transaction(() => {
      archiveReplica(db, capture());
      resetForReplacement();
      enrollReplica(db, generation, emptyBackup(result.backup), []);
      ingest(db, publishedBatches(snapshot, generation), snapshot.documents);
      applyReplica(
        db,
        result.backup,
        result.frontier,
        replicaToken(db),
        validate,
      );
      bind(p.connection, generation, key);
      if (lineage && /^[a-f0-9]{64}$/.test(lineage)) putProperty(db, "syncLineage", lineage);
      setProgress(
        "up-to-date",
        "Shared financial data applied; previous records retained",
        new Date().toISOString(),
      );
    }).immediate();
    await refreshPricingShare(p.connection, key);
    return status();
  }
  async function rotateSyncCode() {
    return run(async () => {
      if (!drive.archiveFolder) throw new Error("Sync code rotation is unavailable.");
      let rotation = property<Rotation>(db, "pendingRotation");
      const current = connection();
      if (!current) throw new Error("Connect a shared dataset before rotating its Sync code.");
      const account = property<string>(db, "googleAccount");
      if (!account || (await drive.accountId()) !== account)
        throw new Error("Sign in to the original Google account before rotating the Sync code.");
      if (!rotation) {
        if ((await performSync(false, { readOnly: true })).blocked)
          throw new Error("Resolve sync conflicts before rotating the code.");
        await discardSetupPreviews();
        const key = await crypto.randomBytes(32);
        const target = validateConnection({ ...current, datasetId: await newId(), folderId: await drive.allocateId() });
        rotation = { source: current, target, lineageId: property<string>(db, "syncLineage") ?? sha256(current.datasetId),
          generationId: await newId(), keyFingerprint: sha256(hex(key)) };
        await keys.setKey(target.datasetId, key);
        putProperty(db, "pendingRotation", rotation);
        clearPricingShare();
      }
      const { source, target, generationId, keyFingerprint } = rotation;
      const key = await keys.getKey(target.datasetId);
      if (!key || sha256(hex(key)) !== keyFingerprint) throw new Error("The new Sync code is missing from secure storage.");
      if (current.datasetId === source.datasetId) {
        await drive.createFolder(target.folderId, "Financial Life", target.datasetId, rotation.lineageId);
        const folders = await drive.findFolders();
        if (!folders.some((folder) => folder.id === target.folderId))
          throw new Error("The new sync folder is not visible yet. Retry rotation.");
        if (folders.some((folder) => folder.id !== source.folderId && folder.id !== target.folderId)) {
          const sourceFolder = await drive.metadata?.(source.folderId);
          if (sourceFolder && sourceFolder.appProperties?.financialLifeArchivedFor !== target.datasetId && drive.trashEmptyRotationFolder) {
            await drive.trashEmptyRotationFolder(source.folderId, target, rotation.lineageId);
            deleteProperty(db, "pendingRotation");
            await keys.deleteKey(target.datasetId);
          }
          throw new Error("Another sync folder was found. Resume rotation from one device when Drive shows a single active dataset.");
        }
        await drive.archiveFolder(source, target.datasetId);
        await inspectDiscovery(target);
        if ((await performSync(false, { discoveryChecked: true, readOnly: true })).blocked)
          throw new Error("Resolve sync conflicts before continuing rotation.");
        initializeGeneration(target, { datasetId: target.datasetId, generationId }, capture(), [], key, true);
      } else if (current.datasetId !== target.datasetId) {
        throw new Error("The connected dataset changed during rotation.");
      }
      const result = await performSync(false, { discoveryChecked: true });
      if (result.phase !== "up-to-date") throw new Error("The new dataset was not fully published. Retry rotation.");
      await keys.deleteKey(source.datasetId);
      db.transaction(() => {
        const history = property<ArchivedHistory[]>(db, "archivedHistory") ?? [];
        putProperty(db, "archivedHistory", [...history, { source, targetId: target.datasetId }]);
        deleteProperty(db, "pendingRotation");
      }).immediate();
      return status();
    }, { resumeRotation: true });
  }
  async function trashSyncHistory(folderId: string) {
    return run(async () => {
      const history = property<ArchivedHistory[]>(db, "archivedHistory") ?? [];
      const entry = history.find(({ source }) => source.folderId === folderId);
      const current = connection();
      if (!entry || !current || current.folderId === folderId || !drive.trashArchivedFolder || property(db, "pendingRotation"))
        throw new Error("The selected sync history cannot be moved to Trash.");
      await inspectDiscovery(current);
      await drive.trashArchivedFolder(entry.source, entry.targetId);
      putProperty(db, "archivedHistory", history.filter((item) => item !== entry));
      return status();
    });
  }
  function blockedReplacement(reason: string, details: unknown) {
    const prior = replicaStatus(db);
    if (prior.blocked && !generationDecision(prior.details)) {
      setProgress(
        "conflict",
        "Resolve existing financial conflicts before choosing a shared replacement",
      );
      return status();
    }
    blockReplica(
      db,
      reason,
      { kind: "generation", details },
      replicaStatus(db).frontier,
    );
    setProgress("replacement-required", reason);
    return status();
  }
  async function performSync(automatic = false, { discoveryChecked = false, readOnly = false } = {}) {
    const c = connection();
    if (!c) throw new Error("Financial sync is not connected");
    const discovered = !!property<string>(db, "googleAccount");
    // First setup already checked before binding. Detect collisions again after reserving the folder.
    if (discovered && !discoveryChecked)
      await inspectDiscovery(c, !!property<boolean>(db, "initialPublicationPending"));
    const key = await keyFor(c);
    setProgress("syncing", "Exchanging encrypted changes");
    if (property<string>(db, "instanceEpoch") !== datasetGeneration(db))
      return blockedReplacement(
        "The local dataset was replaced. Choose whether to publish or rejoin shared data.",
        { localReplacement: true },
      );
    if (property<boolean>(db, "initialPublicationPending")) {
      if (readOnly) throw new Error("Complete the initial publication before rotating the Sync code.");
      const rotation = property<Rotation>(db, "pendingRotation");
      await drive.createFolder(c.folderId, "Financial Life", c.datasetId, rotation?.lineageId);
      if (discovered) await inspectDiscovery(c);
      await uploadPending(db, drive, crypto, key, c);
      putProperty(db, "initialPublicationPending", false);
    }
    if (!replicaStatus(db).blocked) freezeAll();
    const snapshot = await downloadSnapshot(db, drive, crypto, key, c);
    checkKnown(snapshot, c);
    if (snapshot.selection.status === "incomplete")
      throw new Error("Shared generation history is incomplete");
    if (snapshot.selection.status === "conflict")
      return blockedReplacement(
        "Concurrent shared dataset replacements require an explicit choice",
        snapshot.selection.generations,
      );
    const generation = snapshot.selection.generation,
      id = identity();
    if (generation.generationId !== id.generationId)
      return blockedReplacement(
        "A replacement shared dataset is available. Preserve local edits before joining.",
        generation,
      );
    ingest(db, publishedBatches(snapshot, generation), snapshot.documents);
    if (property<string>(db, "instanceEpoch") !== datasetGeneration(db))
      return blockedReplacement(
        "The local dataset was replaced during synchronization. Choose publication or rejoin.",
        { localReplacement: true },
      );
    if (!replicaStatus(db).blocked) freezeAll();
    const batches = allBatches(db, id.generationId),
      map = new Map(batches.map((b) => [b.id, b]));
    const result = reconcile(base(), id, batches, validate),
      pubs = documents(generation);
    if (result.status === "incomplete")
      throw new Error("Sync download is incomplete; local data was retained");
    const concurrent = concurrentResolutions(pubs, map);
    if (result.status === "conflict") {
      blockReplica(
        db,
        "Concurrent financial record changes",
        { kind: "records", conflicts: result.conflicts },
        result.frontier,
      );
      setProgress(
        "conflict",
        "Resolve the complete conflicting records before editing",
      );
    } else if (result.status === "invalid") {
      blockReplica(
        db,
        "Combined financial history is invalid",
        { kind: "invalid", message: result.message },
        result.frontier,
      );
      setProgress(
        "conflict",
        "Correct the linked financial records before editing",
      );
    } else if (concurrent) {
      blockReplica(
        db,
        "Concurrent conflict resolutions require confirmation",
        { kind: "resolutions" },
        result.frontier,
      );
      setProgress(
        "conflict",
        "Review the combined valid data before confirming a resolution",
      );
    } else {
      const prior = replicaStatus(db);
      const resolutionObserved = pubs.some(
        (p) =>
          p.resolution &&
          prior.frontier.every((head) =>
            new Set(causalClosure(p.heads, map).map((b) => b.id)).has(head),
          ),
      );
      if (prior.blocked && !resolutionObserved) {
        setProgress(
          "conflict",
          prior.reason ?? "Resolve financial conflicts before editing",
        );
      } else {
        const current = capture();
        if (
          !financialDataEqual(current.data, result.backup.data) ||
          prior.blocked
        ) {
          db.transaction(() => {
            applyReplica(db, result.backup, result.frontier, replicaToken(db), validate);
            if (automatic) putProperty(db, "automaticSyncGeneration", datasetGeneration(db));
          }).immediate();
        } else
          db.prepare(
            "UPDATE sync_state SET frontier_json=? WHERE singleton=1",
          ).run(canonical(result.frontier));
      }
    }
    if (readOnly) return status();
    if (queuedBatches(db).length) {
      const publication = makePublication(
        id,
        generation.id,
        replicaStatus(db).frontier,
        false,
        actor().id,
      );
      stageDocument(db, publication);
    }
    await uploadPending(db, drive, crypto, key, c);
    if (discovered) await inspectDiscovery(c);
    await refreshPricingShare(c, key);
    const local = replicaStatus(db);
    resumeAutomaticSync();
    deleteProperty(db, "automaticSyncRetry");
    if (!local.blocked)
      setProgress(
        local.pendingChanges ? "pending" : "up-to-date",
        local.pendingChanges
          ? "Changes made during the exchange remain pending"
          : "Exchanged the changes observed during this operation",
        new Date().toISOString(),
      );
    return status();
  }
  async function syncNow() {
    return run(performSync);
  }
  async function syncAutomatically(exchange: (operation: typeof performSync) => ReturnType<typeof performSync>, onOpen = false) {
    const current = status();
    if (!current.canAutoSync && !(onOpen && current.canAutoSyncOnOpen)) return current;
    await run(async () => {
      try {
        await exchange(() => performSync(true));
      } catch (error) {
        if (error instanceof TemporarySyncError)
          putProperty(db, "automaticSyncRetry", true);
        else
          pauseAutomaticSync(error instanceof Error ? error.message : "Open Sync to review the last exchange.");
        throw error;
      }
    });
    return status();
  }
  function resolution() {
    const s = replicaStatus(db),
      details = s.details as {
        kind?: string;
        conflicts?: Conflict[];
        message?: string;
      } | null;
    return {
      token: replicaToken(db),
      blocked: s.blocked,
      kind: details?.kind,
      conflicts: details?.conflicts ?? [],
      records: {
        local: capture().data,
        observed: s.enrolled
          ? allBatches(db, identity().generationId).map((b) => ({
              batchId: b.id,
              changes: b.changes,
            }))
          : [],
      },
      message: details?.message ?? s.reason,
      frontier: s.frontier,
    };
  }
  async function resolve(token: string, changes: unknown) {
    return run(async () => {
      const s = replicaStatus(db),
        c = connection(),
        generation = property<Generation>(db, "generation");
      if (generationDecision(s.details))
        throw new Error(
          "Choose the shared replacement or rejoin before editing financial records",
        );
      if (!s.blocked || !c || !generation)
        throw new Error("No financial record conflict is available to resolve");
      if (token !== replicaToken(db))
        throw new Error(
          "The conflict frontier changed. Review current versions again.",
        );
      if (!Array.isArray(changes) || s.pendingChanges)
        throw new Error(
          "Resolution requires complete records and no unfrozen edits",
        );
      db.transaction(() => {
        const id = identity(),
          before = replicaToken(db);
        if (before !== token) throw new Error("The conflict frontier changed");
        // This guarded exception is synchronous and rolls back if complete validation fails.
        db.prepare("UPDATE sync_state SET blocked=0 WHERE singleton=1").run();
        for (const raw of changes) {
          const change = makeBatch(id, [], [raw]).changes[0];
          db.prepare(
            "INSERT INTO sync_journal(record_key,change_json) VALUES(?,?)",
          ).run(locator(change), canonical(change));
        }
        if (changes.length) freezeAll();
        else {
          const a = actor(),
            batch = makeBatch(id, s.frontier, [], a);
          db.prepare("INSERT INTO sync_batches(id,body_json) VALUES(?,?)").run(
            batch.id,
            canonical(batch),
          );
          db.prepare(
            "UPDATE sync_actor SET next_sequence=next_sequence+1 WHERE singleton=1",
          ).run();
          db.prepare(
            "UPDATE sync_state SET frontier_json=? WHERE singleton=1",
          ).run(canonical([batch.id]));
        }
        const result = reconcile(
          base(),
          id,
          allBatches(db, id.generationId),
          validate,
        );
        if (result.status !== "ready")
          throw new Error(
            "Resolution is incomplete or makes the financial dataset invalid",
          );
        applyReplica(
          db,
          result.backup,
          result.frontier,
          replicaToken(db),
          validate,
        );
        stageDocument(
          db,
          makePublication(id, generation.id, result.frontier, true, actor().id),
        );
        setProgress(
          "pending",
          "Validated resolution saved locally; synchronize to exchange it",
        );
      }).immediate();
      return status();
    });
  }
  async function prepareReplacement(source: "local" | string) {
    return run(async () => {
      requireNoRecordConflict();
      const c = connection();
      if (!c) throw new Error("Financial sync is not connected");
      if (property<string>(db, "googleAccount")) await inspectDiscovery(c);
      const key = await keyFor(c),
        snapshot = await downloadSnapshot(db, drive, crypto, key, c);
      checkKnown(snapshot, c);
      if (snapshot.selection.status === "incomplete")
        throw new Error("Shared generation history is incomplete");
      const leaves =
        snapshot.selection.status === "ready"
          ? [snapshot.selection.generation]
          : snapshot.selection.generations;
      let backup = capture();
      if (source !== "local") {
        const selected = leaves.find((g) => g.generationId === source);
        if (!selected) throw new Error("Choose a current shared replacement");
        backup = candidate(snapshot, selected).backup;
      }
      const p: Replacement = {
        token: await newId(),
        connection: c,
        fingerprint: fingerprint(),
        previous: leaves.map((g) => g.id).sort(),
        source,
        publicationFingerprint: publicationFingerprint(snapshot),
        generationId: await newId(),
      };
      putProperty(db, "pendingReplacement", p);
      return {
        token: p.token,
        counts: Object.fromEntries(
          Object.entries(backup.data).map(([t, rows]) => [t, rows.length]),
        ),
      };
    });
  }
  async function publishReplacement(token: string, confirmed: boolean) {
    return run(async () => {
      requireNoRecordConflict();
      const p = property<Replacement>(db, "pendingReplacement");
      if (!p || p.token !== token || !confirmed)
        throw new Error("Confirm the shared replacement and recovery copy");
      if (property<string>(db, "googleAccount")) await inspectDiscovery(p.connection);
      const key = await keyFor(p.connection),
        snapshot = await downloadSnapshot(db, drive, crypto, key, p.connection);
      checkKnown(snapshot, p.connection);
      if (snapshot.selection.status === "incomplete")
        throw new Error("Shared generation history is incomplete");
      const leaves =
        snapshot.selection.status === "ready"
          ? [snapshot.selection.generation]
          : snapshot.selection.generations;
      if (
        canonical(leaves.map((g) => g.id).sort()) !== canonical(p.previous) ||
        publicationFingerprint(snapshot) !== p.publicationFingerprint ||
        fingerprint() !== p.fingerprint
      )
        throw new Error(
          "Local or shared data changed; preview the replacement again",
        );
      const selected =
        p.source === "local"
          ? null
          : leaves.find((g) => g.generationId === p.source);
      if (p.source !== "local" && !selected)
        throw new Error("Shared replacement source changed; preview again");
      const replacement = selected
        ? candidate(snapshot, selected).backup
        : capture();
      initializeGeneration(
        p.connection,
        { datasetId: p.connection.datasetId, generationId: p.generationId },
        replacement,
        p.previous,
        key,
        true,
      );
      return performSync();
    });
  }
  async function cancelSetup(token?: string) {
    return run(async () => {
      const enrollment = property<Enrollment>(db, "pendingEnrollment"),
        join = property<Join>(db, "pendingJoin"),
        replacement = property<Replacement>(db, "pendingReplacement");
      const s = replicaStatus(db);
      if (token === undefined && !s.enrolled) {
        await discardSetupPreviews();
      } else if (enrollment && enrollment.token === token && !s.enrolled) {
        await keys.deleteKey(enrollment.connection.datasetId);
        deleteProperty(db, "pendingEnrollment");
      } else if (join && join.token === token) {
        if (join.newKey && s.datasetId !== join.connection.datasetId)
          await keys.deleteKey(join.connection.datasetId);
        deleteProperty(db, "pendingJoin");
      } else if (replacement && replacement.token === token)
        deleteProperty(db, "pendingReplacement");
      else throw new Error("This setup preview is no longer available");
      if (!s.enrolled) {
        approval?.reset();
        deleteProperty(db, "googleAccount");
        setProgress(
          "not-connected",
          "Financial synchronization is not connected",
        );
      }
      return status();
    });
  }
  async function discardSetupPreviews() {
    const enrollment = property<Enrollment>(db, "pendingEnrollment"),
      join = property<Join>(db, "pendingJoin"),
      active = replicaStatus(db).datasetId;
    // Retain metadata until secure deletion succeeds, so interruption can retry cleanup.
    if (enrollment && enrollment.connection.datasetId !== active)
      await keys.deleteKey(enrollment.connection.datasetId);
    if (join?.newKey && join.connection.datasetId !== active)
      await keys.deleteKey(join.connection.datasetId);
    for (const name of [
      "pendingEnrollment",
      "pendingJoin",
      "pendingReplacement",
    ])
      deleteProperty(db, name);
  }
  async function restoreKey(secret: string) {
    return run(async () => {
      const c = connection();
      if (!c) throw new Error("Financial sync is not connected");
      const key = parseRecoverySecret(secret),
        expected = property<string>(db, "keyFingerprint");
      if (!expected || expected !== sha256(hex(key)))
        throw new Error("The recovery secret does not match this dataset");
      await keys.setKey(c.datasetId, key);
      resumeAutomaticSync();
      const s = replicaStatus(db);
      setProgress(
        s.blocked
          ? generationDecision(s.details)
            ? "replacement-required"
            : "conflict"
          : "pending",
        "Recovery secret restored in secure storage; retry synchronization",
      );
      return status();
    });
  }
  function exportRecovery(id: string) {
    const row = db
      .prepare("SELECT backup_json FROM sync_recoveries WHERE id=?")
      .get(id) as { backup_json: string } | undefined;
    if (!row) throw new Error("Recovery copy was not found");
    return validate(JSON.parse(row.backup_json));
  }
  return {
    authorizationFailed,
    pricingShareStatus,
    clearPricingShare,
    changePricingShare,
    status,
    connection,
    prepareEnrollment,
    startSync,
    discoverSync,
    setupSync,
    joinWithCode,
    revealSyncCode,
    rotateSyncCode,
    trashSyncHistory,
    previewDiscoveredJoin,
    deviceApproval,
    resetDeviceApproval: () => approval?.reset(),
    confirmEnrollment,
    previewJoin,
    confirmJoin,
    syncNow,
    syncAutomatically,
    setAutomaticSync,
    isAutomaticSyncGeneration: (generation: string) => property(db, "automaticSyncGeneration") === generation,
    pauseAutomaticSync,
    resumeAutomaticSync,
    resolution,
    resolve,
    prepareReplacement,
    publishReplacement,
    cancelSetup,
    restoreKey,
    exportRecovery,
    recoveryCopies: () => recoveryCopies(db),
  };
}
