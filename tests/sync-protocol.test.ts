import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDatabase } from "@financial-life/data/node/db";
import { validateBackup, checksum } from "@financial-life/data/node/backups";
import {
  makeBatch,
  validateBatch,
  changeFor,
  groupRecords,
} from "../packages/sync/src/protocol.ts";
import { reconcile } from "../packages/sync/src/merge.ts";
import {
  seal,
  unseal,
  parseRecoverySecret,
  formatRecoverySecret,
} from "../packages/sync/src/crypto.ts";
import { nodeCrypto } from "../packages/sync/src/node-crypto.ts";
const base = JSON.parse(
  readFileSync("apps/mobile/src/native-fixture.json", "utf8"),
).backup;
const identity = { datasetId: "test-dataset", generationId: "test-generation" };
const account = base.data.accounts[0],
  instrument = base.data.instruments[0];
const batch = (parents: string[], changes: any[]) =>
  makeBatch(identity, parents, changes);
const merge = (batches: any[]) =>
  reconcile(base, identity, batches, validateBackup);
test("product batches distinguish identical concurrent edits by actor and sequence while reading format 1", () => {
  const change = changeFor("accounts", [
    { ...account, name: "Identical concurrent edit" },
  ]);
  const a = makeBatch(identity, [], [change], {
    id: "a".repeat(32),
    sequence: 1,
  });
  const b = makeBatch(identity, [], [change], {
    id: "b".repeat(32),
    sequence: 1,
  });
  assert.equal(a.version, 2);
  assert.notEqual(a.id, b.id);
  assert.equal(merge([a, b]).status, "ready");
  assert.equal(validateBatch(batch([], [])).version, 1);
  assert.throws(() =>
    makeBatch(identity, [], [], { id: "a".repeat(32), sequence: 0 }),
  );
});
test("immutable content IDs validate and composite financial dates stay distinct", () => {
  const b = batch([], [changeFor("accounts", [{ ...account, name: "Phone" }])]);
  assert.deepEqual(validateBatch(b), b);
  assert.throws(() => validateBatch({ ...b, changes: [] }));
  assert.notDeepEqual(
    changeFor("prices", [
      { instrument_id: instrument.id, date: "2026-11-01", quote: "1" },
    ]).key,
    changeFor("prices", [
      { instrument_id: instrument.id, date: "2026-11-02", quote: "1" },
    ]).key,
  );
  assert.throws(() =>
    batch([], [{ table: "accounts", key: ["wrong"], rows: [account] }]),
  );
  assert.throws(() =>
    batch(
      [],
      [
        {
          ...changeFor("accounts", [account]),
          rows: [{ ...account, unknown: "future" }],
        },
      ],
    ),
  );
});
test("independent complete-record edits merge and preserve all desktop evidence", () => {
  const a = batch([], [changeFor("accounts", [{ ...account, name: "Phone" }])]);
  const b = batch(
    [],
    [changeFor("instruments", [{ ...instrument, name: "Desktop" }])],
  );
  const result = merge([a, b]);
  assert.equal(result.status, "ready");
  if (result.status === "ready") {
    assert.equal(result.backup.data.accounts[0].name, "Phone");
    assert.equal(result.backup.data.instruments[0].name, "Desktop");
    assert.deepEqual(
      result.backup.data.review_versions,
      base.data.review_versions,
    );
  }
  const unchanged = merge([]);
  assert.equal(unchanged.status, "ready");
  if (unchanged.status === "ready")
    assert.deepEqual(unchanged.backup.data, validateBackup(base).data);
});
test("concurrent edit/edit and edit/delete retain both versions; a resolution cites all parents", () => {
  const a = batch([], [changeFor("accounts", [{ ...account, name: "Phone" }])]),
    b = batch([], [changeFor("accounts", [{ ...account, name: "Desktop" }])]);
  const result = merge([a, b]);
  assert.equal(result.status, "conflict");
  if (result.status === "conflict")
    assert.equal(result.conflicts[0].versions.length, 2);
  const deletion = batch(
    [],
    [{ ...changeFor("accounts", [account]), rows: null }],
  );
  assert.equal(merge([a, deletion]).status, "conflict");
  const resolution = batch(
    [a.id, b.id],
    [changeFor("accounts", [{ ...account, name: "Resolved" }])],
  );
  assert.equal(merge([a, b, resolution]).status, "ready");
  const other = batch(
    [a.id, b.id],
    [changeFor("accounts", [{ ...account, name: "Other resolution" }])],
  );
  assert.equal(merge([a, b, resolution, other]).status, "conflict");
});
test("missing ancestry and cross-generation data cannot appear as a complete successful merge", () => {
  const parent = batch(
    [],
    [changeFor("accounts", [{ ...account, name: "Parent" }])],
  );
  const child = batch(
    [parent.id],
    [changeFor("accounts", [{ ...account, name: "Child" }])],
  );
  const result = merge([child]);
  assert.equal(result.status, "incomplete");
  if (result.status === "incomplete")
    assert.deepEqual(result.missing, [parent.id]);
  assert.throws(
    () => merge([makeBatch({ ...identity, generationId: "other" }, [], [])]),
    /generation/,
  );
  assert.deepEqual(merge([parent, child, child]), merge([child, parent]));
});
test("combined candidates still enforce dependency and transaction-history rules", () => {
  const deletion = batch(
    [],
    [{ ...changeFor("accounts", [account]), rows: null }],
  );
  assert.equal(merge([deletion]).status, "invalid");
  const transaction = base.data.transactions.find(
    (r: any) => r.action === "buy",
  );
  const sell = batch(
    [],
    [changeFor("transactions", [{ ...transaction, action: "sell" }])],
  );
  assert.equal(merge([sell]).status, "invalid");
  assert.equal(
    base.data.transactions.find((r: any) => r.id === transaction.id).action,
    "buy",
  );
});
test("duplicate review dependencies survive grouped record round trips", () => {
  const copy = structuredClone(base);
  copy.data.review_dependencies.push({ ...copy.data.review_dependencies[0] });
  copy.checksum = checksum(copy);
  const records = groupRecords(copy.data);
  const group = records.find(
    (c) =>
      c.table === "review_dependencies" &&
      c.key[0] === copy.data.review_dependencies[0].month &&
      c.key[1] === copy.data.review_dependencies[0].account_id &&
      c.key[2] === copy.data.review_dependencies[0].check_key,
  )!;
  assert.ok(group.rows!.length > 1);
  const result = reconcile(
    copy,
    identity,
    [batch([], [group])],
    validateBackup,
  );
  assert.equal(result.status, "ready");
  if (result.status === "ready")
    assert.equal(
      result.backup.data.review_dependencies.length,
      copy.data.review_dependencies.length,
    );
});
test("recovery keys and authenticated envelopes reject altered identities, wrong keys and truncated payloads", async () => {
  const key = new Uint8Array(32).fill(7),
    b = batch([], [changeFor("accounts", [account])]);
  assert.deepEqual(parseRecoverySecret(formatRecoverySecret(key)), key);
  assert.throws(() => parseRecoverySecret("password"));
  const envelope = await seal(nodeCrypto, key, b);
  assert.deepEqual(await unseal(nodeCrypto, key, envelope, identity), b);
  assert.ok(!JSON.stringify(envelope).includes(account.institution));
  for (const raw of [
    { ...envelope, datasetId: "other" },
    { ...envelope, batchId: "a".repeat(64) },
    { ...envelope, ciphertext: envelope.ciphertext.slice(0, -2) },
    { ...envelope, version: 2 },
  ])
    await assert.rejects(() => unseal(nodeCrypto, key, raw, identity));
  await assert.rejects(() =>
    unseal(nodeCrypto, new Uint8Array(32), envelope, identity),
  );
  assert.notEqual((await seal(nodeCrypto, key, b)).nonce, envelope.nonce);
});
test("Node AES256GCM adapter matches the standard zero-key vector", async () => {
  const bytes = await nodeCrypto.encrypt(
    new Uint8Array(32),
    new Uint8Array(12),
    new Uint8Array(16),
    new Uint8Array(),
  );
  assert.equal(
    Buffer.from(bytes).toString("hex"),
    "cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919",
  );
});
test("record descriptors match SQLite keys, with explicit review dependency collection identity", () => {
  const db = openDatabase(":memory:");
  try {
    for (const table of Object.keys(base.data)) {
      const key = (
        db.pragma("table_info(" + table + ")") as { name: string; pk: number }[]
      )
        .filter((c: any) => c.pk)
        .sort((a: any, b: any) => a.pk - b.pk)
        .map((c: any) => c.name);
      const row = base.data[table][0];
      if (key.length)
        assert.deepEqual(
          changeFor(table, [row]).key,
          key.map((k: string) => row[k]),
        );
    }
  } finally {
    db.close();
  }
});

