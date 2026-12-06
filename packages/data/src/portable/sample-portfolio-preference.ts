import type { Database } from "../database.ts";

function initialize(db: Database) {
  // Device preferences are outside the financial backup and sync tables.
  db.exec(`CREATE TABLE IF NOT EXISTS sample_portfolio_preference (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
  ) STRICT`);
}

export function isSamplePortfolioEnabled(db: Database): boolean {
  initialize(db);
  const row = db.prepare("SELECT enabled FROM sample_portfolio_preference WHERE singleton = 1").get() as { enabled: number } | undefined;
  return row?.enabled !== 0;
}

export function setSamplePortfolioEnabled(db: Database, enabled: boolean) {
  initialize(db);
  db.prepare(`INSERT INTO sample_portfolio_preference VALUES (1, ?)
    ON CONFLICT (singleton) DO UPDATE SET enabled = excluded.enabled`).run(Number(enabled));
}
