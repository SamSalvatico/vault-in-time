import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@financial-life/data/node/db";
import {
  createBackup,
  validateBackup,
  previewRestore,
  restoreBackup,
} from "@financial-life/data/node/backups";
import { createCoordinator } from "../packages/sync/src/coordinator.ts";
import { createPricingKeySync } from "../packages/sync/src/pricing-key.ts";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";
import { blockReplica } from "../packages/sync/src/local.ts";
import { TemporarySyncError } from "../packages/sync/src/network.ts";
import { nodeCrypto } from "../packages/sync/src/node-crypto.ts";
import { createNodeDevicePairing } from "../packages/sync/src/node-device-pairing.ts";
import { replicaStatus } from "../packages/sync/src/local.ts";
import {
  createMetadata,
  saveManualTransaction,
} from "@financial-life/data/portable/records";
const config = { staleDays: 7, priceDateGapDays: 7 },
  fixture = JSON.parse(
    readFileSync("apps/mobile/src/native-fixture.json", "utf8"),
  ).backup;
class Cloud {
  sequence = 0;
  account = "google-owner";
  files = new Map<
    string,
    {
      id: string;
      name: string;
      parents: string[];
      mimeType: string;
      version: string;
      content: string;
      appProperties?: Record<string, string>;
      trashed?: boolean;
    }
  >();
  afterCreate: ((name: string) => void | Promise<void>) | null = null;
  afterFolder: (() => Promise<void>) | null = null;
  beforeMetadata: ((id: string) => void) | null = null;
  afterApproval: (() => void) | null = null;
  approvalWrites: string[] = [];
  approvals = new Map<string, { scope: string; requestId: string; index: boolean; content: string }>();
  pricingKeys = new Map<string, { scope: string; content: string }>();
  async listPricingKeys(scope: string) {
    return [...this.pricingKeys].flatMap(([id, record]) => record.scope === scope ? [id] : []);
  }
  async writePricingKey(id: string, scope: string, content: string) {
    this.pricingKeys.set(id, { scope, content });
  }
  async readPricingKey(id: string) {
    return this.pricingKeys.get(id)!.content;
  }
  async retirePricingKey(id: string, content: string) {
    this.pricingKeys.get(id)!.content = content;
  }
  async writeApproval(id: string, scope: string, requestId: string, index: boolean, content: string) {
    this.approvalWrites.push(id);
    const message = { scope, requestId, index, content };
    const before = this.approvals.get(id);
    if (before) assert.deepEqual(message, before);
    else this.approvals.set(id, message);
    this.afterApproval?.();
  }
  async listApprovals(scope: string, _since: number, requestId?: string) {
    return [...this.approvals].flatMap(([id, message]) =>
      message.scope === scope && (requestId ? requestId === message.requestId : message.index) ? [id] : []);
  }
  async readApproval(id: string) {
    return this.approvals.get(id)!.content;
  }
  async accountId() {
    return this.account;
  }
  async findFolders() {
    return [...this.files.values()].filter(
      (f) => f.mimeType === "application/vnd.google-apps.folder" && !f.trashed &&
        (f.name === "Financial Life" || f.appProperties?.financialLifeSync === "1"),
    );
  }
  async allocateId() {
    return "remote-" + ++this.sequence;
  }
  async createFolder(id: string, name: string, datasetId?: string, lineageId?: string) {
    if (!this.files.has(id))
      this.files.set(id, {
        id,
        name,
        parents: [],
        mimeType: "application/vnd.google-apps.folder",
        version: "1",
        content: "",
        ...(datasetId ? { appProperties: {
          financialLifeSync: "1", financialLifeDataset: datasetId,
          ...(lineageId ? { financialLifeLineage: lineageId } : {}),
        } } : {}),
      });
    await this.afterFolder?.();
  }
  async metadata(id: string) {
    this.beforeMetadata?.(id);
    const file = this.files.get(id);
    if (!file) throw new Error("Missing remote test folder");
    return file;
  }
  async archiveFolder(source: { folderId: string; datasetId: string }, targetId: string) {
    const folder = await this.metadata(source.folderId);
    assert.equal(folder.appProperties?.financialLifeDataset, source.datasetId);
    assert.ok(!folder.appProperties?.financialLifeArchivedFor || folder.appProperties.financialLifeArchivedFor === targetId);
    folder.name = "Archived history";
    folder.appProperties = { financialLifeDataset: source.datasetId, financialLifeArchivedFor: targetId };
  }
  async trashArchivedFolder(source: { folderId: string }, targetId: string) {
    const folder = await this.metadata(source.folderId);
    assert.equal(folder.appProperties?.financialLifeArchivedFor, targetId);
    folder.trashed = true;
  }
  async trashEmptyRotationFolder(sourceId: string, target: { folderId: string; datasetId: string }, lineageId: string) {
    assert.notEqual(sourceId, target.folderId);
    const folder = await this.metadata(target.folderId);
    assert.equal(folder.appProperties?.financialLifeDataset, target.datasetId);
    assert.equal(folder.appProperties?.financialLifeLineage, lineageId);
    assert.equal((await this.list(target.folderId)).length, 0);
    folder.trashed = true;
  }
  async createImmutable(
    id: string,
    folder: string,
    name: string,
    content: string,
  ) {
    const old = this.files.get(id);
    if (old) assert.equal(old.content, content);
    else
      this.files.set(id, {
        id,
        name,
        parents: [folder],
        mimeType: "application/octet-stream",
        version: "1",
        content,
      });
    await this.afterCreate?.(name);
  }
  async list(id: string) {
    return [...this.files.values()]
      .filter((f) => f.parents.includes(id))
      .map(({ content, ...f }) => f);
  }
  async read(id: string) {
    const file = this.files.get(id);
    if (!file) throw new Error("Missing remote test file");
    return file.content;
  }
  async readOptional(id: string) {
    return this.files.get(id)?.content ?? null;
  }
}
test("an exchange retains local edits when it observes the folder was archived before upload", async () => {
  const cloud = new Cloud(), owner = device(cloud, true);
  try {
    await owner.sync.setupSync();
    const { folderId } = owner.sync.connection()!;
    const before = await cloud.list(folderId);
    owner.db.prepare("UPDATE accounts SET institution=? WHERE id=?").run("Pending local edit", fixture.data.accounts[0].id);
    cloud.beforeMetadata = (id) => {
      if (id === folderId) cloud.files.get(id)!.appProperties!.financialLifeArchivedFor = "replacement";
    };
    await assert.rejects(() => owner.sync.syncNow(), /dataset is archived/i);
    assert.deepEqual(await cloud.list(folderId), before);
    assert.equal(createBackup(owner.db, config).data.accounts[0].institution, "Pending local edit");
  } finally { owner.db.close(); }
});

test("Sync code rotation resumes after interruption and devices reconnect while old history is retained", async () => {
  const cloud = new Cloud(), owner = device(cloud, true), other = device(cloud), waiting = device(cloud);
  try {
    await owner.sync.setupSync();
    const source = owner.sync.connection()!;
    const oldCode = await owner.sync.revealSyncCode();
    await other.sync.joinWithCode(oldCode.code);
    assert.deepEqual(await waiting.sync.discoverSync(), { action: "unlock" });
    owner.db.prepare("UPDATE accounts SET institution=? WHERE id=?").run("Pending local edit", fixture.data.accounts[0].id);
    const before = createBackup(owner.db, config).data;
    const oldFiles = await cloud.list(source.folderId);
    cloud.afterFolder = async () => { throw new Error("Drive interrupted"); };
    await assert.rejects(() => owner.sync.rotateSyncCode(), /Drive interrupted/);
    assert.equal(owner.sync.status().rotationPending, true);
    await assert.rejects(() => owner.sync.revealSyncCode(), /finish rotating/i);
    await assert.rejects(() => owner.sync.syncNow(), /resume sync code rotation/i);
    assert.deepEqual(createBackup(owner.db, config).data, before);
    assert.deepEqual(await cloud.list(source.folderId), oldFiles);
    assert.ok((await cloud.findFolders()).some((folder) => folder.id === source.folderId));
    cloud.afterFolder = null;
    const resumed = owner.restart();
    assert.equal((await resumed.rotateSyncCode()).phase, "up-to-date");
    const newCode = await resumed.revealSyncCode();
    assert.notEqual(newCode.code, oldCode.code);
    assert.deepEqual(resumed.status().archivedHistory, [source.folderId]);
    assert.equal((await cloud.metadata(source.folderId)).trashed, undefined);
    assert.equal((await cloud.findFolders()).length, 1);
    const preview = await other.sync.joinWithCode(newCode.code);
    assert.ok(preview.replacing);
    await other.sync.confirmJoin(preview.token, true);
    assert.deepEqual(createBackup(other.db, config).data, before);
    assert.deepEqual(await waiting.sync.joinWithCode(newCode.code), { replacing: false });
    assert.deepEqual(createBackup(waiting.db, config).data, before);
    await resumed.trashSyncHistory(source.folderId);
    assert.equal((await cloud.metadata(source.folderId)).trashed, true);
    assert.equal((await cloud.findFolders()).length, 1);
  } finally { owner.db.close(); other.db.close(); waiting.db.close(); }
});

