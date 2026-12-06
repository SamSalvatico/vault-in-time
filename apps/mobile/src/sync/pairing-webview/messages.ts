import type { PairingContext, PairingEvent, PairingOffer, PairingRole } from "@financial-life/sync/device-pairing";

export type PairingCommand = { type: "check-assets" } | ({ session: number } & (
  | { type: "start"; context: PairingContext; role: PairingRole }
  | { type: "connect"; offer: PairingOffer }
  | { type: "receive" | "open"; event: PairingEvent }
  | { type: "confirm"; code: string }
  | { type: "seal"; key: string }
  | { type: "close" }
));

export type PairingState = {
  events: PairingEvent[];
  code?: string;
  verified: boolean;
  cancelled: boolean;
};

export type PairingResult = {
  offer?: PairingOffer;
  state?: PairingState;
  sealed?: PairingEvent;
  key?: string;
};

export type PairingRequest = { id: number; command: PairingCommand };
export type PairingReply = { ready: true } | { id: number; result?: PairingResult };
