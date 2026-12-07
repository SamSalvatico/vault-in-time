import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { databaseRequiresKey, openDatabase, openEncryptedDatabase } from "../packages/data/src/node/db.ts";

const key = "a3".repeat(32);
const otherKey = "1b".repeat(32);

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "vault-desktop-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("a fresh desktop database requires its existing key across restarts", t => {
  const path = join(fixture(t), "financial-life.sqlite");
  assert.equal(databaseRequiresKey(path), false);
  const db = openEncryptedDatabase(path, key);
  db.exec("CREATE TABLE example (name TEXT); INSERT INTO example VALUES ('private fictional record')");
  db.close();

  assert.equal(databaseRequiresKey(path), true);
  assert.notEqual(readFileSync(path).subarray(0, 16).toString(), "SQLite format 3\0");
  assert.throws(() => openEncryptedDatabase(path, ""));
  assert.throws(() => openEncryptedDatabase(path, otherKey));
  assert.throws(() => openDatabase(path));

  const reopened = openEncryptedDatabase(path, key);
  try { assert.deepEqual(reopened.prepare("SELECT name FROM example").get(), { name: "private fictional record" }); }
  finally { reopened.close(); }
});

test("plaintext upgrade includes committed WAL data and replaces the database at the same path", t => {
  const directory = fixture(t);
  const source = join(directory, "old.sqlite");
  const path = join(directory, "financial-life.sqlite");
  const plaintext = openDatabase(source);
  try {
    plaintext.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0");
    plaintext.exec("CREATE TABLE example (name TEXT); INSERT INTO example VALUES ('current WAL record')");
    copyFileSync(source, path);
    copyFileSync(source + "-wal", path + "-wal");
  } finally { plaintext.close(); }
  assert.equal(databaseRequiresKey(path), false);

  const migrated = openEncryptedDatabase(path, key);
  try { assert.deepEqual(migrated.prepare("SELECT name FROM example").get(), { name: "current WAL record" }); }
  finally { migrated.close(); }
  assert.equal(databaseRequiresKey(path), true);
  assert.equal(existsSync(path + "-wal"), false);
  assert.equal(existsSync(path + "-shm"), false);
  assert.throws(() => openDatabase(path));
});

test("orphaned database sidecars block initialization without replacing their bytes", t => {
  const path = join(fixture(t), "financial-life.sqlite");
  writeFileSync(path + "-wal", "old sidecar");
  assert.equal(databaseRequiresKey(path), true);
  assert.throws(() => openEncryptedDatabase(path, key));
  assert.equal(readFileSync(path + "-wal", "utf8"), "old sidecar");
  assert.equal(existsSync(path), false);
});

test("a failed encrypted-copy validation retains the original database", t => {
  const path = join(fixture(t), "financial-life.sqlite");
  const plaintext = openDatabase(path);
  try { plaintext.exec("CREATE TABLE example (name TEXT); INSERT INTO example VALUES ('leave this intact'); PRAGMA user_version = 2147483647"); }
  finally { plaintext.close(); }
  const before = readFileSync(path);

  assert.throws(() => openEncryptedDatabase(path, key), /newer schema/);
  assert.equal(databaseRequiresKey(path), false);
  assert.deepEqual(readFileSync(path), before);
});