test("a competing reservation only clears this device's empty rotation folder", async () => {
  const cloud = new Cloud(), owner = device(cloud, true);
  try {
    await owner.sync.setupSync();
    const source = owner.sync.connection()!;
    const competingId = await cloud.allocateId();
    cloud.afterFolder = async () => {
      cloud.afterFolder = null;
      await cloud.createFolder(competingId, "Financial Life", "competing-dataset");
    };
    await assert.rejects(() => owner.sync.rotateSyncCode(), /another sync folder/i);
    assert.deepEqual(owner.sync.connection(), source);
    assert.equal(owner.sync.status().rotationPending, undefined);
    assert.deepEqual((await cloud.findFolders()).map(({ id }) => id).sort(), [source.folderId, competingId].sort());
    assert.equal(owner.keys.keys.size, 1);
  } finally { owner.db.close(); }
});

test("Drive discovery waits for explicit setup and an empty device joins with the code", async () => {
  const cloud = new Cloud(), first = device(cloud, true), second = device(cloud);
  try {
    assert.deepEqual(await first.sync.discoverSync(), { action: "create" });
    assert.equal(first.sync.status().enrolled, false);
    assert.equal(cloud.files.size, 0);
    assert.equal((await first.sync.setupSync()).action, "synced");
    assert.deepEqual(await first.sync.discoverSync(), { action: "connected" });
    const { code } = await first.restart().revealSyncCode();
    assert.match(code, /^FL1-[0-9a-f]{64}$/);
    assert.deepEqual(await second.sync.discoverSync(), { action: "unlock" });
    assert.deepEqual(await second.sync.setupSync(), { action: "unlock" });
    await assert.rejects(() => second.sync.joinWithCode("FL1-" + "0".repeat(64)), /check the sync code/i);
    assert.equal(second.sync.status().enrolled, false);
    assert.deepEqual(await second.sync.joinWithCode(` ${code}\n`), { replacing: false });
    assert.equal(second.sync.status().enrolled, true);
    assert.deepEqual(await second.sync.revealSyncCode(), { code });
    assert.deepEqual(createBackup(second.db, config).data, createBackup(first.db, config).data);
  } finally { first.db.close(); second.db.close(); }
});

test("a previously discovered dataset cannot be replaced when it disappears from Drive", async () => {
  const cloud = new Cloud(), first = device(cloud, true), second = device(cloud, true);
  try {
    await first.sync.setupSync();
    assert.deepEqual(await second.sync.discoverSync(), { action: "unlock" });
    await second.sync.cancelSetup();
    cloud.files.clear();
    const restarted = second.restart();
    const before = createBackup(second.db, config).data;
    await assert.rejects(() => restarted.discoverSync(), /dataset is missing/i);
    await assert.rejects(() => restarted.setupSync(), /dataset is missing/i);
    assert.equal(cloud.files.size, 0);
    assert.deepEqual(createBackup(second.db, config).data, before);
  } finally { first.db.close(); second.db.close(); }
});

test("first setup joins instead when another device publishes before the final listing", async () => {
  const cloud = new Cloud(), first = device(cloud, true), second = device(cloud);
  try {
    const allocate = cloud.allocateId.bind(cloud);
    let setupStarted = false;
    cloud.allocateId = async () => {
      const id = await allocate();
      if (!setupStarted) {
        setupStarted = true;
        assert.equal((await first.sync.setupSync()).action, "synced");
      }
      return id;
    };
    assert.deepEqual(await second.sync.setupSync(), { action: "unlock" });
    assert.equal(second.sync.status().enrolled, false);
    assert.equal(second.keys.keys.size, 0);
    assert.equal((await cloud.findFolders()).length, 1);
    await second.sync.joinWithCode((await first.sync.revealSyncCode()).code);
    assert.equal(second.sync.status().enrolled, true);
  } finally { first.db.close(); second.db.close(); }
});

test("an interrupted first setup retries the same Drive dataset and Sync code", async () => {
  const cloud = new Cloud(), first = device(cloud, true);
  try {
    cloud.afterFolder = async () => { throw new Error("Drive connection interrupted"); };
    await assert.rejects(() => first.sync.setupSync(), /Drive connection interrupted/);
    assert.equal((await cloud.findFolders()).length, 1);
    const connection = first.sync.connection();
    const code = await first.sync.revealSyncCode();
    cloud.afterFolder = null;
    const restarted = first.restart();
    assert.equal((await restarted.setupSync()).action, "synced");
    assert.deepEqual(restarted.connection(), connection);
    assert.deepEqual(await restarted.revealSyncCode(), code);
    assert.equal((await cloud.findFolders()).length, 1);
    assert.equal(restarted.status().phase, "up-to-date");
  } finally { first.db.close(); }
});

test("a saved legacy code previews replacement and keeps a copy of the previous records", async () => {
  const cloud = new Cloud(), first = device(cloud, true), second = device(cloud, true);
  try {
    const enrollment = await first.sync.prepareEnrollment();
    await first.sync.confirmEnrollment(enrollment.token, true);
    assert.deepEqual(await first.sync.revealSyncCode(), { code: enrollment.secret });
    second.db.prepare("UPDATE accounts SET institution='Unsynced phone' WHERE id=?").run(fixture.data.accounts[0].id);
    const before = createBackup(second.db, config).data;
    const preview = await second.sync.joinWithCode(enrollment.secret);
    assert.equal(preview.replacing, true);
    if (!preview.replacing) throw new Error("Expected a replacement preview");
    assert.deepEqual(createBackup(second.db, config).data, before);
    await second.sync.confirmJoin(preview.token, true);
    assert.equal(second.sync.recoveryCopies().length, 1);
    assert.deepEqual(createBackup(second.db, config).data, createBackup(first.db, config).data);
  } finally { first.db.close(); second.db.close(); }
});

