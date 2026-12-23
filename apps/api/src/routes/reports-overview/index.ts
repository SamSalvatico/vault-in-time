import type { FastifyInstance } from "fastify";
import type { RouteOptions } from "../../routes.ts";
import { portfolioOverviewAt } from "@financial-life/data/node/reports";

export default async function routes(app: FastifyInstance, { db }: RouteOptions) {
  app.get<{ Querystring: { date?: string; includePensions?: string } }>("/api/reports/overview", async request => {
    return portfolioOverviewAt(db, request.query.date ?? "", request.query.includePensions === "true");
  });
}
