import type { FastifyInstance } from "fastify";
import { isSamplePortfolioEnabled, setSamplePortfolioEnabled } from "@financial-life/data/portable/sample-portfolio-preference";
import type { RouteOptions } from "../../routes.ts";

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  const path = "/api/preferences/sample-portfolio";
  app.get(path, () => ({ enabled: isSamplePortfolioEnabled(db) }));
  app.put<{ Body: { enabled: boolean } }>(path, {
    config: { financialReadOnly: true },
    schema: { body: {
      type: "object", required: ["enabled"], additionalProperties: false,
      properties: { enabled: { type: "boolean" } },
    } },
  }, ({ body: { enabled } }) => {
    setSamplePortfolioEnabled(db, enabled);
    return { enabled };
  });
}
