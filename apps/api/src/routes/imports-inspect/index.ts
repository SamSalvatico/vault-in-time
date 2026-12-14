import type { FastifyInstance } from "fastify";
import type { BrokerCsvDelimiter } from "@financial-life/domain/broker-import";
import { inspectBrokerCsv } from "@financial-life/data/node/broker-csv";
import { brokerInspectSchema } from "../../route-schemas.ts";

type Body = { csv: string; delimiter?: BrokerCsvDelimiter; headerRow?: number };

export default async function routes(app: FastifyInstance) {
  app.post<{ Body: Body }>("/api/imports/inspect", { schema: { body: brokerInspectSchema } }, async ({ body }) =>
    inspectBrokerCsv(body.csv, { delimiter: body.delimiter, headerRow: body.headerRow }));
}
