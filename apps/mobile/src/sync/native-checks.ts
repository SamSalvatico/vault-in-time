import { reviewPrices } from "@financial-life/data/portable/prices";
// Fictional integration checks. Loaded only by the separate .checks application.
import { createCoordinator } from "@financial-life/sync/coordinator";
import { createSecureKeys } from "@financial-life/sync/secure-keys";
import { replicaStatus } from "@financial-life/sync/local";
import { canonical } from "@financial-life/sync/protocol";
import { createMetadata, saveManualTransaction, saveOpeningPosition } from "@financial-life/data/portable/records";
import { holdingsAt, realizedProfitLoss } from "@financial-life/data/portable/reports";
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
  const keys = (device: string) => createSecureKeys({
    get: (id) => SecureStore.getItemAsync(`${device}-${id}`),
    set: async (id, value) => {
      const storageId = `${device}-${id}`;
      keyIds.add(storageId);
      await SecureStore.setItemAsync(storageId, value);
    },
    delete: (id) => SecureStore.deleteItemAsync(`${device}-${id}`),
  });
  const build = (db: ReturnType<typeof openLocalDatabase>, device: string) =>
    createCoordinator({
      db,
      crypto: nativeCrypto,
      drive,
      keys: keys(device),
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
    const desktop = build(left, "left"), phone = build(right, "right");
    equal(await desktop.discoverSync(), { action: "create" });
    equal(files.size, 0);
    equal((await desktop.setupSync()).action, "synced");
    const { code } = await desktop.revealSyncCode();
    if (!code.startsWith("FL1")) throw new Error("Unexpected native Sync code format");
    equal(await phone.discoverSync(), { action: "unlock" });
    const join = await phone.joinWithCode(code);
    if (join.replacing)
      throw new Error("Empty native phone requested replacement");
    equal(await phone.revealSyncCode(), { code });
    equal(backups.createBackup(right, config).data, {
      ...fixture.backup.data, pension_funds: [], pension_snapshots: [], opening_positions: [], broker_import_formats: [],
    });
    equal(
      holdingsAt(right, "2026-10-31", { includeCash: true }),
      fixture.report,
    );
    log(
      "PASS: Sync code connects an empty phone and preserves all portable tables and desktop report parity",
    );
    const id = fixture.backup.data.accounts[0].id;
    const stock = createMetadata(left, "instruments", {
      name: "Imported shares", assetType: "stock", exposure: "equity", quotation: "per-unit",
    });
    saveOpeningPosition(left, {
      accountId: id, instrumentId: stock.id, date: "2026-10-10",
      quantity: "10", remainingCost: "100", sourceReference: "Broker snapshot",
    });
    saveManualTransaction(left, {
      accountId: id, instrumentId: stock.id, date: "2026-10-20",
      action: "sell", quantity: "4", quote: "15", fee: "0", actualTotal: null,
    });
    await desktop.syncNow();
    await phone.syncNow();
    const filter = { includeCash: false, instrumentId: stock.id };
    const holding = holdingsAt(right, "2026-10-31", filter).holdings[0];
    equal(holding?.firstTrackedDate, "2026-10-10");
    equal(holding?.quantity, "6");
    equal(holding?.remainingCost, "60");
    equal(realizedProfitLoss(right, "2026-10-01", "2026-10-31", filter).total.profitLoss, "20");
    log("PASS: an opening position and later sale sync to the native client with the correct quantity and cost");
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
    const resumed = build(right, "right");
    equal(await resumed.revealSyncCode(), { code });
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
          code,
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
