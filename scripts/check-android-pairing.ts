import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PairingEvent, PairingOffer, PairingRole } from "../packages/sync/src/device-pairing.ts";
import type { PairingCheckCommand } from "../apps/mobile/src/sync/native-pairing-checks.tsx";
import { createNodeDevicePairing } from "../packages/sync/src/node-device-pairing.ts";
import { formatRecoverySecret, hex } from "../packages/sync/src/crypto.ts";

const serial = process.argv[2];
if (!serial || !/^emulator-\d+$/.test(serial)) throw new Error("Supply the isolated Android emulator serial");
const app = "app.financiallife.companion.checks";
const fictionalKey = new Uint8Array(32).fill(0xa6);

function adb(...args: string[]) {
  return execFileSync("adb", ["-s", serial, ...args], { encoding: "utf8", timeout: 5000 });
}

type Reply = {
  ok: boolean;
  offer?: PairingOffer;
  events?: PairingEvent[];
  code?: string;
  sealed?: PairingEvent;
  verified?: boolean;
  matched?: boolean;
};

async function android(command: PairingCheckCommand): Promise<Reply> {
  const id = randomUUID();
  const query = new URLSearchParams({ phase: "pairing", command: JSON.stringify({ id, ...command }) });
  adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d",
    `'financiallife://checks?${query}'`, "-p", app);
  const marker = `FL_PAIRING ${id} `;
  for (let attempt = 0; attempt < 30; attempt++) {
    const pid = adb("shell", `pidof ${app} || true`).trim();
    if (/^\d+$/.test(pid)) {
      const logs = adb("logcat", "-d", "--pid", pid, "-s", "ReactNativeJS");
      const line = logs.split("\n").find((entry) => entry.includes(marker));
      if (line) {
        const reply = line.slice(line.indexOf(marker) + marker.length);
        assert.ok(!reply.includes(hex(fictionalKey)) && !reply.includes(formatRecoverySecret(fictionalKey)));
        return JSON.parse(reply);
      }
    }
    await delay(250);
  }
  throw new Error(`Android did not answer the ${command.type} pairing check`);
}

async function trial(androidRole: PairingRole) {
  const context = {
    accountId: "fictional-interop-account",
    datasetId: "fictional-interop-dataset",
    requestId: randomUUID(),
    expiresAt: Date.now() + 120_000,
  };
  const desktop = await createNodeDevicePairing(context, androidRole === "connected" ? "new" : "connected");
  async function exchange() {
    for (let step = 0; step < 16; step++) {
      const local = desktop.takeEvents();
      const remote = (await android({ type: "events" })).events;
      assert.ok(remote);
      if (!local.length && !remote.length) return;
      for (const event of local) assert.equal((await android({ type: "receive", event })).ok, true);
      for (const event of remote) await desktop.receive(event);
    }
    assert.fail("Pairing endpoints did not finish their exchange");
  }
  try {
    const offer = (await android({ type: "start", role: androidRole, context })).offer;
    assert.ok(offer);
    await desktop.connect(offer);
    assert.equal((await android({ type: "connect", offer: desktop.offer })).ok, true);
    await exchange();
    const code = desktop.code();
    assert.match(code ?? "", /^\d{4} \d{4} \d{4}$/);
    assert.equal((await android({ type: "events" })).code, code);
    await desktop.confirm(code!);
    await exchange();
    assert.equal((await android({ type: "events" })).verified, false);
    assert.equal(desktop.verified(), false);
    if (androidRole === "connected") assert.equal((await android({ type: "seal" })).ok, false);
    else await assert.rejects(() => desktop.sealKey(fictionalKey));
    assert.equal((await android({ type: "confirm", code: code! })).ok, true);
    await exchange();
    assert.equal((await android({ type: "events" })).verified, true);
    assert.equal(desktop.verified(), true);
    if (androidRole === "connected") {
      const sealed = (await android({ type: "seal" })).sealed;
      assert.ok(sealed);
      assert.deepEqual(await desktop.openKey(sealed), fictionalKey);
      await assert.rejects(() => desktop.openKey(sealed));
      assert.equal((await android({ type: "seal" })).ok, false);
    } else {
      const event = await desktop.sealKey(fictionalKey);
      assert.equal((await android({ type: "open", event })).matched, true);
      assert.equal((await android({ type: "open", event })).ok, false);
    }
    assert.equal((await android({ type: "close" })).ok, true);
    console.log(`PASS: ${androidRole === "connected" ? "Android to Node" : "Node to Android"} SAS and encrypted key transfer`);
  } finally {
    desktop.close();
  }
}

adb("shell", "am", "force-stop", app);
await trial("new");
await trial("connected");
