import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { hex } from "@financial-life/sync/crypto";
import type { DevicePairing, PairingContext, PairingEvent, PairingOffer, PairingRole } from "@financial-life/sync/device-pairing";
import { AndroidDevicePairing, AndroidPairingHost } from "./android-device-pairing";

const fictionalKey = new Uint8Array(32).fill(0xa6);

async function nativePairingChecks(pairing: AndroidDevicePairing) {
  await pairing.checkAssets();
  const context = {
    accountId: "fictional-native-account",
    datasetId: "fictional-native-dataset",
    requestId: "fictional-native-request",
    expiresAt: Date.now() + 120_000,
  };
  const endpoints: DevicePairing[] = [];
  try {
    const connected = await pairing.create(context, "connected");
    endpoints.push(connected);
    const next = await pairing.create(context, "new");
    endpoints.push(next);
    await connected.connect(next.offer);
    await next.connect(connected.offer);
    async function exchange() {
      for (let step = 0; step < 16; step++) {
        const sent = connected.takeEvents(), received = next.takeEvents();
        if (!sent.length && !received.length) return;
        for (const event of sent) await next.receive(event);
        for (const event of received) await connected.receive(event);
      }
      throw new Error("Native pairing did not finish its exchange");
    }
    await exchange();
    const code = connected.code();
    if (!code || code !== next.code()) throw new Error("Native pairing codes did not match");
    await connected.confirm(code);
    await exchange();
    if (connected.verified() || next.verified()) throw new Error("Native pairing accepted one confirmation");
    await next.confirm(code);
    await exchange();
    const sealed = await connected.sealKey(fictionalKey);
    if (!await matchesKey(next, sealed)) throw new Error("Native pairing key differs");
  } finally {
    endpoints.forEach((endpoint) => endpoint.close());
  }
}

async function matchesKey(pairing: DevicePairing, event: PairingEvent) {
  const key = await pairing.openKey(event);
  try {
    return hex(key) === hex(fictionalKey);
  } finally {
    key.fill(0);
  }
}

export type PairingCheckCommand =
  | { type: "start"; role: PairingRole; context: PairingContext }
  | { type: "connect"; offer: PairingOffer }
  | { type: "receive" | "open"; event: PairingEvent }
  | { type: "confirm"; code: string }
  | { type: "events" | "seal" | "close" };

export default function NativePairingChecks({ complete }: { complete: (result: string) => void }) {
  const [android] = useState(() => new AndroidDevicePairing());
  useEffect(() => {
    let active = true;
    let session: DevicePairing | undefined;
    let pending = Promise.resolve();

    async function relay(command: PairingCheckCommand) {
      if (command.type === "start") {
        session?.close();
        session = await android.create(command.context, command.role);
        return { offer: session.offer };
      }
      if (!session) throw new Error("Missing fixture pairing session");
      switch (command.type) {
        case "connect": await session.connect(command.offer); break;
        case "receive": await session.receive(command.event); break;
        case "confirm": await session.confirm(command.code); break;
        case "events": return { events: session.takeEvents(), code: session.code(), verified: session.verified() };
        case "seal": return { sealed: await session.sealKey(fictionalKey) };
        case "open": return { matched: await matchesKey(session, command.event) };
        case "close": session.close(); session = undefined; break;
      }
      return {};
    }

    function handleUrl(url?: string | null) {
      if (!active) return;
      const query = url ? new URL(url).searchParams : undefined;
      if (query?.get("phase") !== "pairing") {
        void nativePairingChecks(android).then(
          () => complete("PASS"),
          () => complete("Matrix pairing check failed"),
        );
        return;
      }
      const input = query.get("command");
      if (!input || input.length > 32_768) return;
      pending = pending.then(async () => {
        const command: PairingCheckCommand & { id: string } = JSON.parse(input);
        if (!/^[\da-f-]{36}$/.test(command.id)) return;
        const result = await relay(command).then(
          (reply) => ({ ok: true, ...reply }),
          () => ({ ok: false }),
        );
        if (active) console.log(`FL_PAIRING ${command.id} ${JSON.stringify(result)}`);
      }).catch(() => undefined);
    }

    const subscription = Linking.addEventListener("url", ({ url }) => handleUrl(url));
    void Linking.getInitialURL().then(handleUrl);
    return () => {
      active = false;
      subscription.remove();
      session?.close();
    };
  }, []);
  return <AndroidPairingHost pairing={android} />;
}
