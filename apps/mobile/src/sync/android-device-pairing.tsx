import { requireNativeView } from "expo";
import type { RefAttributes } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { DevicePairing, DevicePairingFactory } from "@financial-life/sync/device-pairing";
import { hex, unhex } from "@financial-life/sync/crypto";
import type { PairingCommand, PairingReply, PairingResult, PairingState } from "./pairing-webview/messages";

type HostView = { send: (message: string) => Promise<void> };
const NativeHost = requireNativeView<ViewProps & RefAttributes<HostView> & {
  onMessage: (event: NativeSyntheticEvent<{ message: string }>) => void;
  onUnavailable: () => void;
}>("PairingWebView");

const unavailable = () => new Error("Device approval is unavailable. Try again or use your recovery secret.");

export class AndroidDevicePairing {
  private view: HostView | null = null;
  private ready = false;
  private nextId = 0;
  private nextSession = 0;
  private pending = new Map<number, {
    message?: string;
    finish: (result?: PairingResult) => void;
  }>();

  attach = (view: HostView | null) => {
    this.view = view;
    if (!view) this.unavailable();
  };

  receive = ({ nativeEvent }: NativeSyntheticEvent<{ message: string }>) => {
    try {
      const reply: PairingReply = JSON.parse(nativeEvent.message);
      if ("ready" in reply && reply.ready === true) {
        this.ready = true;
        for (const id of this.pending.keys()) this.post(id);
      } else if ("id" in reply) {
        this.pending.get(reply.id)?.finish(reply.result);
      }
    } catch {
      this.unavailable();
    }
  };

  unavailable = () => {
    this.ready = false;
    for (const pending of this.pending.values()) pending.finish();
  };

  private post(id: number) {
    const request = this.pending.get(id);
    if (!request?.message) return;
    const message = request.message;
    request.message = undefined;
    if (!this.view) request.finish();
    else void this.view.send(message).catch(() => request.finish());
  }

  private send(command: PairingCommand) {
    return new Promise<PairingResult>((resolve, reject) => {
      const id = ++this.nextId;
      const message = JSON.stringify({ id, command });
      const finish = (result?: PairingResult) => {
        clearTimeout(timeout);
        this.pending.delete(id);
        if (result) resolve(result);
        else reject(unavailable());
      };
      const timeout = setTimeout(finish, 10_000);
      this.pending.set(id, { message, finish });
      if (this.ready) this.post(id);
    });
  }

  checkAssets() {
    return this.send({ type: "check-assets" });
  }

  create: DevicePairingFactory = async (context, role) => {
    const session = ++this.nextSession;
    let active = true;
    let state: PairingState = { events: [], verified: false, cancelled: false };
    const events: PairingState["events"] = [];
    const close = () => {
      if (!active) return;
      active = false;
      events.length = 0;
      void this.send({ session, type: "close" }).catch(() => undefined);
    };
    const send = async (command: PairingCommand) => {
      if (!active) throw unavailable();
      const response = await this.send(command);
      if (!active) throw unavailable();
      if (response.state) {
        state = response.state;
        events.push(...state.events);
      }
      return response;
    };
    try {
      const { offer } = await send({ session, type: "start", context, role });
      if (!offer) throw unavailable();
      const pairing: DevicePairing = {
        offer,
        async connect(peer) { await send({ session, type: "connect", offer: peer }); },
        async receive(event) { await send({ session, type: "receive", event }); },
        async confirm(code) { await send({ session, type: "confirm", code }); },
        code: () => active && Date.now() < context.expiresAt ? state.code : undefined,
        verified: () => active && Date.now() < context.expiresAt && state.verified,
        cancelled: () => state.cancelled,
        takeEvents: () => events.splice(0),
        async sealKey(key) {
          const { sealed } = await send({ session, type: "seal", key: hex(key) });
          if (!sealed) throw unavailable();
          return sealed;
        },
        async openKey(event) {
          const { key } = await send({ session, type: "open", event });
          if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) throw unavailable();
          return unhex(key);
        },
        close,
      };
      return pairing;
    } catch (error) {
      close();
      throw error;
    }
  };
}

export function AndroidPairingHost({ pairing }: { pairing: AndroidDevicePairing }) {
  return <NativeHost
    style={{ height: 1 }}
    accessible={false}
    importantForAccessibility="no-hide-descendants"
    ref={pairing.attach}
    onMessage={pairing.receive}
    onUnavailable={pairing.unavailable}
  />;
}
