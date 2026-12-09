import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeCrypto } from "../packages/sync/src/node-crypto.ts";
import { createPricingKeySync } from "../packages/sync/src/pricing-key.ts";

test("sharing encrypts the key, detects concurrent changes, and applies confirmed removal", async () => {
  const files = new Map<string, { scope: string; wire: string }>();
  let next = 0;
  const drive = {
    allocateId: async () => String(++next),
    listPricingKeys: async (scope: string) => [...files].filter(([, file]) => file.scope === scope).map(([id]) => id),
    readPricingKey: async (id: string) => files.get(id)!.wire,
    writePricingKey: async (id: string, scope: string, wire: string) => { files.set(id, { scope, wire }); },
    retirePricingKey: async (id: string, wire: string) => { files.get(id)!.wire = wire; },
  };
  const context = { accountId: "one", datasetId: "dataset", folderId: "folder", key: await nodeCrypto.randomBytes(32) };
  const first = createPricingKeySync(drive, nodeCrypto);
  const second = createPricingKeySync(drive, nodeCrypto);
  const empty = await first.read(context);
  assert.ok(empty.revision);
  const shared = await first.write(context, empty.revision, "test-shared-key");
  assert.ok(shared.revision);
  assert.equal((await second.read(context)).key, "test-shared-key");
  assert.doesNotMatch(JSON.stringify([...files]), /test-shared-key/);
  assert.equal((await second.read({ ...context, accountId: "two" })).key, null);
  await assert.rejects(second.write(context, empty.revision, null), { code: "pricing_share_changed" });
  const writes = await Promise.allSettled([
    first.write(context, shared.revision, "test-next-key"),
    second.write(context, shared.revision, null),
  ]);
  assert.ok(writes.some(result => result.status === "rejected"));
  const conflict = await second.read(context);
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.key, null);
  assert.ok(conflict.revision);
  const removed = await second.write(context, conflict.revision, null);
  assert.equal((await first.read(context)).key, null);

  const tombstone = files.get(removed.heads[0])!;
  files.delete(removed.heads[0]);
  assert.equal((await first.read(context)).key, null);
  assert.equal((await first.read(context, removed.heads)).status, "unavailable");
  files.set(removed.heads[0], tombstone);

  assert.ok(removed.revision);
  const replacement = await first.write(context, removed.revision, "another-test-key");
  assert.ok(replacement.revision);
  const finalRemoval = await first.write(context, replacement.revision, null);
  const finalMarker = files.get(finalRemoval.heads[0])!;
  files.delete(finalRemoval.heads[0]);
  assert.equal((await second.read(context)).status, "unavailable");
  assert.equal((await second.read(context)).key, null);
  files.set(finalRemoval.heads[0], finalMarker);

  const unhealthy = files.values().next().value!;
  unhealthy.wire = "damaged";
  const damaged = await first.read(context);
  assert.equal(damaged.status, "unavailable");
  assert.equal(damaged.key, null);
});
