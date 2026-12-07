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
function isDatasetRoute(url = "") {
  return url.startsWith("/api/") && url !== "/api/health" &&
    url !== appLanguagePath && !url.startsWith("/api/access/");
}

export function trackDatasetHandlers(app: FastifyInstance, db: RouteOptions["db"]) {
  const generations = new WeakMap<FastifyRequest, string>();
  let active = 0;
  let exchanges = 0;
  app.addHook("onRoute", (route) => {
    const readMethods = ["GET", "HEAD", "OPTIONS"];
    if (!isDatasetRoute(route.url) || [route.method].flat().every(method => readMethods.includes(method))) return;
    const handler = route.handler;
    route.handler = async function (request, reply) {
      if (readMethods.includes(request.method)) return handler.call(this, request, reply);
      const current = datasetGeneration(db),
        provided = request.headers["x-dataset-generation"];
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
      if (financialReadOnly) return handler.call(this, request, reply);
      if (!syncControl && replicaStatus(db).blocked)
        throw new DomainError(
          "Financial data is read-only until sync conflicts are resolved.",
          409,
          undefined,
          "sync_read_only",
        );
      const exclusive = syncExchange || route.url === "/api/backups/restore";
      if ((exclusive && active) || (!syncControl && exchanges))
        throw new DomainError(
          "Another write is pending. Wait for it to finish, then retry.",
          409,
          undefined,
          "dataset_busy",
        );
      active++;
      if (syncExchange) exchanges++;
      try {
        const result = await handler.call(this, request, reply);
        if (exclusive) generations.set(request, datasetGeneration(db));
        return result;
      } finally {
        // A client can disconnect before its accepted operation finishes.
        active--;
        if (syncExchange) exchanges--;
      }
    };
  });
  return generations;
}

export default async function (app: FastifyInstance, { db, sync, generations }: RouteOptions & {
  generations: WeakMap<FastifyRequest, string>;
}) {
  app.addHook("onRequest", async (request) => {
    if (isDatasetRoute(request.routeOptions.url)) generations.set(request, datasetGeneration(db));
  });
  app.addHook("onSend", async (request, reply, payload) => {
    if (isDatasetRoute(request.routeOptions.url) && reply.statusCode < 400) {
      const observed = generations.get(request) ?? datasetGeneration(db);
      reply.header("x-dataset-generation", observed);
      if (sync?.isAutomaticSyncGeneration?.(observed))
        reply.header("x-dataset-change", "automatic-sync");
    }
    return payload;
  });
}
