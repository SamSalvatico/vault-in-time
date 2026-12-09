import { DomainError } from "@financial-life/domain/contracts";
import type { Database } from "../database.ts";

const defaultGap = 7;
const maxKeyLength = 256;
type Source = "local" | "shared";
type Saved = { gap: number | null; localKey: string | null; source: "auto" | Source;
  sharedKey: string | null; localKeyRevision: number };

function invalid(message: string, messageKey: string) {
  return new DomainError(message, 422, [{ message, messageKey }]);
}

export function normalizePricingKey(raw: string): string {
  const key = raw.trim();
  if (!key || key.length > maxKeyLength || !/^[!-~]+$/.test(key))
    throw invalid("Enter a valid EODHD API key.", "pricingInvalidKey");
  return key;
}

export function parsePriceDateGap(raw: string): number {
  const days = Number(raw);
  if (!/^\d+$/.test(raw) || !validGap(days))
    throw invalid("Enter a nonnegative whole number of days.", "pricingInvalidSpacing");
  return days;
}

function validGap(days: unknown): days is number {
  return typeof days === "number" && Number.isSafeInteger(days) && days >= 0;
}

const stores = new WeakMap<Database, ReturnType<typeof openPricingSettings>>();
export function createPricingSettings(db: Database) {
  let settings = stores.get(db);
  if (!settings) {
    settings = openPricingSettings(db);
    stores.set(db, settings);
  }
  return settings;
}

function openPricingSettings(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS pricing_settings (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    price_gap INTEGER,
    local_key TEXT,
    local_key_revision INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'auto' CHECK (source IN ('auto', 'local', 'shared')),
    shared_key TEXT
  ) STRICT;
  INSERT OR IGNORE INTO pricing_settings(singleton) VALUES (1);`);

  const read = () => db.prepare(`SELECT price_gap AS gap, local_key AS localKey, local_key_revision AS localKeyRevision, source,
    shared_key AS sharedKey FROM pricing_settings WHERE singleton = 1`).get() as Saved;
  const effective = (saved: Saved): Source | null => {
    if (saved.localKey && saved.source !== "shared") return "local";
    if (saved.sharedKey && saved.source !== "local") return "shared";
    return null;
  };

  return {
    initializeGap(input?: number | string) {
      const gap = typeof input === "string" && /^\d+$/.test(input.trim()) ? Number(input) : input;
      db.prepare("UPDATE pricing_settings SET price_gap = ? WHERE singleton = 1 AND price_gap IS NULL")
        .run(validGap(gap) ? gap : defaultGap);
    },
    saveGap(days: number) {
      if (!validGap(days)) throw invalid("Enter a nonnegative whole number of days.", "pricingInvalidSpacing");
      db.prepare("UPDATE pricing_settings SET price_gap = ? WHERE singleton = 1").run(days);
    },
    saveLocalKey(raw: string) {
      db.prepare("UPDATE pricing_settings SET local_key = ?, local_key_revision = local_key_revision + 1, source = 'local' WHERE singleton = 1")
        .run(normalizePricingKey(raw));
    },
    importLocalKey(raw: string) {
      if (read().source !== "auto") return;
      db.prepare("UPDATE pricing_settings SET local_key = ?, local_key_revision = local_key_revision + 1, source = 'local' WHERE singleton = 1 AND source = 'auto'")
        .run(normalizePricingKey(raw));
    },
    removeLocalKey() {
      db.prepare(`UPDATE pricing_settings SET local_key = NULL, local_key_revision = local_key_revision + 1,
        source = CASE WHEN source = 'shared' THEN 'shared' ELSE 'local' END WHERE singleton = 1`).run();
    },
    use(source: Source) {
      const saved = read();
      if (!(source === "local" ? saved.localKey : saved.sharedKey))
        throw invalid("This EODHD API key is unavailable.", "pricingKeyUnavailable");
      db.prepare("UPDATE pricing_settings SET source = ? WHERE singleton = 1").run(source);
    },
    setSharedKey(key: string | null) {
      db.prepare("UPDATE pricing_settings SET shared_key = ? WHERE singleton = 1")
        .run(key === null ? null : normalizePricingKey(key));
    },
    localKey: () => read().localKey,
    localKeyRevision: () => read().localKeyRevision,
    gap: () => read().gap ?? defaultGap,
    selectedKey() {
      const saved = read();
      switch (effective(saved)) {
        case "local": return saved.localKey;
        case "shared": return saved.sharedKey;
        default: return null;
      }
    },
    status() {
      const saved = read(), source = effective(saved);
      return {
        configured: source !== null,
        source,
        localKeySaved: saved.localKey !== null,
        localKeyRevision: saved.localKeyRevision,
        sharedKeySaved: saved.sharedKey !== null,
        priceDateGapDays: saved.gap ?? defaultGap,
      };
    },
  };
}

export type PricingSettingsStatus = ReturnType<ReturnType<typeof createPricingSettings>["status"]>;
