CREATE TABLE opening_positions (
 account_id TEXT NOT NULL REFERENCES accounts(id),
 instrument_id TEXT NOT NULL REFERENCES instruments(id),
 date TEXT NOT NULL,
 quantity TEXT NOT NULL,
 remaining_cost TEXT NOT NULL,
 source_reference TEXT NOT NULL CHECK(length(trim(source_reference)) > 0),
 PRIMARY KEY(account_id, instrument_id)
) STRICT;

CREATE INDEX opening_positions_instrument ON opening_positions(instrument_id);

CREATE TRIGGER review_opening_positions_insert AFTER INSERT ON opening_positions BEGIN
 UPDATE review_checks SET needs_review=1 WHERE (month,account_id,check_key) IN (
  SELECT d.month,d.account_id,d.check_key FROM review_dependencies d
  WHERE d.source_kind='opening_positions' AND (
   ((d.scope_account IS NULL OR d.scope_account=NEW.account_id) AND
    (d.scope_instrument IS NULL OR d.scope_instrument=NEW.instrument_id) AND
    (d.to_date IS NULL OR NEW.date<=d.to_date))
  )
 );
END;

CREATE TRIGGER review_opening_positions_update AFTER UPDATE ON opening_positions BEGIN
 UPDATE review_checks SET needs_review=1 WHERE (month,account_id,check_key) IN (
  SELECT d.month,d.account_id,d.check_key FROM review_dependencies d
  WHERE d.source_kind='opening_positions' AND (
   ((d.scope_account IS NULL OR d.scope_account=OLD.account_id) AND
    (d.scope_instrument IS NULL OR d.scope_instrument=OLD.instrument_id) AND
    (d.to_date IS NULL OR OLD.date<=d.to_date)) OR
   ((d.scope_account IS NULL OR d.scope_account=NEW.account_id) AND
    (d.scope_instrument IS NULL OR d.scope_instrument=NEW.instrument_id) AND
    (d.to_date IS NULL OR NEW.date<=d.to_date))
  )
 );
END;

CREATE TRIGGER review_opening_positions_delete AFTER DELETE ON opening_positions BEGIN
 UPDATE review_checks SET needs_review=1 WHERE (month,account_id,check_key) IN (
  SELECT d.month,d.account_id,d.check_key FROM review_dependencies d
  WHERE d.source_kind='opening_positions' AND (
   ((d.scope_account IS NULL OR d.scope_account=OLD.account_id) AND
    (d.scope_instrument IS NULL OR d.scope_instrument=OLD.instrument_id) AND
    (d.to_date IS NULL OR OLD.date<=d.to_date))
  )
 );
END;
