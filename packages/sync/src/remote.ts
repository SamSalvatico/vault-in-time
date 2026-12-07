import type { Database } from "@financial-life/data/database";
import { canonical } from "./protocol.ts";
import type { Batch } from "./protocol.ts";
import { seal, unseal } from "./crypto.ts";
import type { CryptoAdapter } from "./crypto.ts";
import { openDocument, sealDocument, selectGeneration } from "./generations.ts";
import type { Generation, Publication, SyncDocument } from "./generations.ts";
import type { createDrive } from "./drive.ts";
import { MAX_FOLDER_FILES } from "./drive.ts";
import { queuedBatches, retainUpload, markUploaded } from "./local.ts";
import { causalClosure } from "./graph.ts";
import type { BatchWire, DocumentWire } from "./replica-store.ts";
export type Drive = Pick<
  ReturnType<typeof createDrive>,
  "allocateId" | "list" | "read" | "createFolder" | "createImmutable" | "findFolders" | "accountId"
> & Partial<Pick<ReturnType<typeof createDrive>, "metadata" | "archiveFolder" | "trashArchivedFolder" | "trashEmptyRotationFolder">>;
export type Connection = {
  version: 1;
  datasetId: string;
  folderId: string;
  webClientId: string;
};
export type Snapshot = {
  batches: BatchWire[];
  documents: DocumentWire[];
  selection: ReturnType<typeof selectGeneration>;
};
export async function downloadSnapshot(
  db: Database,
  drive: Drive,
  crypto: CryptoAdapter,
  key: Uint8Array,
  connection: Connection,
): Promise<Snapshot> {
  const files = await drive.list(connection.folderId);
  if (files.length > MAX_FOLDER_FILES)
    throw new Error("Sync folder exceeds the supported file limit");
  const batches: BatchWire[] = [],
    documents: DocumentWire[] = [],
    seen = new Map<string, string>();
  let bytes = 0;
  type Cached = {
    name: string;
    version: string | null;
    checksum: string | null;
    wire_json: string;
  };
  const fetched: {
    id: string;
    name: string;
    version: string | null;
    checksum: string | null;
    wire: string;
  }[] = [];
  for (const file of files) {
    const match =
      /^(batch|generation|publication)-([a-f0-9]{64})\.flsync$/.exec(file.name);
    if (!match)
      throw new Error("Sync folder contains an unsupported file format");
    const cached = db
      .prepare(
        "SELECT name,version,checksum,wire_json FROM sync_remote_files WHERE id=?",
      )
      .get(file.id) as Cached | undefined;
    const reusable =
      cached &&
      file.version !== undefined &&
      cached.version === file.version &&
      cached.name === file.name &&
      cached.checksum === (file.md5Checksum ?? null);
    const wire = reusable ? cached.wire_json : await drive.read(file.id);
    if (cached && cached.wire_json !== wire)
      throw new Error("Sync: observed immutable file bytes changed");
    if (!reusable)
      fetched.push({
        id: file.id,
        name: file.name,
        version: file.version ?? null,
        checksum: file.md5Checksum ?? null,
        wire,
      });
    bytes += new TextEncoder().encode(wire).length;
    if (bytes > 256 * 1024 * 1024)
      throw new Error("Sync history exceeds the supported download size");
    const raw = JSON.parse(wire);
    let id: string;
    if (match[1] === "batch") {
      const batch = await unseal(crypto, key, raw, {
        datasetId: connection.datasetId,
        generationId: raw.generationId,
      });
      if (batch.version !== 2)
        throw new Error("Sync financial dataset requires batch format 2");
      id = batch.id;
      batches.push({ batch, wire, remoteId: file.id });
    } else {
      const document = await openDocument(
        crypto,
        key,
        raw,
        connection.datasetId,
      );
      id = document.id;
      if (
        document.kind === "generation" &&
        document.folderId !== connection.folderId
      )
        throw new Error(
          "The encrypted dataset descriptor belongs to another Drive folder",
        );
      if (document.kind !== match[1])
        throw new Error("Sync document kind differs from its file name");
      documents.push({ document, wire, remoteId: file.id });
    }
    if (id !== match[2])
      throw new Error("Sync file identity differs from its encrypted content");
    const old = seen.get(id);
    if (old !== undefined && old !== wire)
      throw new Error("Sync: same identity has different immutable bytes");
    seen.set(id, wire);
  }
  const generations = new Map(
    documents.flatMap(({ document }) =>
      document.kind === "generation" ? [[document.id, document] as const] : [],
    ),
  );
  for (const { document } of documents)
    if (document.kind === "publication") {
      const generation = generations.get(document.generation);
      if (!generation)
        throw new Error(
          "Sync: publication generation descriptor is missing; retry the complete download",
        );
      if (
        document.datasetId !== generation.datasetId ||
        document.generationId !== generation.generationId
      )
        throw new Error("Sync: publication generation differs");
    }
  db.transaction(() => {
    for (const file of fetched)
      db.prepare(
        "INSERT INTO sync_remote_files(id,name,version,checksum,wire_json) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,version=excluded.version,checksum=excluded.checksum,wire_json=excluded.wire_json",
      ).run(file.id, file.name, file.version, file.checksum, file.wire);
  }).immediate();
  return {
    batches,
    documents,
    selection: selectGeneration(
      documents
        .filter((d) => d.document.kind === "generation")
        .map((d) => d.document as Generation),
    ),
  };
}
export function publishedBatches(
  snapshot: Snapshot,
  generation: Generation,
): BatchWire[] {
  const publications = snapshot.documents
    .map((d) => d.document)
    .filter(
      (d): d is Publication =>
        d.kind === "publication" && d.generation === generation.id,
    );
  for (const p of publications)
    if (
      p.datasetId !== generation.datasetId ||
      p.generationId !== generation.generationId
    )
      throw new Error("Sync: publication generation differs");
  const all = new Map(
    snapshot.batches
      .filter((b) => b.batch.generationId === generation.generationId)
      .map((b) => [b.batch.id, b.batch]),
  );
  const heads = [
    ...generation.initialHeads,
    ...publications.flatMap((p) => p.heads),
  ];
  const closure = new Set(causalClosure(heads, all).map((b) => b.id));
  for (const p of publications)
    if (
      p.resolution &&
      (p.heads.length !== 1 || all.get(p.heads[0])?.author !== p.author)
    )
      throw new Error("Sync: invalid resolution publication");
  return snapshot.batches.filter((b) => closure.has(b.batch.id));
}
export async function uploadPending(
  db: Database,
  drive: Drive,
  crypto: CryptoAdapter,
  key: Uint8Array,
  connection: Connection,
) {
  async function checkActiveFolder() {
    if (!drive.metadata) return;
    const folder = await drive.metadata(connection.folderId);
    if (folder.trashed || folder.appProperties?.financialLifeArchivedFor ||
        (folder.appProperties?.financialLifeDataset && folder.appProperties.financialLifeDataset !== connection.datasetId))
      throw new Error("This Drive dataset is archived or has changed. Local changes were retained.");
  }
  for (const item of queuedBatches(db)) {
    let wire = item.envelope,
      remoteId = item.remoteId;
    if (wire === null || remoteId === null) {
      wire = canonical(await seal(crypto, key, item.batch));
      remoteId = await drive.allocateId();
      retainUpload(db, item.batch.id, remoteId, wire);
    }
    await checkActiveFolder();
    await drive.createImmutable(
      remoteId,
      connection.folderId,
      "batch-" + item.batch.id + ".flsync",
      wire,
    );
    markUploaded(db, item.batch.id);
  }
  const documents = db
    .prepare(
      "SELECT id,body_json,remote_id,envelope_json FROM sync_documents WHERE uploaded=0 ORDER BY seq",
    )
    .all() as {
    id: string;
    body_json: string;
    remote_id: string | null;
    envelope_json: string | null;
  }[];
  for (const item of documents) {
    const document = JSON.parse(item.body_json) as SyncDocument;
    let wire = item.envelope_json,
      remoteId = item.remote_id;
    if (wire === null || remoteId === null) {
      wire = canonical(await sealDocument(crypto, key, document));
      remoteId = await drive.allocateId();
      const current = db
        .prepare(
          "SELECT envelope_json,remote_id FROM sync_documents WHERE id=?",
        )
        .get(item.id) as {
        envelope_json: string | null;
        remote_id: string | null;
      };
      if (current.envelope_json !== null && current.envelope_json !== wire)
        throw new Error("Sync document retry changed");
      db.prepare(
        "UPDATE sync_documents SET envelope_json=?,remote_id=? WHERE id=?",
      ).run(wire, remoteId, item.id);
    }
    await checkActiveFolder();
    await drive.createImmutable(
      remoteId,
      connection.folderId,
      document.kind + "-" + document.id + ".flsync",
      wire,
    );
    db.prepare("UPDATE sync_documents SET uploaded=1 WHERE id=?").run(item.id);
  }
}
