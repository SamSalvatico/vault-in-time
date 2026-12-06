import { test } from "node:test";
import assert from "node:assert/strict";
import { createNodeDevicePairing } from "../packages/sync/src/node-device-pairing.ts";
import type { DevicePairing, PairingEvent } from "../packages/sync/src/device-pairing.ts";
import { formatRecoverySecret, hex } from "../packages/sync/src/crypto.ts";

const context = {
  accountId: "fictional-google-account",
  datasetId: "fictional-dataset",
  requestId: "fictional-request",
  expiresAt: Date.now() + 120_000,
};
const key = new Uint8Array(32).fill(0xa6);

async function exchange(
  connected: DevicePairing,
  next: DevicePairing,
  edit: (event: PairingEvent) => PairingEvent = (event) => event,
) {
  for (let step = 0; step < 16; step++) {
    const sent = connected.takeEvents(), received = next.takeEvents();
    if (!sent.length && !received.length) return;
    for (const event of sent) await next.receive(edit(event));
    for (const event of received) await connected.receive(edit(event));
  }
  throw new Error("Pairing did not finish its exchange");
}
async function pair(t: { after(cleanup: () => void): void }) {
  const connected = await createNodeDevicePairing(context, "connected");
  const next = await createNodeDevicePairing(context, "new");
  t.after(() => { connected.close(); next.close(); });
  await connected.connect(next.offer);
  await next.connect(connected.offer);
  return { connected, next };
}

test("Matrix SAS transfers the key only after both people confirm the matching code", async (t) => {
  const { connected, next } = await pair(t);
  const publicMessages: unknown[] = [connected.offer, next.offer];
  const capture = (event: PairingEvent) => {
    publicMessages.push(event);
    return event;
  };
  await exchange(connected, next, capture);
  const code = connected.code();
  assert.match(code ?? "", /^\d{4} \d{4} \d{4}$/);
  assert.equal(next.code(), code);
  await assert.rejects(() => connected.sealKey(key), /verification/i);
  await assert.rejects(() => connected.confirm("0000 0000 0000"), /code/i);
  await connected.confirm(code!);
  await exchange(connected, next, capture);
  await assert.rejects(() => connected.sealKey(key), /verification/i);
  await next.confirm(code!);
  await exchange(connected, next, capture);
  assert.ok(connected.verified());
  assert.ok(next.verified());
  const [released, repeat] = await Promise.allSettled([
    connected.sealKey(key),
    connected.sealKey(key),
  ]);
  assert.equal(repeat.status, "rejected");
  assert.equal(released.status, "fulfilled");
  const sealed = released.value;
  publicMessages.push(sealed);
  const [opened, replay] = await Promise.allSettled([next.openKey(sealed), next.openKey(sealed)]);
  assert.deepEqual(opened, { status: "fulfilled", value: key });
  assert.equal(replay.status, "rejected");
  await assert.rejects(() => next.openKey(sealed));
  await assert.rejects(() => connected.sealKey(key));
  const serialized = JSON.stringify(publicMessages);
  assert.ok(!serialized.includes(hex(key)));
  assert.ok(!serialized.includes(formatRecoverySecret(key)));
});

test("Matrix rejects a modified signed identity key before displaying any code", async (t) => {
  const connected = await createNodeDevicePairing(context, "connected");
  const next = await createNodeDevicePairing(context, "new");
  t.after(() => { connected.close(); next.close(); });
  const offer = structuredClone(next.offer);
  const publicKeys = offer.deviceKeys.keys as Record<string, string>;
  publicKeys["curve25519:VAULT"] = "A".repeat(43);
  await assert.rejects(() => connected.connect(offer), /keys could not be verified/i);
  assert.equal(connected.code(), undefined);
});

test("Matrix SAS rejects a changed commitment before key transfer", async (t) => {
  const { connected, next } = await pair(t);
  await exchange(connected, next, (event) => event.type === "m.key.verification.accept"
    ? { ...event, content: { ...event.content, commitment: "A".repeat(43) } }
    : event);
  assert.equal(next.code(), undefined);
  assert.equal(connected.verified(), false);
  await assert.rejects(() => connected.sealKey(key), /verification/i);
});

for (const field of ["accountId", "datasetId", "requestId", "expiresAt"] as const) {
  test(`Matrix SAS rejects a peer from a different ${field}`, async (t) => {
    const changed = { ...context, [field]: field === "expiresAt" ? context.expiresAt + 1 : "different" };
    const connected = await createNodeDevicePairing(context, "connected");
    const wrong = await createNodeDevicePairing(changed, "new");
    t.after(() => { connected.close(); wrong.close(); });
    await assert.rejects(() => connected.connect(wrong.offer), /context/i);
  });
}

test("Matrix Olm rejects a modified encrypted key after both devices confirm", async (t) => {
  const { connected, next } = await pair(t);
  await exchange(connected, next);
  await next.confirm(next.code()!);
  await connected.confirm(connected.code()!);
  await exchange(connected, next);
  const sealed = await connected.sealKey(key);
  const tampered = JSON.parse(JSON.stringify(sealed));
  const ciphertext = Object.values(tampered.content.ciphertext)[0] as { body: string };
  ciphertext.body = (ciphertext.body[0] === "A" ? "B" : "A") + ciphertext.body.slice(1);
  await assert.rejects(() => next.openKey(tampered), /encrypted key/i);
  assert.deepEqual(await next.openKey(sealed), key);
});
