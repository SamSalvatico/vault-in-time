import Database from "better-sqlite3";
import CipherDatabase from "better-sqlite3-multiple-ciphers";
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync,
  mkdtempSync, openSync, readSync, realpathSync, renameSync, rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { migrate } from "../migrate.ts";
export { migrate } from "../migrate.ts";

function secureFile(path: string, create: boolean) {
  try {
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const fd = openSync(path, create ? flags | constants.O_CREAT : flags, 0o600);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()))
        throw new Error("Expected a regular file owned by the current user with one link");
      if ((stat.mode & 0o7777) !== 0o600) fchmodSync(fd, 0o600);
      if (process.getuid && (fstatSync(fd).mode & 0o7777) !== 0o600)
        throw new Error("The file mode did not change to 0600");
    } finally { closeSync(fd); }
  } catch (error) {
    if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error(`Could not secure SQLite file ${path}. Check that your account owns the file and can set mode 0600.`, { cause: error });
  }
}

export function openDatabase(path: string): Database.Database {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    try { path = realpathSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    secureFile(path, true);
    for (const suffix of sidecars) secureFile(path + suffix, false);
  }
  const db = new Database(path);
  try {
    db.pragma("foreign_keys = ON");
    migrate(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

const sidecars = ["-journal", "-wal", "-shm"];
const sqliteHeader = Buffer.from("SQLite format 3\0");
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function canonicalPath(path: string) {
  try { return realpathSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return resolve(path);
  }
}

function hasSidecars(path: string) {
  return sidecars.some(suffix => lstatSync(path + suffix, { throwIfNoEntry: false }));
}

function databaseFormat(path: string): "new" | "plaintext" | "encrypted" | "incomplete" {
  let fd: number;
  try { fd = openSync(path, readFlags); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return hasSidecars(path) ? "incomplete" : "new";
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()))
      throw new Error("Expected a regular database file owned by the current user with one link");
    const header = Buffer.alloc(sqliteHeader.length);
    const bytes = readSync(fd, header);
    if (bytes === 0) return hasSidecars(path) ? "incomplete" : "new";
    return header.equals(sqliteHeader) ? "plaintext" : "encrypted";
  } finally { closeSync(fd); }
}

export function databaseRequiresKey(path: string): boolean {
  const format = databaseFormat(canonicalPath(path));
  return format === "encrypted" || format === "incomplete";
}

function openCipherDriver(path: string) {
  // The driver reads this option once when its native addon initializes.
  const previous = process.env.SQLITE_USE_URI;
  process.env.SQLITE_USE_URI = "1";
  try { return new CipherDatabase(path, { fileMustExist: true }); }
  finally {
    if (previous === undefined) delete process.env.SQLITE_USE_URI;
    else process.env.SQLITE_USE_URI = previous;
  }
}

function connectEncrypted(path: string, key: Buffer) {
  const db = openCipherDriver(path);
  try {
    db.pragma("cipher = chacha20");
    db.key(key);
    db.pragma("temp_store = MEMORY");
    db.pragma("foreign_keys = ON");
    migrate(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function flush(path: string, write: boolean) {
  const mode = write ? constants.O_RDWR : constants.O_RDONLY;
  const fd = openSync(path, mode | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function encryptPlaintext(path: string, key: Buffer) {
  const directory = mkdtempSync(join(dirname(path), ".vault-encryption-"));
  const staged = join(directory, "database.sqlite");
  try {
    secureFile(staged, true);
    const old = openCipherDriver(path);
    try {
      old.pragma("locking_mode = EXCLUSIVE");
      if (old.pragma("journal_mode = DELETE", { simple: true }) !== "delete")
        throw new Error("Could not checkpoint the old database before encryption.");
      old.transaction(() => {}).exclusive();
      old.pragma("temp_store = MEMORY");

      const destination = pathToFileURL(staged);
      destination.searchParams.set("cipher", "chacha20");
      destination.searchParams.set("key", key.toString("ascii"));
      try { old.prepare("VACUUM INTO ?").run(destination.href); }
      catch { throw new Error("Could not copy the database into encrypted storage. The existing database was retained."); }

      if (databaseFormat(staged) !== "encrypted")
        throw new Error("The new database was not encrypted. The existing database was retained.");
      const validated = connectEncrypted(staged, key);
      try {
        if (validated.pragma("integrity_check", { simple: true }) !== "ok")
          throw new Error("The encrypted copy failed validation. The existing database was retained.");
      } finally { validated.close(); }
      flush(staged, true);
    } finally { old.close(); }
    if (hasSidecars(path)) throw new Error("Old database sidecars could not be retired. The existing database was retained.");
    renameSync(staged, path);
    if (process.platform !== "win32") flush(dirname(path), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

export function openEncryptedDatabase(path: string, hexKey: string): CipherDatabase.Database {
  if (!/^[a-f0-9]{64}$/.test(hexKey))
    throw new Error("The desktop database encryption key is unavailable.");
  path = canonicalPath(path);
  const format = databaseFormat(path);
  if (format === "incomplete")
    throw new Error("The database file is incomplete. Existing files were retained.");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  secureFile(path, true);
  for (const suffix of sidecars) secureFile(path + suffix, false);
  const key = Buffer.from("raw:hex:" + hexKey, "ascii");
  try {
    if (format === "plaintext") encryptPlaintext(path, key);
    return connectEncrypted(path, key);
  } finally { key.fill(0); }
}
