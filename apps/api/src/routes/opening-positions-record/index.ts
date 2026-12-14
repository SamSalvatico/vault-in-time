import type { FastifyInstance } from "fastify";
import { mutateRecord } from "@financial-life/data/node/records";
import type { RouteOptions } from "../../routes.ts";
import type { OpeningPosition } from "@financial-life/domain/contracts";

type Params = { accountId: string; instrumentId: string };
type Patch = Partial<Pick<OpeningPosition, "date" | "quantity" | "remainingCost" | "sourceReference">>;
const path = "/api/opening-positions/:accountId/:instrumentId";

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.patch<{ Params: Params; Body: Patch }>(path, { schema: { body: {
    type: "object",
    additionalProperties: false,
    minProperties: 1,
    properties: {
      date: { type: "string", maxLength: 10 },
      quantity: { type: "string", maxLength: 1000 },
      remainingCost: { type: "string", maxLength: 1000 },
      sourceReference: { type: "string", maxLength: 500 },
    },
  } } }, async ({ params, body }) => mutateRecord(db, "openingPositions", [params.accountId, params.instrumentId], body));
  app.delete<{ Params: Params }>(path, async ({ params }, reply) => {
    mutateRecord(db, "openingPositions", [params.accountId, params.instrumentId]);
    return reply.code(204).send();
  });
}
