import { sha256 } from "@financial-life/data/portable/crypto";
import { canonical, object } from "./protocol.ts";
import { MAX_APPROVAL_BYTES } from "./drive.ts";
import type { createDrive } from "./drive.ts";
import { TemporarySyncError } from "./network.ts";
import type { Connection } from "./remote.ts";
import type { DevicePairing, DevicePairingFactory, PairingContext, PairingEvent, PairingOffer, PairingRole } from "./device-pairing.ts";

export type ApprovalDrive = Pick<ReturnType<typeof createDrive>,
  "allocateId" | "writeApproval" | "listApprovals" | "readApproval">;
export type DeviceApprovalCommand = { type: "begin" | "list" }
  | { type: "inspect" | "poll" | "cancel"; requestId: string }
  | { type: "approve"; requestId: string; code: string };
export type JoinPreview = { token: string; replacing: boolean; counts: Record<string, number> };
type Summary = { requestId: string; expiresAt: number };
type ApprovalProgress = Summary & (
  | { phase: "waiting" | "confirmed" | "complete" | "cancelled" | "expired" }
  | { phase: "compare"; code: string }
  | { phase: "preview"; preview: JoinPreview }
);
export type DeviceApprovalState = ApprovalProgress | { phase: "list"; requests: Summary[] };

type Scope = { accountId: string; connection: Connection; role: PairingRole };
type Body =
  | { kind: "request" | "response"; offer: PairingOffer }
  | { kind: "events"; events: PairingEvent[] }
  | { kind: "key"; event: PairingEvent }
  | { kind: "cancel" };
type Frame = Summary & Body & {
  version: 1;
  scope: string;
  role: PairingRole;
  responseId: string | null;
  sequence: number;
};
type Upload = { id?: string; content: string; index: boolean };
type Session = {
  context: PairingContext;
  scope: string;
  role: PairingRole;
  pairing: DevicePairing;
  responseId: string | null;
  outgoing: number;
  incoming: number;
  pending: Upload[];
  confirmed: boolean;
  encryptedKey?: PairingEvent;
  terminal?: ApprovalProgress;
};

const lifetime = 5 * 60_000;
const skew = 30_000;
const idPattern = /^[a-f0-9]{32}$/;
const maxSessions = 8;
const unavailable = () => new Error("This device approval is no longer available. Start again or use your recovery secret.");
const scopeId = ({ accountId, connection }: Scope) => sha256(canonical([accountId, connection.datasetId, connection.folderId]));
const indexFrame = (kind: Body["kind"]) => kind === "request" || kind === "cancel" || kind === "key";

function parseFrame(content: string, scope: string): Frame | undefined {
  if (content.length > MAX_APPROVAL_BYTES) return;
  try {
    const raw = object(JSON.parse(content));
    if (raw.version !== 1 || raw.scope !== scope || typeof raw.requestId !== "string" ||
        !idPattern.test(raw.requestId) || typeof raw.expiresAt !== "number" ||
        !Number.isSafeInteger(raw.expiresAt) || raw.expiresAt <= Date.now() ||
        raw.expiresAt > Date.now() + lifetime + skew ||
        (raw.role !== "new" && raw.role !== "connected") ||
        (raw.responseId !== null && (typeof raw.responseId !== "string" || !idPattern.test(raw.responseId))) ||
        typeof raw.sequence !== "number" || !Number.isSafeInteger(raw.sequence) || raw.sequence < 0 || raw.sequence > 32) return;
    switch (raw.kind) {
      case "request":
      case "response": {
        const request = raw.kind === "request";
        if (raw.sequence !== 0 || (request ? raw.role !== "new" || raw.responseId !== null :
          raw.role !== "connected" || raw.responseId === null)) return;
        const offer = object(raw.offer);
        object(offer.deviceKeys);
        object(offer.oneTimeKey);
        break;
      }
      case "events":
        if (!raw.sequence || !raw.responseId || !Array.isArray(raw.events) || raw.events.length > 16 ||
            !raw.events.every(isPairingEvent)) return;
        break;
      case "key":
        if (!raw.sequence || !raw.responseId || raw.role !== "connected" || !isPairingEvent(raw.event) ||
            raw.event.type !== "m.room.encrypted") return;
        break;
      case "cancel":
        if (!raw.sequence || (raw.role === "connected" && !raw.responseId)) return;
        break;
      default: return;
    }
    return raw as Frame;
  } catch {
    return;
  }
}

