import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import {
  listPensions,
  pensionPreferences,
  savePension,
} from "@financial-life/data/portable/pensions";
import type { PensionCommand } from "@financial-life/domain/pensions";
const text = { type: "string" };
function command(
  kind: string,
  required: string[],
  fields: Record<string, unknown> = {},
) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["kind", ...required],
    properties: {
      kind: { const: kind },
      id: { type: "string", minLength: 1 },
      ...fields,
    },
  };
}
export default async function routes(
  app: FastifyInstance,
  { db }: RouteOptions,
) {
  app.get("/api/pensions", () => ({
    funds: listPensions(db),
    preferences: pensionPreferences(db),
  }));
  app.post<{ Body: PensionCommand }>(
    "/api/pensions",
    {
      schema: {
        body: {
          oneOf: [
            command("fund", ["name"], {
              name: text,
              provider: text,
              notes: text,
            }),
            command("save", ["id", "snapshot"], {
              original: text,
              confirmed: { type: "boolean" },
              snapshot: {
                type: "object",
                additionalProperties: false,
                required: ["date", "contributions", "withdrawals", "value"],
                properties: {
                  date: text,
                  contributions: text,
                  withdrawals: text,
                  value: text,
                },
              },
            }),
            command("delete", ["id", "date"], { date: text }),
            command("close", ["id", "date", "finalWithdrawal"], {
              date: text,
              finalWithdrawal: text,
            }),
            command("reopen", ["id"]),
          ],
        },
      },
    },
    ({ body }) => savePension(db, body),
  );
}
