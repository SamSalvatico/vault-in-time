import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { setPensionPreference } from "@financial-life/data/portable/pensions";
export default async function routes(
  app: FastifyInstance,
  { db }: RouteOptions,
) {
  app.put<{ Body: { screen: "overview" | "reports"; enabled: boolean } }>(
    "/api/preferences/pensions",
    {
      config: { financialReadOnly: true },
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["screen", "enabled"],
          properties: {
            screen: { enum: ["overview", "reports"] },
            enabled: { type: "boolean" },
          },
        },
      },
    },
    ({ body }) => {
      setPensionPreference(db, body.screen, body.enabled);
      return body;
    },
  );
}
