import type { FastifyInstance } from "fastify";
import { DomainError } from "@financial-life/domain/contracts";
import type { RouteOptions } from "../routes.ts";
import {verifyAction} from "../access-http.ts";
import type { DeviceApprovalCommand } from "@financial-life/sync/presentation";
const text = { type: "string", minLength: 1, maxLength: 200 },
  confirmation = { type: "boolean" },
  secret = { type: "string", minLength: 1, maxLength: 100 };
const requestId = { type: "string", pattern: "^[a-f0-9]{32}$" };
const approvalBody = {
  oneOf: [
    { type: { type: "string", enum: ["begin", "list"] } },
    { type: { type: "string", enum: ["inspect", "poll", "cancel"] }, requestId },
    { type: { type: "string", const: "approve" }, requestId, code: { type: "string", pattern: "^[0-9]{4} [0-9]{4} [0-9]{4}$" } },
  ].map(properties => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties })),
};
const actions = {
  discover: { properties: {}, run: (s: Sync) => s.discoverSync() },
  setup: { properties: {}, run: (s: Sync) => s.setupSync() },
  join: { properties: { secret }, run: (s: Sync, b: any) => s.joinWithCode(b.secret) },
  "reveal-code": { properties: {}, run: (s: Sync) => s.revealSyncCode() },
  "rotate-code": { properties: { confirmed: { ...confirmation, const: true } }, run: (s: Sync) => s.rotateSyncCode() },
  "trash-history": {
    properties: { folderId: text, confirmed: { ...confirmation, const: true } },
    run: (s: Sync, body: unknown) => s.trashSyncHistory((body as { folderId: string }).folderId),
  },
  "enroll/confirm": {
    properties: { token: text, confirmed: { ...confirmation, const: true } },
    run: (s: Sync, body: unknown) => {
      const { token, confirmed } = body as { token: string; confirmed: boolean };
      return s.confirmEnrollment(token, confirmed);
    },
  },
  "join/preview": {
    properties: { secret },
    run: (s: Sync, b: any) => s.previewDiscoveredJoin(b.secret),
  },
  "join/confirm": {
    properties: { token: text, confirmed: confirmation },
    run: (s: Sync, b: any) => s.confirmJoin(b.token, b.confirmed),
  },
  now: { properties: {}, run: (s: Sync) => s.startSync() },
  "device-approval": {
    properties: {},
    run: (s: Sync, body: unknown) => s.deviceApproval(body as DeviceApprovalCommand),
  },
  "automatic-exchange": {
    properties: { onOpen: confirmation },
    run: (s: Sync, body: unknown) => s.syncAutomatically((body as { onOpen?: boolean }).onOpen),
  },
  "automatic-setting": {
    properties: { enabled: confirmation },
    run: (s: Sync, body: unknown) => s.setAutomaticSync((body as { enabled: boolean }).enabled),
  },
  resolve: {
    properties: {
      token: text,
      changes: { type: "array", maxItems: 100000, items: { type: "object" } },
    },
    run: (s: Sync, b: any) => s.resolve(b.token, b.changes),
  },
  "replacement/preview": {
    properties: { source: text },
    run: (s: Sync, b: any) => s.prepareReplacement(b.source),
  },
  "replacement/confirm": {
    properties: { token: text, confirmed: confirmation },
    run: (s: Sync, b: any) => s.publishReplacement(b.token, b.confirmed),
  },
  cancel: {
    properties: { token: text },
    run: (s: Sync, b: any) => s.cancelSetup(b.token),
  },
  "restore-key": {
    properties: { secret },
    run: (s: Sync, b: any) => s.restoreKey(b.secret),
  },
  "sign-in": { properties: {}, run: (s: Sync) => s.signIn() },
  "sign-out": { properties: {}, run: (s: Sync) => s.signOut() },
};
type Sync = NonNullable<RouteOptions["sync"]>;
export type Action = keyof typeof actions;
const localOnly = new Set<Action>([
  "reveal-code",
  "automatic-setting",
  "cancel",
  "restore-key",
  "sign-in",
  "sign-out",
]);
export function syncAction(
  app: FastifyInstance,
  { sync, access }: RouteOptions,
  action: Action,
) {
  const spec = actions[action];
  app.post(
    "/api/sync/" + action,
    {
      config: { syncControl: true, syncExchange: !localOnly.has(action) },
      bodyLimit: action === "device-approval" ? 1024 : 128 * 1024 * 1024,
      schema: {
        body: action === "device-approval" ? approvalBody : {
          type: "object",
          additionalProperties: false,
          required: action === "cancel" || action === "automatic-exchange" ? [] : Object.keys(spec.properties),
          properties: spec.properties,
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!sync) throw new DomainError("Sync is unavailable", 503);
      try {
        if(action==='now')return await sync.startSync(()=>verifyAction(access,request));
        const approval = action === "device-approval" && (request.body as DeviceApprovalCommand).type === "approve";
        if (approval || action === "setup" || action === "join/confirm" || action === "replacement/confirm" ||
            action === "reveal-code" || action === "rotate-code" || action === "trash-history")
          await verifyAction(access, request);
        const result = await spec.run(sync, request.body);
        if (action === "enroll/confirm" || (action === "setup" && result && "action" in result && result.action === "synced"))
          access.recordEvent("sync_setup_completed");
        if (action === "reveal-code") access.recordEvent("sync_code_revealed");
        if (approval && result && "phase" in result && (result.phase === "confirmed" || result.phase === "complete")) access.recordEvent("sync_device_approved");
        if (action === "replacement/confirm" || action === "join/confirm") access.recordEvent("sync_dataset_replaced");
        if (action === "rotate-code") access.recordEvent("sync_code_rotated");
        if (action === "trash-history") access.recordEvent("sync_history_trashed");
        return result;
      } catch (error) {
        if(error instanceof DomainError)throw error;
        throw new DomainError(
          error instanceof Error
            ? error.message
            : "Sync failed; local data was retained",
          409,
          undefined,
          "sync_failed",
        );
      }
    },
  );
}
export function syncRead(
  app: FastifyInstance,
  { sync, access }: RouteOptions,
  action:
    | "status"
    | "account"
    | "resolution"
    | "recoveries"
    | "recoveries/:id",
) {
  app.get("/api/sync/" + action, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!sync) throw new DomainError("Sync is unavailable", 503);
    if (action === "status") return sync.status();
    if (action === "account") return sync.googleAccount();
    if (action === "resolution") return sync.resolution();
    if (action === "recoveries") return sync.recoveryCopies();
    await verifyAction(access,request);
    try {
      return sync.exportRecovery((request.params as { id: string }).id);
    } catch {
      throw new DomainError("Recovery copy was not found", 404);
    }
  });
}