function isPairingEvent(raw: unknown): raw is PairingEvent {
  const event = object(raw);
  object(event.content);
  return typeof event.id === "string" && typeof event.sender === "string" && typeof event.type === "string";
}

export function createDeviceApproval(options: {
  drive: ApprovalDrive;
  createPairing: DevicePairingFactory;
  newId: () => Promise<string>;
  checkScope: (scope: Scope) => Promise<void>;
  readKey: (connection: Connection) => Promise<Uint8Array>;
  join: (connection: Connection, key: Uint8Array, check: () => Promise<void>) => Promise<JoinPreview | undefined>;
}) {
  const { drive } = options;
  const sessions = new Map<string, Session>();

  function close(session: Session) {
    if (sessions.get(session.context.requestId) !== session) return;
    sessions.delete(session.context.requestId);
    if (!session.terminal) session.pairing.close();
  }

  function queue(session: Session, body: Body) {
    session.pending.push({
      content: canonical({
        ...body, version: 1, scope: session.scope,
        requestId: session.context.requestId, expiresAt: session.context.expiresAt,
        role: session.role, responseId: session.responseId, sequence: session.outgoing++,
      }),
      index: indexFrame(body.kind),
    });
  }

  async function flush(session: Session) {
    while (session.pending.length && Date.now() < session.context.expiresAt) {
      const upload = session.pending[0]!;
      upload.id ??= await drive.allocateId();
      if (Date.now() >= session.context.expiresAt) break;
      await drive.writeApproval(upload.id, session.scope, session.context.requestId, upload.index, upload.content);
      session.pending.shift();
    }
  }

  async function frames(scope: string, requestId?: string) {
    const files = await drive.listApprovals(scope, Date.now() - lifetime - skew, requestId);
    const result: Frame[] = [];
    for (const id of files) {
      const frame = parseFrame(await drive.readApproval(id), scope);
      if (frame && (!requestId || requestId === frame.requestId)) result.push(frame);
    }
    return result;
  }

  function summary({ requestId, expiresAt }: Summary): Summary {
    return { requestId, expiresAt };
  }

  async function makeSession(active: Scope, request: Summary, responseId: string | null) {
    if (sessions.size >= maxSessions) throw new Error("Too many device approvals are active");
    const context: PairingContext = { ...summary(request), accountId: active.accountId, datasetId: active.connection.datasetId };
    const pairing = await options.createPairing(context, active.role);
    const session: Session = {
      context, role: active.role, scope: scopeId(active), pairing, responseId,
      outgoing: 0, incoming: 1, pending: [], confirmed: false,
    };
    sessions.set(context.requestId, session);
    return session;
  }

  function finish(session: Session, state: ApprovalProgress) {
    session.pairing.close();
    session.terminal = state;
    return state;
  }

  function isCancelled(messages: Frame[], session: Session) {
    return messages.some((frame) => frame.kind === "cancel" && frame.role !== session.role &&
      (frame.responseId === session.responseId || frame.responseId === null));
  }

  async function update(session: Session, active: Scope, code?: string): Promise<ApprovalProgress> {
    const request = summary(session.context);
    const check = async () => {
      if (Date.now() >= request.expiresAt) throw unavailable();
      await options.checkScope(active);
      if (Date.now() >= request.expiresAt) throw unavailable();
    };
    await flush(session);
    if (session.terminal) return session.terminal;
    const messages = (await frames(session.scope, request.requestId)).filter((frame) => frame.expiresAt === request.expiresAt);
    if (Date.now() >= request.expiresAt) return finish(session, { ...request, phase: "expired" });
    if (isCancelled(messages, session)) return finish(session, { ...request, phase: "cancelled" });

    const { pairing } = session;
    if (session.role === "new" && !session.responseId) {
      const response = messages.find((frame) => frame.kind === "response");
      if (response?.kind === "response") {
        await pairing.connect(response.offer);
        session.responseId = response.responseId;
      }
      if (isCancelled(messages, session)) return finish(session, { ...request, phase: "cancelled" });
    }

    const remote = messages.filter((frame) => frame.role !== session.role && frame.responseId === session.responseId);
    for (;;) {
      const framesAtSequence = remote.filter((frame) => frame.sequence === session.incoming);
      const frame = framesAtSequence[0];
      if (!frame) break;
      if (framesAtSequence.some((other) => canonical(other) !== canonical(frame)))
        throw new Error("Device approval messages disagree");
      if (frame.kind === "events") {
        for (const event of frame.events) await pairing.receive(event);
      } else if (frame.kind === "key") session.encryptedKey = frame.event;
      else throw new Error("Unexpected device approval message");
      session.incoming++;
    }
    if (pairing.cancelled()) return finish(session, { ...request, phase: "cancelled" });
    if (code !== undefined && !session.confirmed) {
      if (pairing.code() !== code) throw new Error("Device approval code changed. Compare the codes again.");
      await pairing.confirm(code);
      session.confirmed = true;
    }
    const events = pairing.takeEvents();
    if (events.length) queue(session, { kind: "events", events });
    await flush(session);

    if (session.confirmed && pairing.verified() && session.role === "connected") {
      const key = (await options.readKey(active.connection)).slice();
      try {
        await check();
        const event = await pairing.sealKey(key);
        await check();
        queue(session, { kind: "key", event });
        const result = finish(session, { ...request, phase: "complete" });
        await flush(session);
        return result;
      } finally {
        key.fill(0);
      }
    }
    if (session.encryptedKey) {
      if (!session.confirmed || !pairing.verified()) throw new Error("Device approval is incomplete");
      await check();
      const key = await pairing.openKey(session.encryptedKey);
      try {
        const preview = await options.join(active.connection, key, check);
        return finish(session, preview ? { ...request, phase: "preview", preview } : { ...request, phase: "complete" });
      } catch (error) {
        close(session);
        throw error;
      } finally {
        key.fill(0);
      }
    }

    const shown = pairing.code();
    if (session.confirmed) return { ...request, phase: "confirmed" };
    return shown ? { ...request, phase: "compare", code: shown } : { ...request, phase: "waiting" };
  }

  async function updateOrClose(session: Session, active: Scope, code?: string) {
    try {
      return await update(session, active, code);
    } catch (error) {
      if (!(error instanceof TemporarySyncError) && !session.terminal) close(session);
      throw error;
    }
  }

  async function command(command: DeviceApprovalCommand, active: Scope): Promise<DeviceApprovalState> {
    const binding = scopeId(active);
    for (const session of sessions.values()) {
      if (session.scope !== binding || (Date.now() >= session.context.expiresAt &&
          (!("requestId" in command) || command.requestId !== session.context.requestId))) close(session);
    }
    if (!("requestId" in command)) {
      if (command.type === "list") {
        if (active.role !== "connected") throw unavailable();
        const messages = await frames(binding);
        const ended = new Set(messages.filter((frame) => frame.kind === "cancel" || frame.kind === "key").map((frame) => frame.requestId));
        const open = new Map<string, Summary>();
        for (const frame of messages) {
          if (frame.kind === "request" && !ended.has(frame.requestId)) open.set(frame.requestId, summary(frame));
        }
        return { phase: "list", requests: [...open.values()].sort((a, b) => b.expiresAt - a.expiresAt) };
      }
      if (active.role !== "new") throw unavailable();
      let session = [...sessions.values()].find((item) => item.role === "new" && !item.terminal);
      if (!session) {
        session = await makeSession(active, { requestId: await options.newId(), expiresAt: Date.now() + lifetime }, null);
        queue(session, { kind: "request", offer: session.pairing.offer });
      }
      return updateOrClose(session, active);
    }

    const { requestId } = command;
    if (!idPattern.test(requestId)) throw unavailable();
    let session = sessions.get(requestId);
    if (session && Date.now() >= session.context.expiresAt) {
      close(session);
      return { ...summary(session.context), phase: "expired" };
    }
    if (!session && command.type === "inspect" && active.role === "connected") {
      const messages = await frames(binding, requestId);
      const requests = messages.filter((frame) => frame.kind === "request");
      const request = requests[0];
      if (!request || request.kind !== "request" || requests.some((frame) => canonical(frame) !== canonical(request)) ||
          messages.some((frame) => frame.kind === "cancel" || frame.kind === "key")) throw unavailable();
      session = await makeSession(active, request, await options.newId());
      try {
        await session.pairing.connect(request.offer);
        queue(session, { kind: "response", offer: session.pairing.offer });
      } catch (error) {
        close(session);
        throw error;
      }
    }
    if (!session || (!session.terminal && active.role !== session.role)) throw unavailable();
    if (command.type === "cancel" && !session.terminal) {
      session.pending.length = 0;
      queue(session, { kind: "cancel" });
      finish(session, { ...summary(session.context), phase: "cancelled" });
    }
    return updateOrClose(session, active, command.type === "approve" ? command.code : undefined);
  }

  return { command, reset: () => { for (const session of sessions.values()) close(session); } };
}
