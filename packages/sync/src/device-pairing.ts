import type * as Matrix from "@matrix-org/matrix-sdk-crypto-wasm";
import { sha256 } from "@financial-life/data/portable/crypto";
import { hex, unhex } from "./crypto.ts";
import { canonical, object } from "./protocol.ts";

export type PairingContext = {
  accountId: string;
  datasetId: string;
  requestId: string;
  expiresAt: number;
};
export type PairingRole = "connected" | "new";
export type PairingOffer = {
  deviceKeys: Record<string, unknown>;
  oneTimeKey: Record<string, unknown>;
};
export type PairingEvent = {
  id: string;
  sender: string;
  type: string;
  content: Record<string, unknown>;
};
export type DevicePairing = Awaited<ReturnType<typeof createDevicePairing>>;
export type DevicePairingFactory = (
  context: PairingContext,
  role: PairingRole,
) => Promise<DevicePairing>;

const deviceId = "VAULT";
const keyEvent = "com.vaultintime.approval.key";
const encrypted = "m.room.encrypted";
const verificationEvents = new Set([
  "m.key.verification.request",
  "m.key.verification.ready",
  "m.key.verification.start",
  "m.key.verification.accept",
  "m.key.verification.key",
  "m.key.verification.mac",
  "m.key.verification.done",
  "m.key.verification.cancel",
]);