test("Sync now creates from either device only after separate recovery-secret retention", async () => {
  const cloud = new Cloud(), first = device(cloud, true);
  try {
    const before = createBackup(first.db, config).data;
    const result = await first.sync.startSync();
    assert.equal(result.action, "create");
    if (result.action !== "create") throw new Error("Expected creation");
    assert.equal(cloud.files.size, 0);
    await assert.rejects(
      () => first.sync.confirmEnrollment(result.token, false),
      /confirm.*recovery secret/i,
    );
    await assert.rejects(
      () => Reflect.apply(first.sync.confirmEnrollment, undefined, [result.token]),
      /confirm.*recovery secret/i,
    );
    await assert.rejects(
      () => first.sync.confirmEnrollment("stale-token", true),
      /enrollment preview changed/i,
    );
    assert.equal(cloud.files.size, 0);
    await first.sync.confirmEnrollment(result.token, true);
    assert.equal(first.sync.status().phase, "up-to-date");
    assert.deepEqual(createBackup(first.db, config).data, before);
    assert.equal((await first.restart().startSync()).action, "synced");
  } finally { first.db.close(); }
});
test("a new device discovers legacy desktop data without metadata transfer and confirms existing-record replacement", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true), phone = device(cloud, true);
  try {
    const enrolled = await desktop.sync.prepareEnrollment();
    await desktop.sync.confirmEnrollment(enrolled.token, true);
    const key = desktop.keys.keys.get(enrolled.connection.datasetId)!.slice();
    phone.db.prepare("UPDATE accounts SET institution='Unsynced phone' WHERE id=?").run(fixture.data.accounts[0].id);
    const before = createBackup(phone.db, config).data;
    assert.equal((await phone.sync.startSync()).action, "unlock");
    await assert.rejects(() => phone.sync.previewDiscoveredJoin("wrong"));
    assert.deepEqual(createBackup(phone.db, config).data, before);
    const preview = await phone.sync.previewDiscoveredJoin(enrolled.secret);
    assert.equal(preview.replacing, true);
    assert.equal(preview.counts.accounts, fixture.data.accounts.length);
    await assert.rejects(() => phone.sync.confirmJoin(preview.token, false));
    assert.deepEqual(createBackup(phone.db, config).data, before);
    await phone.sync.confirmJoin(preview.token, true);
    assert.deepEqual(createBackup(phone.db, config).data, createBackup(desktop.db, config).data);
    assert.equal(phone.sync.recoveryCopies().length, 1);
    assert.equal((await desktop.sync.startSync()).action, "synced");
    assert.equal(desktop.sync.connection()!.datasetId, enrolled.connection.datasetId);
    assert.deepEqual(desktop.keys.keys.get(enrolled.connection.datasetId), key);
  } finally { desktop.db.close(); phone.db.close(); }
});
test("an empty new device reports no local replacement before joining the discovered dataset", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true), phone = device(cloud);
  try {
    const p = await desktop.sync.prepareEnrollment();
    await desktop.sync.confirmEnrollment(p.token, true);
    const preview = await phone.sync.previewDiscoveredJoin(p.secret);
    assert.equal(preview.replacing, false);
    await phone.sync.confirmJoin(preview.token, true);
    assert.equal((await phone.restart().startSync()).action, "synced");
    const folders = await cloud.findFolders();
    assert.deepEqual(folders.map(({ id, name }) => ({ id, name })), [
      { id: p.connection.folderId, name: "Financial Life" },
    ]);
  } finally { desktop.db.close(); phone.db.close(); }
});
test("missing and duplicate datasets stop discovery without changing desktop records or its key", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true);
  try {
    const p = await desktop.sync.prepareEnrollment();
    await desktop.sync.confirmEnrollment(p.token, true);
    const before = createBackup(desktop.db, config).data, key = desktop.keys.keys.get(p.connection.datasetId)!.slice();
    const folder = cloud.files.get(p.connection.folderId)!;
    cloud.files.delete(folder.id);
    await assert.rejects(() => desktop.sync.startSync(), /missing|not found|cannot find/i);
    assert.deepEqual(createBackup(desktop.db, config).data, before);
    cloud.files.set(folder.id, folder);
    await cloud.createFolder("second-folder", "Financial Life", "other-dataset");
    await assert.rejects(() => desktop.sync.startSync(), /multiple|more than one/i);
    assert.deepEqual(createBackup(desktop.db, config).data, before);
    assert.deepEqual(desktop.keys.keys.get(p.connection.datasetId), key);
  } finally { desktop.db.close(); }
});
test("changing Google accounts after discovery or restart cannot publish or join a dataset", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true), phone = device(cloud, true);
  try {
    const result = await desktop.sync.startSync();
    if (result.action !== "create") throw new Error("Expected creation");
    cloud.account = "different-google-account";
    await assert.rejects(() => desktop.sync.confirmEnrollment(result.token, true), /Google account/i);
    assert.equal(cloud.files.size, 0);
    cloud.account = "google-owner";
    await desktop.sync.confirmEnrollment(result.token, true);
    const preview = await phone.sync.previewDiscoveredJoin(result.secret);
    const before = createBackup(phone.db, config).data;
    cloud.account = "different-google-account";
    await assert.rejects(() => phone.restart().confirmJoin(preview.token, true), /Google account/i);
    await assert.rejects(() => desktop.restart().startSync(), /Google account/i);
    assert.deepEqual(createBackup(phone.db, config).data, before);
  } finally { desktop.db.close(); phone.db.close(); }
});
test("a dataset published after creation preview prevents a second dataset from being created", async () => {
  const cloud = new Cloud(), left = device(cloud, true), right = device(cloud, true);
  try {
    const a = await left.sync.startSync(), b = await right.sync.startSync();
    if (a.action !== "create" || b.action !== "create") throw new Error("Expected creation previews");
    await left.sync.confirmEnrollment(a.token, true);
    await assert.rejects(() => right.sync.confirmEnrollment(b.token, true), /already|existing|changed|another/i);
    assert.equal(right.sync.status().enrolled, false);
    assert.equal((await cloud.findFolders()).length, 1);
    assert.equal((await right.sync.startSync()).action, "unlock");
  } finally { left.db.close(); right.db.close(); }
});
test("an account change cannot preview or commit a replacement generation", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true);
  try {
    const creation = await desktop.sync.startSync();
    if (creation.action !== "create") throw new Error("Expected creation");
    await desktop.sync.confirmEnrollment(creation.token, true);
    const replacement = await desktop.sync.prepareReplacement("local");
    const generation = desktop.sync.status().generationId;
    const before = createBackup(desktop.db, config).data;
    cloud.account = "different-google-account";
    await assert.rejects(() => desktop.sync.prepareReplacement("local"), /Google account/i);
    await assert.rejects(() => desktop.sync.publishReplacement(replacement.token, true), /Google account/i);
    assert.equal(desktop.sync.status().generationId, generation);
    assert.deepEqual(createBackup(desktop.db, config).data, before);
  } finally { desktop.db.close(); }
});
test("cancelled creation or unlock releases the unconnected Google account binding", async () => {
  const cloud = new Cloud(), first = device(cloud, true), second = device(cloud);
  try {
    const creation = await first.sync.startSync();
    if (creation.action !== "create") throw new Error("Expected creation");
    await first.sync.cancelSetup(creation.token);
    cloud.account = "other-owner";
    const retried = await first.sync.startSync();
    if (retried.action !== "create") throw new Error("Expected new account creation");
    await first.sync.confirmEnrollment(retried.token, true);
    assert.equal((await second.sync.startSync()).action, "unlock");
    await second.sync.cancelSetup();
    cloud.account = "another-owner";
    assert.equal((await second.sync.startSync()).action, "unlock");
    assert.equal(second.sync.status().enrolled, false);
    assert.equal(first.keys.keys.has(creation.connection.datasetId), false);
  } finally { first.db.close(); second.db.close(); }
});
test("joining and replacement retain Google account protection across replica reset", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true), phone = device(cloud);
  try {
    const creation = await desktop.sync.startSync();
    if (creation.action !== "create") throw new Error("Expected creation");
    await desktop.sync.confirmEnrollment(creation.token, true);
    await assert.rejects(() => desktop.sync.cancelSetup(), /setup preview/i);
    const preview = await phone.sync.previewDiscoveredJoin(creation.secret);
    await phone.sync.confirmJoin(preview.token, true);
    const before = createBackup(phone.db, config).data;
    cloud.account = "other-owner";
    await assert.rejects(() => phone.restart().startSync(), /Google account/i);
    cloud.account = "google-owner";
    const replacement = await desktop.sync.prepareReplacement("local");
    await desktop.sync.publishReplacement(replacement.token, true);
    cloud.account = "other-owner";
    await assert.rejects(() => desktop.restart().startSync(), /Google account/i);
    assert.deepEqual(createBackup(phone.db, config).data, before);
  } finally { desktop.db.close(); phone.db.close(); }
});
test("an interrupted unmarked legacy folder resumes with its original dataset and key", async () => {
  const cloud = new Cloud(), desktop = device(cloud, true);
  try {
    const p = await desktop.sync.prepareEnrollment();
    cloud.afterCreate = async () => { throw new Error("Interrupted initial upload"); };
    await assert.rejects(() => desktop.sync.confirmEnrollment(p.token, true), /Interrupted/);
    cloud.afterCreate = null;
    delete cloud.files.get(p.connection.folderId)!.appProperties;
    const originalKey = desktop.keys.keys.get(p.connection.datasetId)!.slice();
    assert.equal([...cloud.files.values()].some((f) => f.name.startsWith("generation-")), false);
    const retried = await desktop.restart().startSync();
    assert.equal(retried.action, "synced");
    assert.equal(desktop.sync.status().datasetId, p.connection.datasetId);
    assert.equal((await cloud.findFolders()).length, 1);
    assert.deepEqual(desktop.keys.keys.get(p.connection.datasetId), originalKey);
    assert.deepEqual(createBackup(desktop.db, config).data, validateBackup(fixture).data);
  } finally { desktop.db.close(); }
});
test("simultaneous creation reservations report ambiguity and retain both local datasets and keys", async () => {
  const cloud = new Cloud(), left = device(cloud, true), right = device(cloud, true);
  try {
    const a = await left.sync.startSync(), b = await right.sync.startSync();
    if (a.action !== "create" || b.action !== "create") throw new Error("Expected creation previews");
    let reservations = 0, release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    cloud.afterFolder = async () => { if (++reservations === 2) release(); await gate; };
    const results = await Promise.allSettled([
      left.sync.confirmEnrollment(a.token, true),
      right.sync.confirmEnrollment(b.token, true),
    ]);
    assert.deepEqual(results.map((r) => r.status), ["rejected", "rejected"]);
    assert.deepEqual(createBackup(left.db, config).data, validateBackup(fixture).data);
    assert.deepEqual(createBackup(right.db, config).data, validateBackup(fixture).data);
    assert.ok(left.keys.keys.get(a.connection.datasetId));
    assert.ok(right.keys.keys.get(b.connection.datasetId));
  } finally { left.db.close(); right.db.close(); }
});
class Vault {
  keys = new Map<string, Uint8Array>();
  afterSet: (() => void) | null = null;
  async getKey(id: string) {
    return this.keys.get(id) ?? null;
  }
  async setKey(id: string, key: Uint8Array) {
    this.keys.set(id, key.slice());
    this.afterSet?.();
  }
  async deleteKey(id: string) {
    this.keys.delete(id);
  }
}
function device(
  cloud: Cloud,
  populated = false,
  path = ":memory:",
  keys = new Vault(),
) {
  const db = openDatabase(path);
  if (populated) {
    const p = previewRestore(db, fixture, config);
    restoreBackup(db, fixture, config, p.token, "fixture");
  }
  const options = {
    db,
    crypto: nodeCrypto,
    drive: cloud,
    keys,
    backups: { createBackup, validateBackup },
    configuration: config,
    webClientId: "123-test.apps.googleusercontent.com",
    approval: { drive: cloud, createPairing: createNodeDevicePairing },
    pricingKeys: createPricingKeySync(cloud, nodeCrypto),
  };
  return {
    db,
    keys,
    sync: createCoordinator(options),
    restart: () => createCoordinator(options),
  };
}

