import { sha256 } from "@financial-life/data/portable/crypto";
import { canonical, exact, identity, object, MAX_BYTES } from "./protocol.ts";
import type { Identity } from "./protocol.ts";
import { hex, unhex } from "./crypto.ts";
import type { CryptoAdapter } from "./crypto.ts";

export type Generation = Identity & {
  version: 1;
  kind: "generation";
  batchFormat: 2;
  folderId: string;
  previous: string[];
  initialHeads: string[];
  id: string;
};
export type Publication = Identity & {
  version: 1;
  kind: "publication";
  generation: string;
  heads: string[];
  resolution: boolean;
  author: string;
  id: string;
};
export type SyncDocument = Generation | Publication;
export type DocumentEnvelope = Identity & {
  version: 1;
  algorithm: "AES-256-GCM";
  kind: SyncDocument["kind"];
  id: string;
  nonce: string;
  ciphertext: string;
};
function ids(value: unknown): asserts value is string[] {
  if (
    !Array.isArray(value) ||
    value.length > 2048 ||
    new Set(value).size !== value.length ||
    value.some((v) => typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v))
  )
    throw new Error("Sync: invalid document references");
}
export function validateDocument(raw: unknown): SyncDocument {
  const d = object(raw);
  identity(d as Identity);
  if (d.version !== 1) throw new Error("Sync: unsupported document version");
  if (d.kind === "generation") {
    exact(d, [
      "version",
      "kind",
      "datasetId",
      "generationId",
      "batchFormat",
      "folderId",
      "previous",
      "initialHeads",
      "id",
    ]);
    if (d.batchFormat !== 2)
      throw new Error("Sync: unsupported financial batch format");
    if (
      typeof d.folderId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,200}$/.test(d.folderId)
    )
      throw new Error("Sync: invalid generation folder");
    ids(d.previous);
    ids(d.initialHeads);
  } else if (d.kind === "publication") {
    exact(d, [
      "version",
      "kind",
      "datasetId",
      "generationId",
      "generation",
      "heads",
      "resolution",
      "author",
      "id",
    ]);
    ids([d.generation]);
    ids(d.heads);
    if (typeof d.resolution !== "boolean")
      throw new Error("Sync: invalid resolution marker");
    if (typeof d.author !== "string" || !/^[a-f0-9]{32}$/.test(d.author))
      throw new Error("Sync: invalid publication author");
  } else throw new Error("Sync: unsupported document kind");
  const { id, ...body } = d;
  if (typeof id !== "string" || id !== sha256(canonical(body)))
    throw new Error("Sync: document identity differs");
  if (new TextEncoder().encode(canonical(d)).length > MAX_BYTES)
    throw new Error("Sync: document is too large");
  return JSON.parse(JSON.stringify(d)) as SyncDocument;
}
export function makeGeneration(
  id: Identity,
  previous: string[],
  initialHeads: string[],
  folderId: string,
): Generation {
  const body = {
    version: 1,
    kind: "generation",
    batchFormat: 2,
    folderId,
    datasetId: id.datasetId,
    generationId: id.generationId,
    previous: [...previous].sort(),
    initialHeads: [...initialHeads].sort(),
  };
  return validateDocument({
    ...body,
    id: sha256(canonical(body)),
  }) as Generation;
}
export function makePublication(
  id: Identity,
  generation: string,
  heads: string[],
  resolution: boolean,
  author: string,
): Publication {
  const body = {
    version: 1,
    kind: "publication",
    datasetId: id.datasetId,
    generationId: id.generationId,
    generation,
    heads: [...heads].sort(),
    resolution,
    author,
  };
  return validateDocument({
    ...body,
    id: sha256(canonical(body)),
  }) as Publication;
}
export async function sealDocument(
  crypto: CryptoAdapter,
  key: Uint8Array,
  raw: SyncDocument,
): Promise<DocumentEnvelope> {
  if (key.length !== 32) throw new Error("Sync: invalid encryption key");
  const d = validateDocument(raw),
    nonce = await crypto.randomBytes(12);
  if (nonce.length !== 12) throw new Error("Sync: invalid generated nonce");
  const header = {
    version: 1 as const,
    algorithm: "AES-256-GCM" as const,
    kind: d.kind,
    datasetId: d.datasetId,
    generationId: d.generationId,
    id: d.id,
    nonce: hex(nonce),
  };
  return {
    ...header,
    ciphertext: hex(
      await crypto.encrypt(
        key,
        nonce,
        new TextEncoder().encode(canonical(d)),
        new TextEncoder().encode(canonical(header)),
      ),
    ),
  };
}
export async function openDocument(
  crypto: CryptoAdapter,
  key: Uint8Array,
  raw: unknown,
  datasetId: string,
): Promise<SyncDocument> {
  const e = object(raw);
  exact(e, [
    "version",
    "algorithm",
    "kind",
    "datasetId",
    "generationId",
    "id",
    "nonce",
    "ciphertext",
  ]);
  identity(e as Identity);
  if (
    key.length !== 32 ||
    e.datasetId !== datasetId ||
    e.version !== 1 ||
    e.algorithm !== "AES-256-GCM" ||
    !["generation", "publication"].includes(e.kind)
  )
    throw new Error("Sync: invalid encrypted document");
  if (
    typeof e.nonce !== "string" ||
    e.nonce.length !== 24 ||
    typeof e.ciphertext !== "string" ||
    e.ciphertext.length < 32 ||
    e.ciphertext.length > 2 * (MAX_BYTES + 16)
  )
    throw new Error("Sync: invalid encrypted document size");
  ids([e.id]);
  const { ciphertext, ...header } = e;
  let plaintext: Uint8Array;
  try {
    plaintext = await crypto.decrypt(
      key,
      unhex(e.nonce),
      unhex(ciphertext),
      new TextEncoder().encode(canonical(header)),
    );
  } catch {
    throw new Error("Could not unlock the shared data. Check the Sync code and try again.");
  }
  const d = validateDocument(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext)),
  );
  if (
    d.id !== e.id ||
    d.kind !== e.kind ||
    d.datasetId !== e.datasetId ||
    d.generationId !== e.generationId
  )
    throw new Error("Sync: encrypted document identities disagree");
  return d;
}

export function selectGeneration(
  input: Generation[],
):
  | { status: "ready"; generation: Generation }
  | { status: "conflict"; generations: Generation[] }
  | { status: "incomplete"; missing: string[] } {
  if (input.length > 2048)
    throw new Error("Sync: too many generation descriptors");
  const documents = new Map<string, Generation>();
  for (const raw of input) {
    const g = validateDocument(raw);
    if (g.kind !== "generation") throw new Error("Sync: expected generation");
    documents.set(g.id, g);
  }
  const missing = [
    ...new Set(
      [...documents.values()].flatMap((g) =>
        g.previous.filter((id) => !documents.has(id)),
      ),
    ),
  ];
  if (missing.length || documents.size === 0)
    return { status: "incomplete", missing };
  const generations = [...documents.values()];
  if (new Set(generations.map((g) => g.datasetId)).size !== 1)
    throw new Error("Sync: mixed datasets");
  if (
    new Set(generations.map((g) => g.generationId)).size !== generations.length
  )
    return { status: "conflict", generations };
  const frontier = generations.filter(
    (g) => !generations.some((other) => other.previous.includes(g.id)),
  );
  return frontier.length === 1
    ? { status: "ready", generation: frontier[0] }
    : { status: "conflict", generations: frontier };
}
