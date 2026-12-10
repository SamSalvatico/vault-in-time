import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { File } from 'expo-file-system';
import { openEncryptedDatabase } from './database-encryption';
import { openExpoDatabase } from '@financial-life/data/expo';
import { configureRandomUUID } from '@financial-life/data/portable/crypto';
import { createBackupService } from '@financial-life/data/portable/backups';
import { createPricingSettings } from '@financial-life/data/portable/pricing-settings';
import type { Database } from '@financial-life/data/database';
import type { BackupConfiguration } from '@financial-life/data/backups';
configureRandomUUID(Crypto.randomUUID);
const keyId = 'financial-life.android-database-key';
const keyOptions = { keychainService: 'app.vaultintime.companion.database' };
export function openLocalDatabase(name: string): Database {
  if (name === ':memory:') return openExpoDatabase(file => SQLite.openDatabaseSync(file, { useNewConnection: true }), name);
  const path = (file: string) => SQLite.defaultDatabaseDirectory.replace(/\/$/, '') + '/' + file;
  const fileAt = (file: string) => new File('file://' + path(file));
  const db = openExpoDatabase(() => openEncryptedDatabase(name, {
    open: file => SQLite.openDatabaseSync(file, { useNewConnection: true }),
    path,
    exists: file => fileAt(file).exists,
    remove: file => fileAt(file).delete(),
    getKey: () => SecureStore.getItem(keyId, keyOptions),
    putKey: key => SecureStore.setItem(keyId, key, keyOptions),
    generateKey: () => Array.from(
      Crypto.getRandomValues(new Uint8Array(32)),
      byte => byte.toString(16).padStart(2, '0'),
    ).join(''),
  }), name);
  const oldKeyId = 'financial-life-eodhd-key';
  try {
    const oldKey = SecureStore.getItem(oldKeyId);
    if (oldKey) {
      createPricingSettings(db).importLocalKey(oldKey);
      void SecureStore.deleteItemAsync(oldKeyId).catch(() => undefined);
    }
  } catch {
    // Keep the legacy entry for retry if secure storage is temporarily unavailable.
  }
  return db;
}
export const backups = createBackupService(() => openLocalDatabase(':memory:'), '0.1.0');
export function readConfiguration(db: Database): BackupConfiguration {
  // Settings are device-local; backup format 1 keeps destination configuration on restore.
  db.exec('CREATE TABLE IF NOT EXISTS mobile_configuration(singleton INTEGER PRIMARY KEY CHECK(singleton=1),stale_days INTEGER NOT NULL,price_gap INTEGER NOT NULL)');
  const row=db.prepare('SELECT stale_days AS staleDays,price_gap AS priceDateGapDays FROM mobile_configuration WHERE singleton=1').get() as BackupConfiguration|undefined;
  const pricing = createPricingSettings(db);
  pricing.initializeGap(row?.priceDateGapDays);
  return { staleDays: row?.staleDays ?? 7, priceDateGapDays: pricing.gap() };
}
export function saveConfiguration(db: Database, config: BackupConfiguration) {
  for (const value of Object.values(config)) if (!Number.isSafeInteger(value) || value < 0) throw new Error('Use nonnegative whole numbers for day settings.');
  db.prepare('INSERT INTO mobile_configuration VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET stale_days=excluded.stale_days,price_gap=excluded.price_gap').run(config.staleDays,config.priceDateGapDays);
}
export function today() { const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
