import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { syncAction } from "../../sync/routes.ts";

export default async function (app: FastifyInstance, options: RouteOptions) {
  syncAction(app, options, "device-approval");
}
