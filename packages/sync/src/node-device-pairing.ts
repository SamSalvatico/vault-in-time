import * as matrix from "@matrix-org/matrix-sdk-crypto-wasm";
import { createDevicePairing } from "./device-pairing.ts";
import type { DevicePairingFactory } from "./device-pairing.ts";

export const createNodeDevicePairing: DevicePairingFactory = (context, role) =>
  createDevicePairing(matrix, context, role);