test("enrolled devices exchange a shared key and keep their local key when the Drive account changes", async () => {
  const cloud = new Cloud(), owner = device(cloud, true), other = device(cloud);
  try {
    const local = createPricingSettings(owner.db), receiving = createPricingSettings(other.db);
    local.saveLocalKey("owner-test-key");
    await owner.sync.setupSync();
    const initial = owner.sync.pricingShareStatus();
    assert.ok(initial.revision);
    const revision = local.localKeyRevision();
    local.saveLocalKey("updated-owner-test-key");
    await assert.rejects(owner.sync.changePricingShare("publish", initial.revision, revision), { code: "pricing_share_changed" });
    await owner.sync.changePricingShare("publish", initial.revision, local.localKeyRevision());

    receiving.saveLocalKey("receiving-test-key");
    await other.sync.joinWithCode((await owner.sync.revealSyncCode()).code);
    assert.equal(receiving.selectedKey(), "receiving-test-key");
    receiving.use("shared");
    assert.equal(receiving.selectedKey(), "updated-owner-test-key");
    cloud.account = "different-account";
    await assert.rejects(other.sync.syncNow(), /Google account changed/);
    assert.equal(receiving.selectedKey(), null);
    receiving.use("local");
    assert.equal(receiving.selectedKey(), "receiving-test-key");
  } finally { owner.db.close(); other.db.close(); }
});
async function approvalDevices(populated = false) {
  const cloud = new Cloud(), connected = device(cloud, true), next = device(cloud, populated);
  const enrollment = await connected.sync.prepareEnrollment();
  await connected.sync.confirmEnrollment(enrollment.token, true);
  return { cloud, connected, next, enrollment };
}
type TestDevice = ReturnType<typeof device>;
async function compareCodes(connected: TestDevice, next: TestDevice, requestId: string) {
  await connected.sync.deviceApproval({ type: "inspect", requestId });
  for (let attempt = 0; attempt < 10; attempt++) {
    const a = await next.sync.deviceApproval({ type: "poll", requestId });
    const b = await connected.sync.deviceApproval({ type: "poll", requestId });
    if (a.phase === "compare" && b.phase === "compare") {
      assert.equal(a.code, b.code);
      return a.code;
    }
  }
  assert.fail("Both devices must show the same approval code");
}
async function finishApproval(connected: TestDevice, next: TestDevice, requestId: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await connected.sync.deviceApproval({ type: "poll", requestId });
    const reply = await next.sync.deviceApproval({ type: "poll", requestId });
    if (reply.phase === "complete" || reply.phase === "preview") return reply;
  }
  assert.fail("The approved device did not finish setup");
}
for (const firstConfirmation of ["connected", "new"] as const) {
  test(`device approval joins an empty device when ${firstConfirmation} confirms first`, async () => {
    const { cloud, connected, next, enrollment } = await approvalDevices();
    try {
      const request = await next.sync.deviceApproval({ type: "begin" });
      assert.equal(request.phase, "waiting");
      if (request.phase !== "waiting") throw new Error("Expected a request");
      const { requestId } = request;
      assert.deepEqual(await connected.sync.deviceApproval({ type: "list" }), {
        phase: "list", requests: [{ requestId, expiresAt: request.expiresAt }],
      });
      const code = await compareCodes(connected, next, requestId);
      const [first, second] = firstConfirmation === "connected" ? [connected, next] : [next, connected];
      await first.sync.deviceApproval({ type: "approve", requestId, code });
      for (let attempt = 0; attempt < 3; attempt++) {
        await connected.sync.deviceApproval({ type: "poll", requestId });
        await next.sync.deviceApproval({ type: "poll", requestId });
      }
      assert.equal(next.keys.keys.size, 0);
      assert.equal(next.sync.status().enrolled, false);
      await second.sync.deviceApproval({ type: "approve", requestId, code });
      assert.equal((await finishApproval(connected, next, requestId)).phase, "complete");
      assert.deepEqual(createBackup(next.db, config).data, createBackup(connected.db, config).data);
      assert.deepEqual(next.keys.keys.get(enrollment.connection.datasetId), connected.keys.keys.get(enrollment.connection.datasetId));
      assert.ok([...cloud.approvals.values()].every(({ content }) => !content.includes(enrollment.secret)));
      const writes = cloud.approvalWrites.length;
      await next.sync.deviceApproval({ type: "poll", requestId });
      assert.equal(cloud.approvalWrites.length, writes);
    } finally { connected.db.close(); next.db.close(); }
  });
}

test("device approval stages a replacement preview and rejects a local edit after preview", async () => {
  const { connected, next } = await approvalDevices(true);
  try {
    const request = await next.sync.deviceApproval({ type: "begin" });
    if (request.phase !== "waiting") throw new Error("Expected a request");
    const { requestId } = request, code = await compareCodes(connected, next, requestId);
    await connected.sync.deviceApproval({ type: "approve", requestId, code });
    await next.sync.deviceApproval({ type: "approve", requestId, code });
    const reply = await finishApproval(connected, next, requestId);
    assert.equal(reply.phase, "preview");
    if (reply.phase !== "preview") throw new Error("Expected a preview");
    assert.equal(reply.preview.replacing, true);
    assert.equal(next.sync.status().enrolled, false);
    next.db.prepare("UPDATE accounts SET institution='Local edit' WHERE id=?").run(fixture.data.accounts[0].id);
    const local = createBackup(next.db, config).data;
    await assert.rejects(() => next.sync.confirmJoin(reply.preview.token, true), /Local records changed/i);
    assert.deepEqual(createBackup(next.db, config).data, local);
    assert.deepEqual(next.sync.recoveryCopies(), []);
  } finally { connected.db.close(); next.db.close(); }
});

test("an approved device retains a recovery copy after confirming replacement", async () => {
  const { connected, next } = await approvalDevices(true);
  try {
    next.db.prepare("UPDATE accounts SET institution='Unshared edit' WHERE id=?").run(fixture.data.accounts[0].id);
    const before = createBackup(next.db, config).data;
    const request = await next.sync.deviceApproval({ type: "begin" });
    if (request.phase !== "waiting") throw new Error("Expected a request");
    const { requestId } = request, code = await compareCodes(connected, next, requestId);
    await connected.sync.deviceApproval({ type: "approve", requestId, code });
    await next.sync.deviceApproval({ type: "approve", requestId, code });
    const reply = await finishApproval(connected, next, requestId);
    if (reply.phase !== "preview") throw new Error("Expected a preview");
    assert.deepEqual(createBackup(next.db, config).data, before);
    await next.sync.confirmJoin(reply.preview.token, true);
    const [recovery] = next.sync.recoveryCopies();
    assert.ok(recovery);
    assert.deepEqual(next.sync.exportRecovery(recovery.id).data, before);
    assert.deepEqual(createBackup(next.db, config).data, createBackup(connected.db, config).data);
  } finally { connected.db.close(); next.db.close(); }
});

test("an account change while storing an approved key removes that key and preserves local records", async () => {
  const { cloud, connected, next } = await approvalDevices(true);
  try {
    const before = createBackup(next.db, config).data;
    const request = await next.sync.deviceApproval({ type: "begin" });
    if (request.phase !== "waiting") throw new Error("Expected a request");
    const { requestId } = request, code = await compareCodes(connected, next, requestId);
    await connected.sync.deviceApproval({ type: "approve", requestId, code });
    await next.sync.deviceApproval({ type: "approve", requestId, code });
    next.keys.afterSet = () => { cloud.account = "different-google-account"; };
    await assert.rejects(() => finishApproval(connected, next, requestId), /Google account/i);
    assert.equal(next.keys.keys.size, 0);
    assert.deepEqual(createBackup(next.db, config).data, before);
  } finally { connected.db.close(); next.db.close(); }
});

test("cancelling one device approval preserves records and isolates concurrent requests", async () => {
  const { cloud, connected, next } = await approvalDevices(true);
  const other = device(cloud);
  try {
    const cancelled = await next.sync.deviceApproval({ type: "begin" });
    const remaining = await other.sync.deviceApproval({ type: "begin" });
    if (cancelled.phase !== "waiting" || remaining.phase !== "waiting") throw new Error("Expected requests");
    const before = createBackup(next.db, config).data;
    await compareCodes(connected, next, cancelled.requestId);
    await next.sync.deviceApproval({ type: "cancel", requestId: cancelled.requestId });
    assert.equal((await connected.sync.deviceApproval({ type: "poll", requestId: cancelled.requestId })).phase, "cancelled");
    const listed = await connected.sync.deviceApproval({ type: "list" });
    assert.deepEqual(listed, { phase: "list", requests: [{ requestId: remaining.requestId, expiresAt: remaining.expiresAt }] });
    await compareCodes(connected, other, remaining.requestId);
    assert.equal(next.keys.keys.size, 0);
    assert.deepEqual(createBackup(next.db, config).data, before);
  } finally { connected.db.close(); next.db.close(); other.db.close(); }
});

test("an approval retry reuses its Drive message after the response is lost", async () => {
  const { cloud, connected, next } = await approvalDevices();
  try {
    cloud.afterApproval = () => { throw new TemporarySyncError("Approval response lost"); };
    await assert.rejects(() => next.sync.deviceApproval({ type: "begin" }), /response lost/i);
    cloud.afterApproval = null;
    const result = await next.sync.deviceApproval({ type: "begin" });
    assert.equal(result.phase, "waiting");
    assert.equal(cloud.approvals.size, 1);
    assert.equal(cloud.approvalWrites[0], cloud.approvalWrites[1]);
  } finally { connected.db.close(); next.db.close(); }
});

test("starting approval again after a permanent failure creates a fresh request", async () => {
  const { cloud, connected, next } = await approvalDevices();
  try {
    cloud.afterApproval = () => { throw new Error("Approval write rejected"); };
    await assert.rejects(() => next.sync.deviceApproval({ type: "begin" }), /write rejected/i);
    const failed = cloud.approvals.get(cloud.approvalWrites[0]!)!;
    cloud.afterApproval = null;
    const retry = await next.sync.deviceApproval({ type: "begin" });
    if (retry.phase !== "waiting") throw new Error("Expected a new request");
    assert.notEqual(retry.requestId, failed.requestId);
    await assert.rejects(() => next.sync.deviceApproval({ type: "poll", requestId: failed.requestId }), /no longer available/i);
  } finally { connected.db.close(); next.db.close(); }
});

