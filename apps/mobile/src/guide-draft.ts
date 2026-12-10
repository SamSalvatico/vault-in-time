import type { Database } from '@financial-life/data/database';
import { datasetGeneration } from '@financial-life/data/portable/backups';
import type { Account, CashSnapshot, Instrument, Quotation, TransactionInput } from '@financial-life/domain/contracts';
import { replicaStatus } from '@financial-life/sync/local';
import { property } from '@financial-life/sync/replica-support';
import type { Form } from './forms.ts';

export type GuideStep = 'account' | 'instrument' | 'cash' | 'purchase';
export type GuidePosition =
  | { step: GuideStep; target: 'records' | 'section' | 'record' | 'editor' }
  | { step: 'preview'; target: 'overview' | 'preview' };

export type GuideDraft = {
  id: string;
  generation: string;
  route: 'cash' | 'purchase';
  position?: GuidePosition;
  editor?: Form;
  account?: { id: string } | { create: Pick<Account, 'name' | 'institution' | 'kind' | 'holdsCash'> };
  instrument?: { id: string; quotation: Quotation } | { create: Pick<Instrument, 'name' | 'assetType' | 'exposure' | 'quotation'> };
  cash?: Pick<CashSnapshot, 'date' | 'balance'>;
  purchase?: Pick<TransactionInput, 'date' | 'quantity' | 'quote' | 'fee' | 'actualTotal'>;
};

export function initializeGuideDraft(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS mobile_guide_draft (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    id TEXT NOT NULL,
    generation TEXT NOT NULL,
    entries TEXT NOT NULL
  )`);
}

export function readGuideDraft(db: Database): GuideDraft | null {
  const row = db.prepare('SELECT id, generation, entries FROM mobile_guide_draft WHERE singleton = 1').get() as
    { id: string; generation: string; entries: string } | undefined;
  if (!row) return null;
  return { ...JSON.parse(row.entries), id: row.id, generation: row.generation };
}

export function guideDatasetGeneration(db: Database): string {
  const generation = datasetGeneration(db);
  const syncConfigured = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sync_properties' AND type = 'table'").get();
  // Routine sync changes the SQLite epoch without changing the shared generation.
  if (syncConfigured && property(db, 'instanceEpoch') === generation) {
    const state = replicaStatus(db);
    if (state.enrolled && state.datasetId && state.generationId) return JSON.stringify([state.datasetId, state.generationId]);
  }
  return generation;
}

export function isGuideDraftCurrent(db: Database, draft: GuideDraft): boolean {
  return draft.generation === datasetGeneration(db) || draft.generation === guideDatasetGeneration(db);
}

export function writeGuideDraft(db: Database, draft: GuideDraft): void {
  db.transaction(() => {
    const { id, generation, ...entries } = draft;
    if (!isGuideDraftCurrent(db, draft)) throw new Error('The dataset was replaced. Delete this draft to start again.');
    const result = db.prepare(`INSERT INTO mobile_guide_draft (singleton, id, generation, entries) VALUES (1, ?, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET entries = excluded.entries, generation = excluded.generation
      WHERE mobile_guide_draft.id = excluded.id AND mobile_guide_draft.generation IN (?, excluded.generation)`)
      .run(id, guideDatasetGeneration(db), JSON.stringify(entries), generation);
    if (!result.changes) throw new Error('Another guide draft is already open.');
  }).immediate();
}

export function bindGuideDraftToSharedDataset(db: Database): void {
  const draft = readGuideDraft(db);
  if (draft && draft.generation === datasetGeneration(db) && draft.generation !== guideDatasetGeneration(db)) {
    writeGuideDraft(db, draft);
  }
}

export function deleteGuideDraft(db: Database, id: string): boolean {
  return db.prepare('DELETE FROM mobile_guide_draft WHERE singleton = 1 AND id = ?').run(id).changes === 1;
}

export function canStartGuide(db: Database): boolean {
  return !db.prepare('SELECT 1 FROM cash_snapshots UNION ALL SELECT 1 FROM transactions LIMIT 1').get();
}

export function assertNoGuideDraft(db: Database): void {
  if (readGuideDraft(db)) throw new Error('Resolve the guide draft before replacing your portfolio.');
}
