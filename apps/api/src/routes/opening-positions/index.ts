import type { FastifyInstance } from "fastify";
import { listRecords } from "@financial-life/data/node/records";
import type { RouteOptions } from "../../routes.ts";

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.get("/api/opening-positions", async () => listRecords(db, "openingPositions"));
}
