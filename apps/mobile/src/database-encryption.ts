type Connection = {
  execSync(sql: string): void;
  runSync(sql: string, ...parameters: string[]): unknown;
  getFirstSync<T>(sql: string): T | null;
  closeSync(): void;
};
type Storage<Db extends Connection> = {
  open(name: string): Db;
  path(name: string): string;
  exists(name: string): boolean;
  remove(name: string): void;
  getKey(): string | null;
  putKey(key: string): void;
  generateKey(): string;
};

const sidecars = ["-wal", "-shm", "-journal"];
const keyPattern = /^[a-f0-9]{64}$/;
const databaseMarker = 0x56495445;

function applicationId(db: Connection) {
  return db.getFirstSync<{ application_id: number }>("PRAGMA application_id")?.application_id;
}

function checkIntegrity(db: Connection) {
  if (db.getFirstSync<{ integrity_check: string }>("PRAGMA integrity_check")?.integrity_check !== "ok")
    throw new Error("The encrypted database failed its integrity check. Existing records were retained.");
}

export function openEncryptedDatabase<Db extends Connection>(name: string, storage: Storage<Db>): Db {
  const encrypted = name + ".encrypted";
  const encryptedSidecars = sidecars.some(suffix => storage.exists(encrypted + suffix));
  const hasEncrypted = storage.exists(encrypted);
  let key = storage.getKey();
  if (key === null && !hasEncrypted && !encryptedSidecars) {
    key = storage.generateKey();
    if (!keyPattern.test(key)) throw new Error("Could not generate the database encryption key.");
    storage.putKey(key);
    if (storage.getKey() !== key) throw new Error("Could not retain the database encryption key.");
  }
  if (key === null || !keyPattern.test(key))
    throw new Error("The database encryption key is unavailable. Existing records were retained.");
  if (!hasEncrypted && encryptedSidecars)
    throw new Error("Encrypted database files are incomplete. Existing records were retained.");

  function connect() {
    const db = storage.open(encrypted);
    try {
      if (!db.getFirstSync<{ cipher_version: string }>("PRAGMA cipher_version")?.cipher_version)
        throw new Error("This Android build does not support database encryption.");
      // SQLCipher PRAGMA assignments do not accept bound values. The key is fixed-width hex.
      try { db.execSync(`PRAGMA key = "x'${key}'"`); }
      catch { throw new Error("Could not set the database encryption key."); }
      db.execSync("PRAGMA temp_store = MEMORY");
      return db;
    } catch (error) {
      db.closeSync();
      throw error;
    }
  }

  const hasLegacy = storage.exists(name);
  const legacyFiles = [...sidecars.map(suffix => name + suffix), name];
  let db = connect();
  try {
    const marker = applicationId(db);
    if (marker === 0) {
      if (!hasLegacy && legacyFiles.some(file => storage.exists(file)))
        throw new Error("The old database file is missing. Existing records were retained.");
      if (db.getFirstSync("SELECT 1 FROM sqlite_schema LIMIT 1"))
        throw new Error("The encrypted database is missing its migration record. Existing records were retained.");

      db.execSync("PRAGMA synchronous = EXTRA");
      if (hasLegacy) db.runSync("ATTACH DATABASE ? AS legacy KEY ''", storage.path(name));
      // Commit the marker with the entire export so that a restart can distinguish a partial copy.
      db.execSync("BEGIN IMMEDIATE");
      if (hasLegacy) {
        const version = db.getFirstSync<{ user_version: number }>("PRAGMA legacy.user_version")?.user_version;
        if (version === undefined || !Number.isInteger(version) || version < 0 || version > 0x7fff_ffff)
          throw new Error("The old database schema version is invalid.");
        db.execSync("SELECT sqlcipher_export('main', 'legacy')");
        db.execSync(`PRAGMA main.user_version = ${version}`);
      }
      checkIntegrity(db);
      db.execSync(`PRAGMA main.application_id = ${databaseMarker}`);
      db.execSync("COMMIT");
      if (hasLegacy) db.execSync("DETACH DATABASE legacy");
    } else if (marker !== databaseMarker) {
      throw new Error("Could not identify the encrypted database. Existing records were retained.");
    }
  } catch (error) {
    db.closeSync();
    throw error;
  }

  if (!legacyFiles.some(file => storage.exists(file))) return db;
  db.closeSync();
  db = connect();
  try {
    if (applicationId(db) !== databaseMarker)
      throw new Error("Could not reopen the encrypted database. Existing records were retained.");
    checkIntegrity(db);
    for (const file of legacyFiles) if (storage.exists(file)) storage.remove(file);
    return db;
  } catch (error) {
    db.closeSync();
    throw error;
  }
}
