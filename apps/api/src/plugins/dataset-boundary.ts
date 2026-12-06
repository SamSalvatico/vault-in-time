import type { FastifyInstance, FastifyRequest } from "fastify";
import type { RouteOptions } from "../routes.ts";
import { datasetGeneration } from "@financial-life/data/node/backups";
import { DomainError } from "@financial-life/domain/contracts";
import { replicaStatus } from "@financial-life/sync/local";
import { appLanguagePath } from "../app-language-preference.ts";
declare module "fastify" {
  interface FastifyContextConfig {
    syncControl?: boolean;
    syncExchange?: boolean;
    financialReadOnly?: boolean;
  }
}
export default async function (app: FastifyInstance, { db, sync }: RouteOptions) {
  const generations = new WeakMap<FastifyRequest, string>(),
    active = new Set<FastifyRequest>(),
    exchanges = new Set<FastifyRequest>();
  const excluded = (request:FastifyRequest) => request.routeOptions.url === "/api/health" || request.routeOptions.url === appLanguagePath || request.routeOptions.url?.startsWith("/api/access/");
  app.addHook("onRequest", async (request) => {
    if(excluded(request))return;
    generations.set(request, datasetGeneration(db));
  });
  app.addHook("preHandler", async (request) => {
    if (!request.url.startsWith("/api/") || excluded(request)) return;
    const current = datasetGeneration(db),
      provided = request.headers["x-dataset-generation"];
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      if (
        generations.get(request) !== current ||
        (provided !== undefined && provided !== current)
      )
        throw new DomainError(
          "The dataset was replaced. Reload current data and start a new form or preview.",
          409,
          undefined,
          "dataset_replaced",
        );
      const { syncControl, syncExchange, financialReadOnly } =
        request.routeOptions.config;
      if (financialReadOnly) return;
      if (!syncControl && replicaStatus(db).blocked)
        throw new DomainError(
          "Financial data is read-only until sync conflicts are resolved.",
          409,
          undefined,
          "sync_read_only",
        );
      if (
        ((syncExchange ||
          request.routeOptions.url === "/api/backups/restore") &&
          active.size) ||
        (!syncControl && exchanges.size)
      )
        throw new DomainError(
          "Another write is pending. Wait for it to finish, then retry.",
          409,
          undefined,
          "dataset_busy",
        );
      active.add(request);
      if (syncExchange) exchanges.add(request);
    }
  });
  app.addHook("onSend", async (request, reply, payload) => {
    if (request.url.startsWith("/api/") && !excluded(request) && reply.statusCode < 400) {
      const observed = request.routeOptions.url === "/api/backups/restore" || request.routeOptions.config.syncExchange
        ? datasetGeneration(db)
        : (generations.get(request) ?? datasetGeneration(db));
      reply.header("x-dataset-generation", observed);
      if (sync?.isAutomaticSyncGeneration?.(observed))
        reply.header("x-dataset-change", "automatic-sync");
    }
    return payload;
  });
  app.addHook("onResponse", async (request) => {
    active.delete(request);
    exchanges.delete(request);
  });
}