test("an approval cannot continue after restart, expiry or a Google account change", async (t) => {
  const { cloud, connected, next } = await approvalDevices();
  try {
    const waiting = await next.sync.deviceApproval({ type: "begin" });
    if (waiting.phase !== "waiting") throw new Error("Expected a request");
    const { requestId, expiresAt } = waiting;
    const restarted = next.restart();
    await assert.rejects(() => restarted.deviceApproval({ type: "poll", requestId }), /no longer available/i);
    cloud.account = "different-google-account";
    await assert.rejects(() => next.sync.deviceApproval({ type: "poll", requestId }), /Google account/i);
    cloud.account = "google-owner";
    await assert.rejects(() => next.sync.deviceApproval({ type: "poll", requestId }), /no longer available/i);
    t.mock.timers.enable({ apis: ["Date"], now: expiresAt + 1 });
    await assert.rejects(() => connected.sync.deviceApproval({ type: "inspect", requestId }), /expired|no longer available/i);
    assert.equal(next.keys.keys.size, 0);
    assert.equal(next.sync.status().enrolled, false);
  } finally { connected.db.close(); next.db.close(); }
});
async function pair(cloud: Cloud) {
  const desktop = device(cloud, true),
    phone = device(cloud),
    p = await desktop.sync.prepareEnrollment();
  await desktop.sync.confirmEnrollment(p.token, true);
  const preview = await phone.sync.previewJoin(p.connection, p.secret);
  await phone.sync.confirmJoin(preview.token, true);
  return { desktop, phone, connection: p.connection, secret: p.secret };
}
test("the regular automatic sync schedule exchanges pending changes on an enabled, connected device", async () => {
  const cloud = new Cloud(), unconnected = device(cloud);
  const { desktop, phone } = await pair(cloud);
  let exchanges = 0;
  const exchange = (operation: typeof desktop.sync.syncNow) => {
    exchanges++;
    return operation();
  };
  try {
    assert.equal(unconnected.sync.status().automaticSync, true);
    await unconnected.sync.syncAutomatically(exchange);
    await desktop.sync.syncAutomatically(exchange);
    assert.equal(exchanges, 0);

    desktop.db.exec("INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('auto','Automatic','Bank','bank',1)");
    assert.equal(desktop.sync.status().canAutoSync, true);
    desktop.sync.setAutomaticSync(false);
    const restarted = desktop.restart();
    assert.equal(restarted.status().automaticSync, false);
    assert.equal(phone.sync.status().automaticSync, true);
    await restarted.syncAutomatically(exchange);
    assert.equal(exchanges, 0);
    assert.equal(restarted.status().pendingChanges, 1);

    restarted.setAutomaticSync(true);
    await assert.rejects(() => restarted.syncAutomatically(async () => { throw new TemporarySyncError("Offline"); }), /Offline/);
    assert.equal(restarted.status().canAutoSync, true);
    phone.db.exec("INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('remote-auto','Remote','Bank','bank',1)");
    await phone.sync.syncNow();
    await assert.rejects(() => restarted.syncAutomatically(async (operation) => {
      await operation();
      throw new TemporarySyncError("Could not finish verification");
    }), /finish verification/);
    assert.ok(desktop.db.prepare("SELECT id FROM accounts WHERE id='remote-auto'").get());
    assert.equal(restarted.status().pendingChanges + restarted.status().pendingUploads, 0);
    assert.equal(desktop.restart().status().canAutoSync, true);
    await restarted.syncAutomatically(exchange);
    assert.equal(exchanges, 1);
    assert.equal(restarted.status().canAutoSync, false);
    await phone.sync.syncNow();
    assert.ok(phone.db.prepare("SELECT id FROM accounts WHERE id='auto'").get());

    desktop.db.exec("DELETE FROM accounts WHERE id='auto'");
    await assert.rejects(() => restarted.syncAutomatically(async () => { throw new Error("Sign in again"); }), /Sign in again/);
    assert.equal(restarted.status().canAutoSync, false);
    assert.equal(restarted.status().pendingChanges, 1);
    await restarted.syncNow();
    await phone.sync.syncNow();
    assert.equal(phone.db.prepare("SELECT id FROM accounts WHERE id='auto'").get(), undefined);

    desktop.db.exec("INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('blocked','Blocked','Bank','bank',1)");
    blockReplica(desktop.db, "Conflict discovered", { kind: "records" }, []);
    await restarted.syncAutomatically(exchange);
    assert.equal(exchanges, 1);
  } finally { unconnected.db.close(); desktop.db.close(); phone.db.close(); }
});
test("an overdue opening receives remote-only changes when Automatic sync is enabled", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-01-01T10:00:00Z") });
  const { desktop, phone } = await pair(new Cloud());
  try {
    phone.db.exec("INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('remote-on-open','Remote','Bank','bank',1)");
    await phone.sync.syncNow();
    const received = () => desktop.db.prepare("SELECT id FROM accounts WHERE id='remote-on-open'").get();
    const exchange = (operation: typeof desktop.sync.syncNow) => operation();
    t.mock.timers.tick(30 * 60 * 1000);
    await desktop.sync.syncAutomatically(exchange, true);
    assert.equal(received(), undefined);

    t.mock.timers.tick(1);
    assert.equal(desktop.sync.status().canAutoSync, false);
    desktop.sync.setAutomaticSync(false);
    await desktop.sync.syncAutomatically(exchange, true);
    assert.equal(received(), undefined);
    desktop.sync.setAutomaticSync(true);

    await desktop.sync.syncAutomatically(exchange, true);
    assert.ok(received());
    assert.equal(desktop.sync.status().lastSyncAt, new Date().toISOString());
    assert.equal(desktop.sync.status().canAutoSyncOnOpen, false);
  } finally { desktop.db.close(); phone.db.close(); }
});

