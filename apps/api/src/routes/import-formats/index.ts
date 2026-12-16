import type { FastifyInstance } from "fastify";
import { listBrokerFormats, saveBrokerFormat } from "@financial-life/data/node/broker-import-formats";
import { brokerFormatSchema } from "../../route-schemas.ts";
import type { RouteOptions } from "../../routes.ts";

type Body = { name: string; format: unknown; notes?: unknown };

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.get("/api/import-formats", async () => listBrokerFormats(db));
  app.post<{ Body: Body }>("/api/import-formats", { schema: { body: brokerFormatSchema(false) } }, async (request, reply) =>
    reply.code(201).send(saveBrokerFormat(db, request.body)));
}