// Matrix manages the commitment, SAS transcript, device keys and Olm session.
// The relay carries the SDK's public messages and the final encrypted key.
export async function createDevicePairing(
  matrix: typeof Matrix,
  context: PairingContext,
  role: PairingRole,
) {
  await matrix.initAsync();
  const binding = sha256(canonical({ version: 1, ...context }));
  const user = (r: PairingRole) => `@${r}-${binding}:vault-in-time.invalid`;
  const ownUser = user(role);
  const peerUser = user(role === "connected" ? "new" : "connected");
  const methods = [matrix.VerificationMethod.SasV1];
  const machine = await matrix.OlmMachine.initialize(
    new matrix.UserId(ownUser),
    new matrix.DeviceId(deviceId),
  );
  const events: PairingEvent[] = [];
  let peerOffer: PairingOffer | undefined;
  let flow: Matrix.VerificationRequest | undefined;
  let sas: Matrix.Sas | undefined;
  let released = false;
  let opening = false;
  let opened = false;

  async function acknowledge(
    request: { id: string | undefined; type: Matrix.RequestType },
    response: object,
  ) {
    if (!request.id) throw new Error("Missing device approval message ID");
    await machine.markRequestAsSent(request.id, request.type, JSON.stringify(response));
  }

  const requests = await machine.outgoingRequests();
  const upload = requests.find((request) => request.type === matrix.RequestType.KeysUpload);
  if (!upload) {
    machine.free();
    throw new Error("Could not create device approval keys");
  }
  const { device_keys, one_time_keys } = JSON.parse(upload.body);
  const [keyId] = Object.keys(one_time_keys);
  const offer: PairingOffer = {
    deviceKeys: object(device_keys),
    oneTimeKey: { [keyId]: one_time_keys[keyId] },
  };
  await acknowledge(upload, {
    one_time_key_counts: { signed_curve25519: Object.keys(one_time_keys).length },
  });
  requests.forEach((request) => request.free());

  function getPeer() {
    return machine.getDevice(new matrix.UserId(peerUser), new matrix.DeviceId(deviceId));
  }

  async function queue(request: Matrix.ToDeviceRequest | Matrix.RoomMessageRequest | undefined) {
    if (!request) return;
    try {
      if (!(request instanceof matrix.ToDeviceRequest) || !verificationEvents.has(request.event_type))
        throw new Error("Unexpected device approval message");
      const content = object(JSON.parse(request.body).messages[peerUser][deviceId]);
      events.push({ id: request.id, sender: ownUser, type: request.event_type, content });
      await acknowledge(request, {});
    } finally {
      request.free();
    }
  }

  async function drain() {
    for (const request of await machine.outgoingRequests()) {
      if (request instanceof matrix.ToDeviceRequest) await queue(request);
      else {
        try {
          if (request.type === matrix.RequestType.SignatureUpload && request.id)
            await acknowledge(request, { failures: {} });
        } finally {
          request.free();
        }
      }
    }
  }

  async function connect(peer: PairingOffer) {
    if (peerOffer) throw new Error("A device approval peer is already connected");
    if (peer.deviceKeys.user_id !== peerUser || peer.deviceKeys.device_id !== deviceId)
      throw new Error("Device approval context does not match");
    await machine.updateTrackedUsers([new matrix.UserId(peerUser)]);
    const requests = await machine.outgoingRequests();
    try {
      const query = requests.find((request) => request.type === matrix.RequestType.KeysQuery);
      if (!query) throw new Error("Device approval keys could not be verified");
      await acknowledge(query, { device_keys: { [peerUser]: { [deviceId]: peer.deviceKeys } } });
    } finally {
      requests.forEach((request) => request.free());
    }
    const device = await getPeer();
    if (!device) throw new Error("Device approval keys could not be verified");
    try {
      peerOffer = peer;
      if (role === "new") {
        const [request, initial] = device.requestVerification(methods);
        flow = request;
        await queue(initial);
      }
    } finally {
      device.free();
    }
  }

  async function acceptEvent(event: PairingEvent, settings?: Matrix.DecryptionSettings) {
    const { type, sender, content } = event;
    const devices = new matrix.DeviceLists();
    try {
      return await machine.receiveSyncChanges(
        JSON.stringify([{ type, sender, content }]), devices, new Map(), undefined, settings,
      );
    } finally {
      devices.free();
    }
  }

  async function receive(event: PairingEvent) {
    if (!peerOffer || event.sender !== peerUser || !verificationEvents.has(event.type))
      throw new Error("Unexpected device approval message");
    const transaction = event.content.transaction_id;
    if (typeof transaction !== "string" ||
        (flow && transaction !== flow.flowId) ||
        (!flow && (role !== "connected" || event.type !== "m.key.verification.request")))
      throw new Error("Device approval transaction does not match");
    (await acceptEvent(event)).forEach((item) => item.free());
    if (!flow) {
      flow = machine.getVerificationRequest(new matrix.UserId(peerUser), transaction);
      if (!flow) throw new Error("Invalid device approval request");
      await queue(flow.acceptWithMethods(methods));
    } else if (!sas && role === "new" && flow.isReady()) {
      const start = await flow.startSas();
      if (!start) throw new Error("Could not start device approval");
      sas = start[0];
      await queue(start[1]);
    } else if (!sas && role === "connected") {
      const verification = flow.getVerification();
      if (verification instanceof matrix.Sas) {
        sas = verification;
        await queue(sas.accept());
      } else {
        verification?.free();
      }
    }
    await drain();
  }

  function code() {
    if (Date.now() >= context.expiresAt || sas?.isCancelled()) return;
    return sas?.decimals()?.join(" ");
  }

  async function confirm(shownCode: string) {
    if (!sas || !shownCode || shownCode !== code())
      throw new Error("Device approval code changed");
    for (const request of await sas.confirm()) await queue(request);
    await drain();
  }

  function verified() {
    return Date.now() < context.expiresAt && sas?.haveWeConfirmed() === true && sas.isDone();
  }

  async function sealKey(key: Uint8Array): Promise<PairingEvent> {
    if (role !== "connected" || !peerOffer || !verified() || released)
      throw new Error("Device verification is incomplete or already used");
    if (key.length !== 32) throw new Error("Invalid dataset key");
    released = true;
    const claim = await machine.getMissingSessions([new matrix.UserId(peerUser)]);
    if (!claim) throw new Error("Device approval key exchange is unavailable");
    try {
      await acknowledge(claim, { one_time_keys: { [peerUser]: { [deviceId]: peerOffer.oneTimeKey } } });
    } finally {
      claim.free();
    }
    const device = await getPeer();
    if (!device) throw new Error("Verified device could not be found");
    try {
      const content = object(JSON.parse(await device.encryptToDeviceEvent(
        keyEvent, { binding, key: hex(key) }, matrix.CollectStrategy.onlyTrustedDevices(),
      )));
      return { id: "dataset-key", sender: ownUser, type: encrypted, content };
    } finally {
      device.free();
    }
  }

  async function openKey(event: PairingEvent) {
    if (role !== "new" || !verified() || opened || opening)
      throw new Error("Device verification is incomplete or already used");
    if (event.sender !== peerUser || event.type !== encrypted || event.id !== "dataset-key")
      throw new Error("Invalid encrypted key");
    opening = true;
    try {
      return await decryptKey(event);
    } finally {
      opening = false;
    }
  }

  async function decryptKey(event: PairingEvent) {
    const processed = await acceptEvent(
      event,
      new matrix.DecryptionSettings(matrix.TrustRequirement.CrossSignedOrLegacy),
    );
    try {
      const result = processed.find((item) => item instanceof matrix.DecryptedToDeviceEvent);
      if (!result) throw new Error("Invalid encrypted key");
      const info = result.encryptionInfo;
      try {
        if (!info.isSenderVerified() || info.sender.toString() !== peerUser ||
            info.senderDevice?.toString() !== deviceId)
          throw new Error("Invalid encrypted key sender");
        const { type, content } = JSON.parse(result.rawEvent);
        if (type !== keyEvent || content.binding !== binding ||
            typeof content.key !== "string" || !/^[a-f0-9]{64}$/.test(content.key))
          throw new Error("Invalid encrypted key contents");
        const key = unhex(content.key);
        opened = true;
        return key;
      } finally {
        info.free();
      }
    } finally {
      processed.forEach((item) => item.free());
    }
  }

  return {
    offer, connect, receive, code, confirm, verified, sealKey, openKey,
    takeEvents: () => events.splice(0),
    cancelled: () => flow?.isCancelled() === true || sas?.isCancelled() === true,
    close() {
      sas?.free();
      flow?.free();
      machine.free();
    },
  };
}
