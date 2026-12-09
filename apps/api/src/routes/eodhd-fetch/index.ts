import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { fetchPrices, eodhdProvider } from "../../services/eodhd.ts";
import { selectedBody } from "../../route-schemas.ts";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";
export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  const settings = createPricingSettings(db);
  app.post("/api/eodhd/fetch", { schema: { body: selectedBody } }, async request => {
    const {date,ids} = request.body as {date:string;ids:string[]};
    const key = settings.selectedKey() ?? "";
    const gap = settings.gap();
    return fetchPrices(db,ids,date,gap,(ticker,exchange,day) => eodhdProvider(key,ticker,exchange,day));
  });
}
