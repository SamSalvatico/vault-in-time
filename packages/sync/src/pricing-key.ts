import { DomainError } from "@financial-life/domain/contracts";
import { normalizePricingKey } from "@financial-life/data/portable/pricing-settings";
import { sha256 } from "@financial-life/data/portable/crypto";
import type { createDrive } from "./drive.ts";
import { hex, unhex, type CryptoAdapter } from "./crypto.ts";
import { canonical, exact, object } from "./protocol.ts";

type Drive = Pick<ReturnType<typeof createDrive>, "allocateId" | "listPricingKeys" | "readPricingKey" | "writePricingKey" | "retirePricingKey">;
type Context = { accountId: string; datasetId: string; folderId: string; key: Uint8Array };
type Record = { previous: string[]; key: string | null; retired: boolean };
type Snapshot = { status: "ready" | "conflict" | "unavailable"; key: string | null;
  revision: string | null; heads: string[]; retiredKeys: [string, string[]][] };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const purpose = "vault-in-time/eodhd-api-key/v1";
const scopeFor = ({ accountId, datasetId, folderId }: Context) => sha256(canonical([purpose, accountId, datasetId, folderId]));
const additionalData = (scope: string, id: string) => encoder.encode(canonical([purpose, scope, id]));

export function pricingShareError(message: string, messageKey: string, code = "pricing_share_unavailable") {
  return new DomainError(message, 409, [{ message, messageKey }], code);
}

export function createPricingKeySync(drive: Drive, crypto: CryptoAdapter) {
  async function open(id: string, wire: string, scope: string, key: Uint8Array): Promise<Record> {
    const raw = object(JSON.parse(wire));
    exact(raw, ["version", "nonce", "ciphertext"]);
    if (raw.version !== 1 || typeof raw.nonce !== "string" || !/^[a-f0-9]{24}$/.test(raw.nonce))
      throw new Error("Invalid encrypted pricing key record");
    const content = await crypto.decrypt(key, unhex(raw.nonce), unhex(raw.ciphertext), additionalData(scope, id));
    const record = object(JSON.parse(decoder.decode(content)));
    exact(record, ["previous", "key", "retired"]);
    const { previous, key: value, retired } = record;
    if (!Array.isArray(previous) || new Set(previous).size !== previous.length ||
        previous.some(parent => typeof parent !== "string" || !/^[\w-]{1,200}$/.test(parent)) ||
        typeof retired !== "boolean" || (retired && value !== null) ||
        (value !== null && (typeof value !== "string" || normalizePricingKey(value) !== value)))
      throw new Error("Invalid pricing key record");
    return { previous, key: value as string | null, retired };
  }

  async function read(context: Context, knownHeads: readonly string[] = []): Promise<Snapshot> {
    const scope = scopeFor(context);
    const ids = await drive.listPricingKeys(scope);
    const records = new Map<string, Record>();
    const unavailable: Snapshot = { status: "unavailable", key: null, revision: null, heads: [], retiredKeys: [] };
    if (knownHeads.some(id => !ids.includes(id))) return unavailable;
    for (const id of ids) {
      const wire = await drive.readPricingKey(id);
      if (wire === null) return unavailable;
      try { records.set(id, await open(id, wire, scope, context.key)); }
      catch { return unavailable; }
    }
    const heads = new Set(ids);
    for (const record of records.values()) {
      for (const parent of record.previous) {
        if (!records.has(parent)) return unavailable;
        heads.delete(parent);
      }
    }
    const remaining = [...heads].sort();
    const visited = new Set<string>(), pending = [...remaining];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      pending.push(...records.get(id)!.previous);
    }
    if (visited.size !== records.size) return unavailable;
    if (remaining.some(id => records.get(id)!.retired)) return unavailable;
    const retiredKeys: [string, string[]][] = [];
    if (remaining.length === 1) {
      for (const [id, record] of records) if (!heads.has(id) && record.key !== null) retiredKeys.push([id, record.previous]);
    }
    return { status: remaining.length > 1 ? "conflict" : "ready", revision: sha256(canonical([scope, remaining])),
      key: remaining.length === 1 ? records.get(remaining[0])!.key : null, heads: remaining, retiredKeys };
  }

  async function seal(context: Context, scope: string, id: string, record: Record) {
    const nonce = await crypto.randomBytes(12);
    const data = encoder.encode(canonical(record));
    const ciphertext = await crypto.encrypt(context.key, nonce, data, additionalData(scope, id));
    return canonical({ version: 1, nonce: hex(nonce), ciphertext: hex(ciphertext) });
  }

  async function retireKeys(context: Context, snapshot: Snapshot) {
    const scope = scopeFor(context);
    for (const [id, previous] of snapshot.retiredKeys) {
      // Only superseded records are rewritten. Retrying preserves their authenticated history.
      const marker = await seal(context, scope, id, { previous, key: null, retired: true });
      await drive.retirePricingKey(id, marker);
    }
  }

  async function write(context: Context, expected: string, key: string | null, knownHeads: readonly string[] = []) {
    const current = await read(context, knownHeads);
    const changed = () => pricingShareError("The shared EODHD key changed. Review it and confirm again.", "pricingShareChanged", "pricing_share_changed");
    if (current.status === "unavailable")
      throw pricingShareError("The shared EODHD key could not be read.", "pricingShareUnavailable");
    if (current.revision !== expected) throw changed();
    const scope = scopeFor(context), id = await drive.allocateId();
    const wire = await seal(context, scope, id, { previous: current.heads, key: key === null ? null : normalizePricingKey(key), retired: false });
    await drive.writePricingKey(id, scope, wire);
    const saved = await read(context, current.heads);
    if (saved.status !== "ready" || saved.heads[0] !== id) throw changed();
    await retireKeys(context, saved);
    return saved;
  }

  return { read, write, retireKeys };
}

export type PricingKeySync = ReturnType<typeof createPricingKeySync>;
