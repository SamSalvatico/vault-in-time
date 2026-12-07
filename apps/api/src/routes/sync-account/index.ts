import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { syncRead } from "../../sync/routes.ts";

export default async function (app: FastifyInstance, options: RouteOptions) {
  syncRead(app, options, "account");
}
