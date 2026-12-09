import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  const settings = createPricingSettings(db);
  app.get("/api/eodhd/status", async () => ({ configured: settings.status().configured }));
}
