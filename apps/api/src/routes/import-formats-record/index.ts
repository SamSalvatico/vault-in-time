import type { FastifyInstance } from "fastify";
import { deleteBrokerFormat, saveBrokerFormat } from "@financial-life/data/node/broker-import-formats";
import { brokerFormatSchema } from "../../route-schemas.ts";
import type { RouteOptions } from "../../routes.ts";

type Params = { id: string };
type Body = { name?: string; format?: unknown; notes?: unknown };
const path = "/api/import-formats/:id";

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.patch<{ Params: Params; Body: Body }>(path, { schema: { body: brokerFormatSchema(true) } }, async ({ params, body }) =>
    saveBrokerFormat(db, body, params.id));
  app.delete<{ Params: Params }>(path, async ({ params }, reply) => {
    deleteBrokerFormat(db, params.id);
    return reply.code(204).send();
  });
}
