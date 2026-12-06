import * as matrix from "@matrix-org/matrix-sdk-crypto-wasm";
import { createDevicePairing, type DevicePairing } from "@financial-life/sync/device-pairing";
import { hex, unhex } from "@financial-life/sync/crypto";
import type { PairingCommand, PairingReply, PairingRequest, PairingResult } from "./messages";

declare const PAIRING_CHECKS: boolean;

const bridge = (globalThis as typeof globalThis & {
  PairingHost: {
    postMessage(message: string): void;
    onmessage: (event: MessageEvent<string>) => void;
  };
}).PairingHost;

const sessions = new Map<number, DevicePairing>();

async function dispatch(command: PairingCommand): Promise<PairingResult> {
  if (command.type === "check-assets") {
    if (!PAIRING_CHECKS) throw new Error("Unexpected command");
    await checkAssets();
    return {};
  }
  const { session } = command;
  if (command.type === "start") {
    if (sessions.has(session)) throw new Error("Pairing is already active");
    const pairing = await createDevicePairing(matrix, command.context, command.role);
    sessions.set(session, pairing);
    return { offer: pairing.offer };
  }
  const pairing = sessions.get(session);
  if (command.type === "close") {
    pairing?.close();
    sessions.delete(session);
    return {};
  }
  if (!pairing) throw new Error("Pairing is unavailable");

  const result: PairingResult = {};
  switch (command.type) {
    case "connect": await pairing.connect(command.offer); break;
    case "receive": await pairing.receive(command.event); break;
    case "confirm": await pairing.confirm(command.code); break;
    case "seal": {
      const key = unhex(command.key);
      try {
        result.sealed = await pairing.sealKey(key);
      } finally {
        key.fill(0);
      }
      break;
    }
    case "open": {
      const key = await pairing.openKey(command.event);
      try {
        result.key = hex(key);
      } finally {
        key.fill(0);
      }
      break;
    }
  }
  result.state = {
    events: pairing.takeEvents(),
    code: pairing.code(),
    verified: pairing.verified(),
    cancelled: pairing.cancelled(),
  };
  return result;
}

async function checkAssets() {
  const wasm = await fetch("./matrix_sdk_crypto_wasm_bg.wasm");
  if (!wasm.ok || wasm.headers.get("content-type") !== "application/wasm") {
    throw new Error("Packaged Matrix WASM is unavailable");
  }
  await matrix.initAsync();
  const unknown = await fetch("./missing");
  if (unknown.status !== 403) throw new Error("Unexpected asset access");
  const external = await fetch("https://pairing-check.invalid/").catch(() => undefined);
  if (external) throw new Error("Unexpected network access");
  location.assign("https://pairing-check.invalid/");
  await new Promise((resolve) => setTimeout(resolve, 200));
  if (location.origin !== "https://appassets.androidplatform.net") {
    throw new Error("Unexpected navigation");
  }
}

function send(message: PairingReply) {
  bridge.postMessage(JSON.stringify(message));
}

let pending = Promise.resolve();
bridge.onmessage = ({ data }) => {
  pending = pending.then(async () => {
    const { id, command }: PairingRequest = JSON.parse(data);
    try {
      send({ id, result: await dispatch(command) });
    } catch {
      send({ id });
    }
  }).catch(() => undefined);
};
send({ ready: true });
