import { reviewPrices } from "@financial-life/data/portable/prices";
// Fictional integration checks. Loaded only by the separate .checks application.
import { createCoordinator } from "@financial-life/sync/coordinator";
import { createSecureKeys } from "@financial-life/sync/secure-keys";
import { replicaStatus } from "@financial-life/sync/local";
import { canonical } from "@financial-life/sync/protocol";
import { holdingsAt } from "@financial-life/data/portable/reports";
import { nativeCrypto } from "../drive-crypto";
import { backups, openLocalDatabase } from "../storage";
import * as SecureStore from "expo-secure-store";
import fixture from "../native-fixture.json";
export async function nativeSyncChecks(log: (line: string) => void) {
  const config = { staleDays: 7, priceDateGapDays: 7 };
  const equal = (a: unknown, b: unknown) => {
    if (canonical(a) !== canonical(b))
      throw new Error("Native sync parity mismatch");
  };
  const files = new Map<
    string,
    {
      id: string;
      name: string;
      parents: string[];
      mimeType: string;
      version: string;
      content: string;
      appProperties?: Record<string, string>;
    }
  >();
  let sequence = 0;
  const drive = {
    accountId: async () => "fictional-native-account",
    findFolders: async () =>
      [...files.values()].filter(
        (f) => f.mimeType === "application/vnd.google-apps.folder",
      ),
    allocateId: async () => `native-${++sequence}`,
    createFolder: async (id: string, name: string, datasetId?: string) => {
      files.set(id, {
        id,
        name,
        parents: [],
        mimeType: "application/vnd.google-apps.folder",
        version: "1",
        content: "",
        ...(datasetId === undefined
          ? {}
          : {
              appProperties: {
                financialLifeSync: "1",
                financialLifeDataset: datasetId,
              },
            }),
      });
    },
    createImmutable: async (
      id: string,
      folder: string,
      name: string,
      content: string,
    ) => {
      const old = files.get(id);
      if (old) equal(old.content, content);
      else
        files.set(id, {
          id,
          name,
          parents: [folder],
          mimeType: "application/octet-stream",
          version: "1",
          content,
        });
    },
    list: async (folder: string) =>
      [...files.values()]
        .filter((f) => f.parents.includes(folder))
        .map(({ content, ...f }) => f),
    read: async (id: string) => {
      const f = files.get(id);
      if (!f) throw new Error("Missing fictional file");
      return f.content;
    },
  };
  const opened = [] as ReturnType<typeof openLocalDatabase>[];
  const keyIds = new Set<string>();
  const keys = createSecureKeys({
    get: (id) => SecureStore.getItemAsync(id),
    set: async (id, value) => {
      keyIds.add(id);
      await SecureStore.setItemAsync(id, value);
    },
    delete: (id) => SecureStore.deleteItemAsync(id),
  });
  const build = (db: ReturnType<typeof openLocalDatabase>) =>
    createCoordinator({
      db,
      crypto: nativeCrypto,
      drive,
      keys,
      backups,
      configuration: config,
      webClientId: "123-native.apps.googleusercontent.com",
    });
  try {
    const left = openLocalDatabase(`sync-native-left-${Date.now()}.sqlite`),
      rightName = `sync-native-right-${Date.now()}.sqlite`;
    let right = openLocalDatabase(rightName);
    opened.push(left, right);
    const p = backups.previewRestore(left, fixture.backup, config);
    backups.restoreBackup(left, fixture.backup, config, p.token, "fixture");
    const desktop = build(left),
      phone = build(right),
      enrollment = await desktop.startSync();
    if (enrollment.action !== "create")
      throw new Error("Native first sync did not start creation");
    await desktop.confirmEnrollment(enrollment.token, true);
    const discovered = await phone.startSync();
    if (discovered.action !== "unlock")
      throw new Error("Native phone did not discover the shared dataset");
    const join = await phone.previewDiscoveredJoin(enrollment.secret);
    if (join.replacing)
      throw new Error("Empty native phone requested replacement");
    await phone.confirmJoin(join.token, true);
    equal(backups.createBackup(right, config).data, fixture.backup.data);
    equal(
      holdingsAt(right, "2026-10-31", { includeCash: true }),
      fixture.report,
    );
    log(
      "PASS: encrypted sync on Expo SQLite preserves all portable tables and desktop report parity",
    );
    const id = fixture.backup.data.accounts[0].id;
    left
      .prepare("UPDATE accounts SET institution='Native desktop' WHERE id=?")
      .run(id);
    right
      .prepare("UPDATE accounts SET institution='Native phone' WHERE id=?")
      .run(id);
    await desktop.syncNow();
    await phone.syncNow();
    if (!replicaStatus(right).blocked)
      throw new Error("Native conflict did not persist");
    right.close();
    right = openLocalDatabase(rightName);
    opened[1] = right;
    const resumed = build(right);
    if (!resumed.status().blocked)
      throw new Error("Conflict lost on coordinator restart");
    const cached = fixture.backup.data.eodhd_results[0];
    equal(
      reviewPrices(right, cached.date, [cached.instrument_id]).rows[0].quote,
      cached.quote,
    );
    let rejected = false;
    try {
      right.prepare("UPDATE accounts SET name='Forbidden' WHERE id=?").run(id);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("Native ordinary write bypassed conflict");
    const conflict = resumed.resolution();
    await resumed.resolve(
      conflict.token,
      conflict.conflicts.map((c) => ({
        ...c.record,
        rows: c.versions[0].rows,
      })),
    );
    await resumed.syncNow();
    await desktop.syncNow();
    equal(
      backups.createBackup(right, config).data,
      backups.createBackup(left, config).data,
    );
    for (const db of [left, right])
      if (
        JSON.stringify(backups.createBackup(db, config)).includes(
          enrollment.secret,
        )
      )
        throw new Error("Secret entered native backup");
    log(
      "PASS: native persistent conflicts, SQL guards, complete-record resolution and secret-free backup",
    );
  } finally {
    for (const db of opened) db.close();
    for (const id of keyIds) await SecureStore.deleteItemAsync(id);
  }
}
