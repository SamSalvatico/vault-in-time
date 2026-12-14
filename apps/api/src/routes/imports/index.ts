import type { BrokerCommitRequest } from "@financial-life/domain/broker-import";
import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { commitImport } from "@financial-life/data/node/imports";
import type { ImportCommitRequest } from "@financial-life/domain/imports";
import { importSchema } from "../../route-schemas.ts";
export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.post("/api/imports", { schema: { body: importSchema(true) } }, async (request, reply) => reply.code(201).send(commitImport(db, request.body as ImportCommitRequest | BrokerCommitRequest)));
}
