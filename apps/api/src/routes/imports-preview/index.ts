import type { BrokerImportRequest } from "@financial-life/domain/broker-import";
import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { previewImport } from "@financial-life/data/node/imports";
import type { ImportReviewRequest } from "@financial-life/domain/imports";
import { importSchema } from "../../route-schemas.ts";
export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.post("/api/imports/preview", { schema: { body: importSchema(false) } }, async (request, reply) => previewImport(db, request.body as ImportReviewRequest | BrokerImportRequest));
}
