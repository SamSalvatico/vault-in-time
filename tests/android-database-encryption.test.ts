import assert from "node:assert/strict";
import { test } from "node:test";
import { openEncryptedDatabase } from "../apps/mobile/src/database-encryption.ts";

const legacy = "financial-life.sqlite";
const encrypted = legacy + ".encrypted";
const key = "ab".repeat(32);

test("an encrypted database without its install key is left untouched", () => {
  const unexpected = () => { throw new Error("storage was changed"); };
  assert.throws(() => openEncryptedDatabase(legacy, {
    exists: (name) => name === encrypted,
    open: unexpected,
    remove: unexpected,
    path: unexpected,
    getKey: () => null,
    putKey: unexpected,
    generateKey: unexpected,
  }), /database encryption key is unavailable/i);
});

test("plaintext records and sidecars remain if the committed encrypted copy cannot reopen", () => {
  const existing = new Set([legacy, legacy + "-wal", legacy + "-shm", legacy + "-journal"]);
  let opens = 0;
  let committed = false;
  const firstConnection = {
    closeSync() {},
    getFirstSync<T>(sql: string): T | null {
      if (sql === "PRAGMA cipher_version") return { cipher_version: "4" } as T;
      if (sql === "PRAGMA application_id") return { application_id: 0 } as T;
      if (sql === "PRAGMA legacy.user_version") return { user_version: 15 } as T;
      if (sql === "PRAGMA integrity_check") return { integrity_check: "ok" } as T;
      return null;
    },
    runSync() {},
    execSync(sql: string) { if (sql === "COMMIT") committed = true; },
  };
  assert.throws(() => openEncryptedDatabase(legacy, {
    exists: (name) => existing.has(name),
    open: (name) => {
      assert.equal(name, encrypted);
      if (++opens === 2) throw new Error("encrypted reopen failed");
      return firstConnection;
    },
    remove: (name) => { existing.delete(name); },
    path: (name) => name,
    getKey: () => key,
    putKey: () => { throw new Error("existing key was replaced"); },
    generateKey: () => { throw new Error("existing key was replaced"); },
  }), /encrypted reopen failed/);
  assert.equal(committed, true);
  assert.deepEqual([...existing], [legacy, legacy + "-wal", legacy + "-shm", legacy + "-journal"]);
});
