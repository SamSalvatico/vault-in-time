import type { FastifyInstance } from "fastify";
import { DomainError } from "@financial-life/domain/contracts";
import type { RouteOptions } from "../routes.ts";
import {verifyAction} from "../access-http.ts";
const text = { type: "string", minLength: 1, maxLength: 200 },
  confirmation = { type: "boolean" },
  secret = { type: "string", minLength: 1, maxLength: 100 };
const actions = {
  "enroll/confirm": {
    properties: { token: text, suffix: text },
    run: (s: Sync, b: any) => s.confirmEnrollment(b.token, b.suffix),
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
      bodyLimit: 128 * 1024 * 1024,
      schema: {
        body: {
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
        if(action==='join/confirm' || action==='replacement/confirm')await verifyAction(access,request);
        return await spec.run(sync, request.body);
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
    | "resolution"
    | "recoveries"
    | "recoveries/:id",
) {
  app.get("/api/sync/" + action, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!sync) throw new DomainError("Sync is unavailable", 503);
    if (action === "status") return sync.status();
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
