import {
  canonical,
  exact,
  object,
  identity,
  validateBatch,
  MAX_BYTES,
} from "./protocol.ts";
import type { Batch, Identity } from "./protocol.ts";
export interface CryptoAdapter {
  randomBytes(length: number): Promise<Uint8Array>;
  encrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    plaintext: Uint8Array,
    aad: Uint8Array,
  ): Promise<Uint8Array>;
  decrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    ciphertext: Uint8Array,
    aad: Uint8Array,
  ): Promise<Uint8Array>;
}
export type Envelope = Identity & {
  version: 1;
  algorithm: "AES-256-GCM";
  batchId: string;
  nonce: string;
  ciphertext: string;
};
export const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export function unhex(value: unknown): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length % 2 ||
    !/^[a-f0-9]*$/.test(value)
  )
    throw new Error("Sync: invalid binary encoding");
  return Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
}
export function formatRecoverySecret(key: Uint8Array): string {
  if (key.length !== 32)
    throw new Error("Sync: recovery key must have 32 bytes");
  return "FL1-" + hex(key);
}
export function parseRecoverySecret(value: string): Uint8Array {
  if (!/^FL1-[a-f0-9]{64}$/.test(value))
    throw new Error("Enter the complete Sync code.");
  return unhex(value.slice(4));
}
export async function seal(
  crypto: CryptoAdapter,
  key: Uint8Array,
  raw: Batch,
): Promise<Envelope> {
  if (key.length !== 32) throw new Error("Sync: invalid encryption key");
  const b = validateBatch(raw),
    nonce = await crypto.randomBytes(12);
  if (nonce.length !== 12) throw new Error("Sync: invalid generated nonce");
  const header = {
    version: 1 as const,
    algorithm: "AES-256-GCM" as const,
    datasetId: b.datasetId,
    generationId: b.generationId,
    batchId: b.id,
    nonce: hex(nonce),
  };
  const ciphertext = await crypto.encrypt(
    key,
    nonce,
    new TextEncoder().encode(canonical(b)),
    new TextEncoder().encode(canonical(header)),
  );
  return { ...header, ciphertext: hex(ciphertext) };
}
export async function unseal(
  crypto: CryptoAdapter,
  key: Uint8Array,
  raw: unknown,
  expected: Identity,
): Promise<Batch> {
  const e = object(raw);
  exact(e, [
    "version",
    "algorithm",
    "datasetId",
    "generationId",
    "batchId",
    "nonce",
    "ciphertext",
  ]);
  identity(e as Identity);
  if (e.version !== 1 || e.algorithm !== "AES-256-GCM")
    throw new Error("Sync: unsupported encrypted format");
  if (
    key.length !== 32 ||
    e.datasetId !== expected.datasetId ||
    e.generationId !== expected.generationId
  )
    throw new Error("Sync: wrong key, dataset or generation");
  if (
    typeof e.batchId !== "string" ||
    !/^[a-f0-9]{64}$/.test(e.batchId) ||
    typeof e.ciphertext !== "string" ||
    e.ciphertext.length > 2 * (MAX_BYTES + 16)
  )
    throw new Error("Sync: invalid encrypted content");
  if (typeof e.nonce !== "string" || e.nonce.length !== 24)
    throw new Error("Sync: invalid nonce length");
  const nonce = unhex(e.nonce),
    ciphertext = unhex(e.ciphertext);
  if (nonce.length !== 12 || ciphertext.length < 16)
    throw new Error("Sync: truncated encrypted content");
  const { ciphertext: ignored, ...header } = e;
  let plaintext: Uint8Array;
  try {
    plaintext = await crypto.decrypt(
      key,
      nonce,
      ciphertext,
      new TextEncoder().encode(canonical(header)),
    );
  } catch {
    throw new Error("Could not unlock the shared data. Check the Sync code and try again.");
  }
  const b = validateBatch(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext)),
  );
  if (
    b.id !== e.batchId ||
    b.datasetId !== e.datasetId ||
    b.generationId !== e.generationId
  )
    throw new Error("Sync: encrypted identities disagree");
  return b;
}
