import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { validateBrokerFormatNotes, validateCustomBrokerFormat, validateStoredBrokerFormat } from "@financial-life/domain/broker-import";
import type { SavedBrokerFormat } from "@financial-life/domain/broker-import";
import { DomainError } from "@financial-life/domain/contracts";

type StoredFormat = { id: string; name: string; format: string };
type FormatInput = { name?: string; format?: unknown; notes?: unknown };

function readFormat(row: StoredFormat): SavedBrokerFormat {
  const { notes, ...format } = validateStoredBrokerFormat(JSON.parse(row.format));
  return { ...row, format, ...(notes ? { notes } : {}) };
}

export function listBrokerFormats(db: Database.Database): SavedBrokerFormat[] {
  return (db.prepare("SELECT id,name,format FROM broker_import_formats ORDER BY name,id").all() as StoredFormat[])
    .map(readFormat);
}

export function saveBrokerFormat(db: Database.Database, input: FormatInput, id?: string): SavedBrokerFormat {
  return db.transaction(() => {
    const current = id ? db.prepare("SELECT id,name,format FROM broker_import_formats WHERE id=?").get(id) as StoredFormat | undefined : undefined;
    if (id && !current) throw new DomainError("Import format not found", 404);
    const saved = current && readFormat(current);
    const name = input.name?.trim() ?? saved?.name;
    if (!name || name.length > 100) throw new DomainError("Enter an import format name of 1 to 100 characters", 422);
    const format = validateCustomBrokerFormat(input.format ?? saved?.format);
    const notes = input.notes === undefined ? saved?.notes : validateBrokerFormatNotes(input.notes);
    const stored = JSON.stringify(notes ? { ...format, notes } : format);
    const key = id ?? randomUUID();
    if (current) db.prepare("UPDATE broker_import_formats SET name=?,format=? WHERE id=?").run(name, stored, key);
    else db.prepare("INSERT INTO broker_import_formats(id,name,format) VALUES(?,?,?)").run(key, name, stored);
    return { id: key, name, format, ...(notes ? { notes } : {}) };
  }).immediate();
}

export function deleteBrokerFormat(db: Database.Database, id: string) {
  if (!db.prepare("DELETE FROM broker_import_formats WHERE id=?").run(id).changes)
    throw new DomainError("Import format not found", 404);
}
