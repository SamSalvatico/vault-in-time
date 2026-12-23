CREATE TABLE pension_funds (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL CHECK(length(trim(name)) > 0),
 provider TEXT NOT NULL,
 notes TEXT NOT NULL,
 closed_on TEXT
) STRICT;
CREATE TABLE pension_snapshots (
 fund_id TEXT NOT NULL REFERENCES pension_funds(id),
 date TEXT NOT NULL,
 contributions TEXT NOT NULL,
 value TEXT NOT NULL,
 withdrawals TEXT NOT NULL,
 PRIMARY KEY(fund_id,date)
) STRICT;
-- Local display options never enter the portable dataset.
CREATE TABLE pension_preferences (
 screen TEXT PRIMARY KEY CHECK(screen IN ('overview','reports')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
) STRICT;