test("desktop-first enrollment confirms secret retention; existing phone records require a recovery copy", async () => {
  const cloud = new Cloud(),
    desktop = device(cloud, true),
    phone = device(cloud, true);
  try {
    const p = await desktop.sync.prepareEnrollment();
    assert.equal(cloud.files.size, 0);
    await assert.rejects(() =>
      desktop.sync.confirmEnrollment(p.token, false),
    );
    await desktop.sync.confirmEnrollment(p.token, true);
    const preview = await phone.sync.previewJoin(p.connection, p.secret);
    await assert.rejects(() => phone.sync.confirmJoin(preview.token, false));
    await phone.sync.confirmJoin(preview.token, true);
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
    assert.equal(phone.sync.recoveryCopies().length, 1);
    assert.equal(replicaStatus(phone.db).enrolled, true);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});
import { savePension, listPensions, pensionPreferences, setPensionPreference } from "@financial-life/data/portable/pensions";

test("pension snapshots and closures sync in both directions while inclusion stays local", async () => {
  const { desktop, phone } = await pair(new Cloud());
  try {
    const { id } = savePension(desktop.db, { kind: "fund", name: "Plan" });
    setPensionPreference(desktop.db, "overview", true);
    savePension(desktop.db, { kind: "save", id, snapshot: {
      date: "2025-04-01", value: "30", contributions: "20", withdrawals: "5",
    } });
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(pensionPreferences(phone.db).overview, false);
    assert.deepEqual(listPensions(phone.db), listPensions(desktop.db));
    savePension(phone.db, { kind: "close", id, date: "2025-04-02", finalWithdrawal: "30" });
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    assert.equal(listPensions(desktop.db)[0].snapshots[1].withdrawals, "35");
    assert.equal(pensionPreferences(desktop.db).overview, true);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});
test("independent offline edits converge with complete desktop-only evidence", async () => {
  const { desktop, phone } = await pair(new Cloud());
  try {
    desktop.db
      .prepare(
        "UPDATE accounts SET institution='Desktop institution' WHERE id=?",
      )
      .run(fixture.data.accounts[0].id);
    phone.db
      .prepare("UPDATE instruments SET name='Phone instrument' WHERE id=?")
      .run(fixture.data.instruments[0].id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
    assert.deepEqual(
      createBackup(phone.db, config).data.review_versions,
      fixture.data.review_versions,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});
test("concurrent edits block ordinary SQL after sync, preserve viewing, and require a fresh complete-record resolution", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const id = fixture.data.accounts[0].id;
    desktop.db
      .prepare("UPDATE accounts SET institution='Desktop' WHERE id=?")
      .run(id);
    phone.db
      .prepare("UPDATE accounts SET institution='Phone' WHERE id=?")
      .run(id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(replicaStatus(phone.db).blocked, true);
    assert.throws(
      () =>
        phone.db
          .prepare("UPDATE accounts SET institution='Blocked' WHERE id=?")
          .run(id),
      /read-only/,
    );
    const conflict = phone.sync.resolution();
    const version = conflict.conflicts.find(
      (c: any) => c.record.table === "accounts",
    )!.versions[0];
    const changes = [{ table: "accounts", key: [id], rows: version.rows }];
    await assert.rejects(() => phone.sync.resolve("stale", changes));
    await phone.sync.resolve(conflict.token, changes);
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    assert.equal(replicaStatus(desktop.db).blocked, false);
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("segmented enrollment publishes no usable generation until every initial batch exists", async () => {
  const cloud = new Cloud(),
    desktop = device(cloud, true),
    phone = device(cloud);
  try {
    for (const a of fixture.data.accounts.slice(0, 2))
      desktop.db
        .prepare("UPDATE accounts SET institution=? WHERE id=?")
        .run("€".repeat(400000), a.id);
    desktop.db
      .prepare(
        "INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('large-second','Large second',?,'bank',1)",
      )
      .run("€".repeat(400000));
    const p = await desktop.sync.prepareEnrollment();
    let failed = false;
    cloud.afterCreate = (name) => {
      if (name.startsWith("batch-") && !failed) {
        failed = true;
        throw new Error("interrupted initial publication");
      }
    };
    await assert.rejects(
      () => desktop.sync.confirmEnrollment(p.token, true),
      /interrupted initial/,
    );
    await assert.rejects(
      () => phone.sync.previewJoin(p.connection, p.secret),
      /incomplete|conflicted/,
    );
    assert.equal(replicaStatus(phone.db).enrolled, false);
    cloud.afterCreate = null;
    await desktop.sync.syncNow();
    assert.ok(
      [...cloud.files.values()].filter((f) => f.name.startsWith("batch-"))
        .length >= 2,
    );
    const preview = await phone.sync.previewJoin(p.connection, p.secret);
    await phone.sync.confirmJoin(preview.token, true);
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("a missing observed immutable file cannot report success or replace readable financial data", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const before = createBackup(phone.db, config).data;
    const file = [...cloud.files.values()].find((f) =>
      f.name.startsWith("batch-"),
    )!;
    cloud.files.delete(file.id);
    await assert.rejects(() => phone.sync.syncNow(), /missing|incomplete/);
    assert.deepEqual(createBackup(phone.db, config).data, before);
    assert.equal(phone.sync.status().phase, "failed");
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("concurrent resolutions require a new observed-frontier confirmation even when their financial values agree", async () => {
  const cloud = new Cloud(),
    { desktop, phone, secret } = await pair(cloud);
  try {
    const newcomer = device(cloud);
    const id = fixture.data.accounts[0].id;
    desktop.db
      .prepare("UPDATE accounts SET institution='Desktop choice' WHERE id=?")
      .run(id);
    phone.db
      .prepare("UPDATE accounts SET institution='Phone choice' WHERE id=?")
      .run(id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    for (const d of [desktop, phone]) {
      const r = d.sync.resolution(),
        c = r.conflicts.find((c) => c.record.table === "accounts")!;
      const rows = c.versions.find(
        (v) => v.rows?.[0].institution === "Desktop choice",
      )!.rows;
      await d.sync.resolve(r.token, [{ table: "accounts", key: [id], rows }]);
    }
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    assert.equal(replicaStatus(phone.db).blocked, true);
    assert.equal(replicaStatus(desktop.db).blocked, true);
    await assert.rejects(
      () => newcomer.sync.previewJoin(desktop.sync.connection(), secret),
      /unresolved/,
    );
    const r = desktop.sync.resolution();
    assert.equal(r.kind, "resolutions");
    await desktop.sync.resolve(r.token, []);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(replicaStatus(phone.db).blocked, false);
    const joining = await newcomer.sync.previewJoin(
      desktop.sync.connection(),
      secret,
    );
    await newcomer.sync.confirmJoin(joining.token, true);
    assert.equal(newcomer.sync.status().blocked, false);
    newcomer.db.close();
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("individually valid sales that oversell when combined remain blocked until a validated correction", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const a = createMetadata(desktop.db, "accounts", {
      name: "Overlap account",
      institution: "Example",
      kind: "broker",
      holdsCash: false,
    });
    const i = createMetadata(desktop.db, "instruments", {
      name: "Overlap instrument",
      assetType: "etf",
      exposure: "equity",
      quotation: "per-unit",
    });
    const input = {
      accountId: a.id,
      instrumentId: i.id,
      date: "2026-11-01",
      action: "buy" as const,
      quantity: "10",
      quote: "10",
      fee: "0",
      actualTotal: null,
      note: "",
      saveId: "overlap-buy",
    };
    saveManualTransaction(desktop.db, input);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    const sale = saveManualTransaction(desktop.db, {
      ...input,
      date: "2026-11-03",
      action: "sell",
      quantity: "6",
      saveId: "overlap-desktop-sale",
    });
    saveManualTransaction(phone.db, {
      ...input,
      date: "2026-11-04",
      action: "sell",
      quantity: "6",
      saveId: "overlap-phone-sale",
    });
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(phone.sync.resolution().kind, "invalid");
    await assert.rejects(() =>
      phone.sync.resolve(phone.sync.resolution().token, []),
    );
    assert.equal(replicaStatus(phone.db).blocked, true);
    await phone.sync.resolve(phone.sync.resolution().token, [
      { table: "transactions", key: [sale.id], rows: null },
    ]);
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    assert.equal(replicaStatus(desktop.db).blocked, false);
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("a replacement preview cannot discard shared edits published before confirmation", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const p = await desktop.sync.prepareReplacement("local"),
      before = createBackup(desktop.db, config).data;
    phone.db
      .prepare(
        "UPDATE accounts SET institution='Shared after preview' WHERE id=?",
      )
      .run(fixture.data.accounts[0].id);
    await phone.sync.syncNow();
    await assert.rejects(
      () => desktop.sync.publishReplacement(p.token, true),
      /changed|preview/,
    );
    assert.deepEqual(createBackup(desktop.db, config).data, before);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});
test("an uncertain immutable upload retries its retained bytes, and edits made during upload remain pending", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    let failed = false;
    desktop.db
      .prepare("UPDATE accounts SET institution='First' WHERE id=?")
      .run(fixture.data.accounts[0].id);
    cloud.afterCreate = (name) => {
      if (name.startsWith("batch-") && !failed) {
        failed = true;
        desktop.db
          .prepare("UPDATE instruments SET name='During upload' WHERE id=?")
          .run(fixture.data.instruments[0].id);
        throw new Error("lost upload response");
      }
    };
    await assert.rejects(() => desktop.sync.syncNow(), /lost upload response/);
    const count = cloud.files.size;
    cloud.afterCreate = null;
    await desktop.sync.syncNow();
    assert.ok(cloud.files.size >= count);
    await phone.sync.syncNow();
    assert.equal(
      createBackup(phone.db, config).data.instruments[0].name,
      "During upload",
    );
    assert.equal(replicaStatus(desktop.db).pendingUploads, 0);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});
test("manual JSON replacement requires an explicit new generation and preserves another device pending edits before rejoin", async () => {
  const cloud = new Cloud(),
    { desktop, phone, connection, secret } = await pair(cloud);
  try {
    phone.db
      .prepare(
        "UPDATE accounts SET institution='Unpublished phone edit' WHERE id=?",
      )
      .run(fixture.data.accounts[0].id);
    const p = previewRestore(desktop.db, fixture, config);
    restoreBackup(desktop.db, fixture, config, p.token, "manual-replace");
    await desktop.sync.syncNow();
    assert.equal(desktop.sync.status().phase, "replacement-required");
    const replacement = await desktop.sync.prepareReplacement("local");
    await desktop.sync.publishReplacement(replacement.token, true);
    await phone.sync.syncNow();
    assert.equal(phone.sync.status().phase, "replacement-required");
    assert.equal(
      createBackup(phone.db, config).data.accounts[0].institution,
      "Unpublished phone edit",
    );
    const join = await phone.sync.previewJoin(connection, secret);
    await phone.sync.confirmJoin(join.token, true);
    assert.equal(phone.sync.recoveryCopies().length, 1);
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("concurrent generation replacements remain blocked until an explicit successor cites both", async () => {
  const cloud = new Cloud(),
    { desktop, phone, connection, secret } = await pair(cloud);
  try {
    const a = await desktop.sync.prepareReplacement("local"),
      b = await phone.sync.prepareReplacement("local");
    let arrived = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    cloud.afterCreate = async (name) => {
      if (name.startsWith("batch-")) {
        if (++arrived === 2) release();
        await gate;
      }
    };
    await Promise.all([
      desktop.sync.publishReplacement(a.token, true),
      phone.sync.publishReplacement(b.token, true),
    ]);
    cloud.afterCreate = null;
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(desktop.sync.status().phase, "replacement-required");
    assert.equal(phone.sync.status().phase, "replacement-required");
    const resolved = await desktop.sync.prepareReplacement("local");
    await desktop.sync.publishReplacement(resolved.token, true);
    const join = await phone.sync.previewJoin(connection, secret);
    await phone.sync.confirmJoin(join.token, true);
    assert.equal(replicaStatus(phone.db).blocked, false);
    assert.deepEqual(
      createBackup(phone.db, config).data,
      createBackup(desktop.db, config).data,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("a real new observed frontier invalidates an open conflict resolution", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const id = fixture.data.accounts[0].id;
    desktop.db
      .prepare("UPDATE accounts SET institution='Desktop version' WHERE id=?")
      .run(id);
    phone.db
      .prepare("UPDATE accounts SET institution='Phone version' WHERE id=?")
      .run(id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    const old = phone.sync.resolution(),
      change = old.conflicts.find((c) => c.record.table === "accounts")!;
    desktop.db
      .prepare("UPDATE instruments SET name='New observed edit' WHERE id=?")
      .run(fixture.data.instruments[0].id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    const before = createBackup(phone.db, config).data;
    await assert.rejects(
      () =>
        phone.sync.resolve(old.token, [
          { ...change.record, rows: change.versions[0].rows },
        ]),
      /frontier changed/,
    );
    assert.deepEqual(createBackup(phone.db, config).data, before);
    assert.equal(replicaStatus(phone.db).blocked, true);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("unchanged immutable files use verified local ciphertext; changed remote content preserves active data", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    let reads = 0;
    const original = cloud.read.bind(cloud);
    cloud.read = async (id) => {
      reads++;
      return original(id);
    };
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(reads, 0);
    const before = createBackup(phone.db, config).data,
      file = [...cloud.files.values()].find((f) =>
        f.name.startsWith("batch-"),
      )!;
    file.content = "changed remote bytes";
    file.version = "2";
    await assert.rejects(
      () => phone.sync.syncNow(),
      /immutable|authentication|JSON/,
    );
    assert.ok(reads > 0);
    assert.deepEqual(createBackup(phone.db, config).data, before);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("connection metadata cannot silently fork a dataset into a copied Drive folder", async () => {
  const cloud = new Cloud(),
    { desktop, phone, connection, secret } = await pair(cloud),
    fresh = device(cloud);
  try {
    const folder = "copied-folder";
    await cloud.createFolder(folder, "Copied");
    for (const file of [...cloud.files.values()].filter((f) =>
      f.parents.includes(connection.folderId),
    ))
      cloud.files.set("copied-" + file.id, {
        ...file,
        id: "copied-" + file.id,
        parents: [folder],
      });
    await assert.rejects(
      () => fresh.sync.previewJoin({ ...connection, folderId: folder }, secret),
      /folder/,
    );
    assert.equal(replicaStatus(fresh.db).enrolled, false);
  } finally {
    desktop.db.close();
    phone.db.close();
    fresh.db.close();
  }
});

test("record conflict mode cannot be bypassed through joining another dataset or publishing a replacement", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud),
    other = device(cloud);
  try {
    const id = fixture.data.accounts[0].id;
    desktop.db
      .prepare("UPDATE accounts SET institution='Desktop conflict' WHERE id=?")
      .run(id);
    phone.db
      .prepare("UPDATE accounts SET institution='Phone conflict' WHERE id=?")
      .run(id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    const target = await other.sync.prepareEnrollment();
    await other.sync.confirmEnrollment(target.token, true);
    await assert.rejects(
      () => phone.sync.previewJoin(target.connection, target.secret),
      /Resolve.*conflict/,
    );
    await assert.rejects(
      () => phone.sync.prepareReplacement("local"),
      /Resolve.*conflict/,
    );
    assert.equal(replicaStatus(phone.db).blocked, true);
  } finally {
    desktop.db.close();
    phone.db.close();
    other.db.close();
  }
});

test("a network failure cannot disguise or bypass a pending generation decision", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const p = await desktop.sync.prepareReplacement("local");
    await desktop.sync.publishReplacement(p.token, true);
    await phone.sync.syncNow();
    cloud.list = async () => {
      throw new Error("offline");
    };
    await assert.rejects(() => phone.sync.syncNow(), /offline/);
    assert.equal(phone.sync.status().phase, "replacement-required");
    await assert.rejects(
      () => phone.sync.resolve(phone.sync.resolution().token, []),
      /generation|replacement/,
    );
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("cancelled setup publishes nothing and removes its unused key; secrets stay outside SQL", async () => {
  const cloud = new Cloud(),
    desktop = device(cloud, true);
  try {
    const p = await desktop.sync.prepareEnrollment();
    for (const row of desktop.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'sync_%'",
      )
      .all() as { name: string }[]) {
      const text = JSON.stringify(
        desktop.db.prepare("SELECT * FROM " + row.name).all(),
      );
      assert.ok(!text.includes(p.secret));
      assert.ok(!text.includes(p.secret.slice(4)));
    }
    await desktop.sync.cancelSetup(p.token);
    assert.equal(desktop.keys.keys.size, 0);
    assert.equal(cloud.files.size, 0);
    assert.equal(desktop.sync.status().phase, "not-connected");
  } finally {
    desktop.db.close();
  }
});

test("key recovery validates the retained fingerprint offline without changing financial data", async () => {
  const cloud = new Cloud(),
    { desktop, phone, secret } = await pair(cloud);
  try {
    const before = createBackup(phone.db, config).data;
    phone.keys.keys.clear();
    await assert.rejects(() => phone.sync.syncNow(), /missing its Sync code/);
    await assert.rejects(
      () => phone.sync.restoreKey("FL1-" + "0".repeat(64)),
      /does not match/,
    );
    cloud.list = async () => {
      throw new Error("offline");
    };
    await phone.sync.restoreKey(secret);
    assert.equal(phone.keys.keys.size, 1);
    assert.deepEqual(createBackup(phone.db, config).data, before);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("restart exposes an interrupted exchange as retryable instead of remaining stuck in syncing", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    desktop.db
      .prepare("UPDATE sync_properties SET value_json=? WHERE name=?")
      .run(
        JSON.stringify({
          phase: "syncing",
          message: "In progress",
          lastSyncAt: null,
          lastError: null,
        }),
        "progress",
      );
    const restarted = desktop.restart();
    assert.equal(restarted.status().phase, "pending");
    assert.match(restarted.status().message, /interrupted/);
    await restarted.syncNow();
    assert.equal(restarted.status().phase, "up-to-date");
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("repeated setup previews release unused keys, including after a coordinator restart", async () => {
  const cloud = new Cloud(),
    desktop = device(cloud, true),
    phone = device(cloud);
  try {
    const old = await desktop.sync.prepareEnrollment();
    const p = await desktop.restart().prepareEnrollment();
    assert.ok((await desktop.keys.getKey(old.connection.datasetId)) === null);
    assert.equal(desktop.keys.keys.size, 1);
    await desktop.sync.confirmEnrollment(p.token, true);
    await phone.sync.previewJoin(p.connection, p.secret);
    const second = await phone.restart().previewJoin(p.connection, p.secret);
    await phone.sync.cancelSetup(second.token);
    assert.equal(phone.keys.keys.size, 0);
    assert.equal(replicaStatus(phone.db).enrolled, false);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("an offline edit versus deletion keeps the last valid views until the whole-record choice is applied", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    desktop.db.exec(
      "INSERT INTO accounts(id,name,institution,kind,holds_cash) VALUES('disposable','Disposable','Original','bank',1)",
    );
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    desktop.db.exec("DELETE FROM accounts WHERE id='disposable'");
    phone.db.exec(
      "UPDATE accounts SET institution='Offline edit' WHERE id='disposable'",
    );
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    const conflict = phone.sync.resolution();
    const record = conflict.conflicts.find(
      (c) => c.record.table === "accounts" && c.record.key[0] === "disposable",
    )!;
    assert.ok(record.versions.some((v) => v.rows === null));
    assert.ok(
      record.versions.some((v) => v.rows?.[0].institution === "Offline edit"),
    );
    assert.equal(
      (
        phone.db
          .prepare("SELECT institution FROM accounts WHERE id='disposable'")
          .get() as { institution: string }
      ).institution,
      "Offline edit",
    );
    await phone.sync.resolve(conflict.token, [
      { table: "accounts", key: ["disposable"], rows: null },
    ]);
    await phone.sync.syncNow();
    await desktop.sync.syncNow();
    assert.equal(
      phone.db.prepare("SELECT * FROM accounts WHERE id='disposable'").get(),
      undefined,
    );
    assert.equal(
      desktop.db.prepare("SELECT * FROM accounts WHERE id='disposable'").get(),
      undefined,
    );
    assert.equal(desktop.sync.status().blocked, false);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

for (const boundary of ["batch-", "publication-"])
  test(`uncertain ${boundary} upload survives closing and reopening SQLite with exact retained bytes`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "financial-sync-restart-")),
      path = join(dir, "desktop.sqlite");
    const cloud = new Cloud(),
      desktop = device(cloud, true, path),
      phone = device(cloud);
    let reopened: ReturnType<typeof device> | undefined,
      closed = false;
    try {
      const p = await desktop.sync.prepareEnrollment();
      await desktop.sync.confirmEnrollment(p.token, true);
      const preview = await phone.sync.previewJoin(p.connection, p.secret);
      await phone.sync.confirmJoin(preview.token, true);
      desktop.db
        .prepare(
          "UPDATE accounts SET institution='Retained after restart' WHERE id=?",
        )
        .run(fixture.data.accounts[0].id);
      cloud.afterCreate = (name) => {
        if (name.startsWith(boundary)) throw new Error("uncertain response");
      };
      await assert.rejects(() => desktop.sync.syncNow(), /uncertain response/);
      const retained = [...cloud.files.values()]
        .filter((f) => f.name.startsWith(boundary))
        .map((f) => ({ id: f.id, content: f.content }));
      assert.ok(retained.length);
      desktop.db.close();
      closed = true;
      cloud.afterCreate = null;
      reopened = device(cloud, false, path, desktop.keys);
      await reopened.sync.syncNow();
      await phone.sync.syncNow();
      assert.equal(
        (
          phone.db
            .prepare("SELECT institution FROM accounts WHERE id=?")
            .get(fixture.data.accounts[0].id) as { institution: string }
        ).institution,
        "Retained after restart",
      );
      for (const f of retained)
        assert.equal(cloud.files.get(f.id)!.content, f.content);
      assert.equal(reopened.sync.status().phase, "up-to-date");
      const names = [...cloud.files.values()].map((f) => f.name);
      assert.equal(new Set(names).size, names.length);
    } finally {
      if (!closed) desktop.db.close();
      reopened?.db.close();
      phone.db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

test("a published frontier with a previously unseen missing parent cannot partially apply", async () => {
  const cloud = new Cloud(),
    { desktop, phone } = await pair(cloud);
  try {
    const before = createBackup(phone.db, config).data,
      known = new Set(cloud.files.keys());
    desktop.db
      .prepare("UPDATE accounts SET institution='Unseen edit' WHERE id=?")
      .run(fixture.data.accounts[0].id);
    await desktop.sync.syncNow();
    const missing = [...cloud.files.values()].find(
      (f) => !known.has(f.id) && f.name.startsWith("batch-"),
    )!;
    cloud.files.delete(missing.id);
    await assert.rejects(() => phone.sync.syncNow(), /incomplete|missing/);
    assert.deepEqual(createBackup(phone.db, config).data, before);
    assert.equal(phone.sync.status().phase, "failed");
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("a later generation cannot turn an unresolved record conflict into permission to replace data", async () => {
  const cloud = new Cloud(),
    { desktop, phone, connection, secret } = await pair(cloud),
    third = device(cloud);
  try {
    const join = await third.sync.previewJoin(connection, secret);
    await third.sync.confirmJoin(join.token, true);
    const id = fixture.data.accounts[0].id;
    desktop.db
      .prepare("UPDATE accounts SET institution='Desktop' WHERE id=?")
      .run(id);
    phone.db
      .prepare("UPDATE accounts SET institution='Phone' WHERE id=?")
      .run(id);
    await desktop.sync.syncNow();
    await phone.sync.syncNow();
    assert.equal(phone.sync.resolution().kind, "records");
    const p = await third.sync.prepareReplacement("local");
    await third.sync.publishReplacement(p.token, true);
    await phone.sync.syncNow();
    assert.equal(phone.sync.resolution().kind, "records");
    await assert.rejects(
      () => phone.sync.prepareReplacement("local"),
      /Resolve.*conflict/,
    );
    const conflict = phone.sync.resolution();
    const version = conflict.conflicts.find(
      (c) => c.record.table === "accounts",
    )!.versions[0];
    await phone.sync.resolve(conflict.token, [
      { table: "accounts", key: [id], rows: version.rows },
    ]);
    await phone.sync.syncNow();
    assert.equal(phone.sync.resolution().kind, "generation");
  } finally {
    desktop.db.close();
    phone.db.close();
    third.db.close();
  }
});

test("an unenrolled phone can recover only the matching preview connection for authorization before confirming a join", async () => {
  const cloud = new Cloud(),
    desktop = device(cloud, true),
    phone = device(cloud);
  try {
    const p = await desktop.sync.prepareEnrollment();
    await desktop.sync.confirmEnrollment(p.token, true);
    const preview = await phone.sync.previewJoin(p.connection, p.secret);
    assert.equal(phone.sync.connection(), undefined);
    assert.deepEqual(phone.restart().connection(preview.token), p.connection);
    assert.equal(phone.sync.connection("stale-preview"), undefined);
    await phone.sync.confirmJoin(preview.token, true);
    assert.deepEqual(phone.sync.connection(), p.connection);
    assert.equal(phone.sync.connection(preview.token), undefined);
  } finally {
    desktop.db.close();
    phone.db.close();
  }
});

test("both authorization preflights persist a safe failed status and preserve conflict precedence", async () => {
  const { createDesktopAuthorization } =
    await import("../apps/api/src/sync/authorization.ts");
  const { createMobileAuthorization } =
    await import("../apps/mobile/src/sync/authorization.ts");
  const { blockReplica } = await import("../packages/sync/src/local.ts");
  for (const platform of ["desktop", "android"]) {
    const { desktop, phone } = await pair(new Cloud());
    let unavailable = false;
    const preflight = async () => {
      if (unavailable) throw new Error("fictional-sensitive-error");
      return "fictional-access";
    };
    const onAccessFailure = () => desktop.sync.authorizationFailed();
    const auth =
      platform === "desktop"
        ? createDesktopAuthorization({
            configuration: () => ({
              clientId: "test",
              webClientId: "123-test.apps.googleusercontent.com",
            }),
            vault: {
              get: preflight,
              set: async () => {},
              delete: async () => {},
            },
            refresh: preflight,
            verify: async () => {},
            onAccessFailure,
          })
        : createMobileAuthorization({
            provider: {
              configure: () => {},
              signIn: async () => true,
              requestAccess: preflight,
              accessToken: preflight,
              signOut: async () => {},
            },
            verify: async () => {},
            onAccessFailure,
          });
    const exchange = () =>
      platform === "desktop"
        ? (auth as ReturnType<typeof createDesktopAuthorization>).withAccess(
            desktop.sync.syncNow,
          )
        : (auth as ReturnType<typeof createMobileAuthorization>).withAccess(
            "123-test.apps.googleusercontent.com",
            desktop.sync.syncNow,
          );
    try {
      await exchange();
      const success = desktop.sync.status().lastSyncAt;
      desktop.db
        .prepare(
          "UPDATE accounts SET institution='Pending preflight edit' WHERE id=?",
        )
        .run(fixture.data.accounts[0].id);
      const pending = desktop.sync.status().pendingChanges;
      unavailable = true;
      await assert.rejects(exchange);
      assert.equal(desktop.restart().status().phase, "failed");
      assert.equal(desktop.sync.status().lastSyncAt, success);
      assert.equal(desktop.sync.status().pendingChanges, pending);
      assert.ok(
        !JSON.stringify(desktop.sync.status()).includes(
          "fictional-sensitive-error",
        ),
      );
      blockReplica(
        desktop.db,
        "Test conflict",
        { kind: "records", conflicts: [] },
        desktop.sync.status().frontier,
      );
      await assert.rejects(exchange);
      assert.equal(desktop.restart().status().phase, "conflict");
    } finally {
      desktop.db.close();
      phone.db.close();
    }
  }
});

test("rejoining rejects loss of known publications before preview or confirmation", async () => {
  for (const afterPreview of [false, true]) {
    const cloud = new Cloud(),
      { desktop, phone, connection, secret } = await pair(cloud);
    try {
      desktop.db
        .prepare(
          "UPDATE accounts SET institution='Known latest record' WHERE id=?",
        )
        .run(fixture.data.accounts[0].id);
      await desktop.sync.syncNow();
      await phone.sync.syncNow();
      const before = createBackup(phone.db, config).data;
      const preview = afterPreview
        ? await phone.sync.previewJoin(connection, secret)
        : null;
      const publications = [...cloud.files.values()].filter((f) =>
        f.name.includes("publication"),
      );
      assert.ok(publications.length);
      cloud.files.delete(publications.at(-1)!.id);
      if (preview)
        await assert.rejects(
          () => phone.sync.confirmJoin(preview.token, true),
          /missing/,
        );
      else
        await assert.rejects(
          () => phone.sync.previewJoin(connection, secret),
          /missing/,
        );
      assert.deepEqual(createBackup(phone.db, config).data, before);
    } finally {
      desktop.db.close();
      phone.db.close();
    }
  }
});

test("a fresh join rejects a publication whose generation descriptor is missing", async () => {
  const cloud = new Cloud(),
    { desktop, phone, connection, secret } = await pair(cloud),
    fresh = device(cloud);
  try {
    const replacement = await desktop.sync.prepareReplacement("local");
    await desktop.sync.publishReplacement(replacement.token, true);
    desktop.db
      .prepare(
        "UPDATE accounts SET institution='New generation edit' WHERE id=?",
      )
      .run(fixture.data.accounts[0].id);
    await desktop.sync.syncNow();
    const descriptor = [...cloud.files.values()]
      .filter((f) => f.name.startsWith("generation-"))
      .at(-1)!;
    assert.ok(descriptor);
    cloud.files.delete(descriptor.id);
    await assert.rejects(
      () => fresh.sync.previewJoin(connection, secret),
      /missing|incomplete/,
    );
    assert.equal(fresh.sync.status().enrolled, false);
    assert.equal(createBackup(fresh.db, config).data.accounts.length, 0);
  } finally {
    desktop.db.close();
    phone.db.close();
    fresh.db.close();
  }
});

test('enrollment admission runs inside sync serialization before any key creation or reveal',async()=>{
 const cloud=new Cloud(),first=device(cloud,true);
 try {
  const before=createBackup(first.db,config).data;
  let checks=0;
  await assert.rejects(first.sync.startSync(async()=>{checks++;throw new Error('PIN admission rejected');}),/PIN admission rejected/);
  assert.equal(checks,1);assert.equal(cloud.files.size,0);assert.equal(first.keys.keys.size,0);
  assert.deepEqual(createBackup(first.db,config).data,before);
  const created=await first.sync.startSync(async()=>{checks++;});assert.equal(created.action,'create');
  await assert.rejects(first.sync.startSync(async()=>{throw new Error('Confirm retained secret');}),/Confirm retained secret/);
  assert.equal(cloud.files.size,0);
 } finally {first.db.close();}
});