test("batch creation projects identity fields from complete desktop and phone probe descriptors", () => {
  const descriptor = {
    ...identity,
    version: 1,
    secret: "must-not-enter-batch",
    webClientId: "web-client",
    folderId: "folder",
    replyId: "reply",
    challenge: "fictional",
  };
  const b = makeBatch(descriptor, [], []);
  assert.deepEqual(Object.keys(b).sort(), [
    "changes",
    "datasetId",
    "generationId",
    "id",
    "parents",
    "version",
  ]);
  assert.ok(!JSON.stringify(b).includes(descriptor.secret));
});

test("protocol limits use UTF8 bytes and validate deletion key formats before merging", () => {
  assert.throws(
    () =>
      batch(
        [],
        [changeFor("accounts", [{ ...account, name: "€".repeat(750000) }])],
      ),
    /MiB/,
  );
  for (const [table, key] of [
    ["accounts", [""]],
    ["prices", [instrument.id, "2026-02-30"]],
    ["cash_snapshots", [account.id, "not-a-date"]],
    ["allocation_configuration", ["1"]],
    ["allocation_configuration", [2]],
    ["monthly_reviews", ["2026-13"]],
    ["review_checks", ["2026-10", account.id, "unknown"]],
  ] as const) {
    assert.throws(() => batch([], [{ table, key: [...key], rows: null }]));
  }
});
