import type { FastifyInstance } from "fastify";
import type Database from "better-sqlite3";
import { DomainError, assetTypes as supportedAssetTypes } from "@financial-life/domain/contracts";
import type { AssetType, ReportFilter } from "@financial-life/domain/contracts";
import { createMetadata, listInstrumentsWithTaxSettings, listRecords, mutateRecord, saveBatch, saveManualTransaction } from "@financial-life/data/node/records";
import { saleTaxRateOverrides } from "@financial-life/data/portable/sale-tax";
import type { Collection } from "@financial-life/data/node/records";
import { rowSchema } from "./route-schemas.ts";
export type RouteOptions = { access: import("./access.ts").AppAccess; db: Database.Database; sync?: import("./sync/desktop.ts").DesktopSync; appLanguagePreference?: import("./app-language-preference.ts").AppLanguagePreference };

export function reportQuery(url: string): { params: URLSearchParams; filter: ReportFilter } {
  const params = new URLSearchParams(url.split("?")[1] || "");
  const array = (key: string) => params.getAll(key).flatMap(value => value.split(",")).filter(Boolean);
  const assetTypes = array("assetTypes");
  if (assetTypes.some(value => !supportedAssetTypes.includes(value as AssetType))) throw new DomainError("Unknown asset type");
  if (params.has("includeCash") && !["true", "false"].includes(params.get("includeCash")!)) throw new DomainError("includeCash must be true or false");
  return { params, filter: { includePensions: params.get("includePensions") === "true", accountIds: array("accountIds"), assetTypes: assetTypes as AssetType[], includeCash: params.get("includeCash") !== "false" } };
}

export function collectionRoutes(app: FastifyInstance, db: Database.Database, kind: Exclude<Collection, "openingPositions">) {
  const path = "/api/" + kind;
  app.get(path, async (request) => {
    if (kind === "instruments") {
      const rates = saleTaxRateOverrides(db);
      return listInstrumentsWithTaxSettings(db).map(instrument => ({ ...instrument, saleTaxRateOverride: rates.get(instrument.id) }));
    }
    const query = request.query as Record<string, string>;
    return listRecords(db, kind).filter(
      (row) =>
        (!query.from || !("date" in row) || row.date >= query.from) &&
        (!query.to || !("date" in row) || row.date <= query.to) &&
        (!query.accountId ||
          !("accountId" in row) ||
          row.accountId === query.accountId) &&
        (!query.instrumentId ||
          !("instrumentId" in row) ||
          row.instrumentId === query.instrumentId),
    );
  });
  app.post(
    path,
    { schema: { body: rowSchema(kind) } },
    async (request, reply) => {
      const body = request.body as Record<string, unknown>;
      const record =
        kind === "accounts" || kind === "instruments"
          ? createMetadata(db, kind, body)
          : kind === "transactions" ? saveManualTransaction(db, body as any)
          : saveBatch(db, { kind, rows: [body as any] }, false).records[0];
      return reply.code(201).send(record);
    },
  );
}

export function mutationRoutes(app: FastifyInstance, db: Database.Database, kind: Exclude<Collection, "openingPositions">) {
  const path = "/api/" + kind;
  const suffix =
    kind === "prices"
      ? "/:instrumentId/:date"
      : kind === "cash"
        ? "/:accountId/:date"
        : "/:id";
  const keys = (params: Record<string, string>) =>
    kind === "prices"
      ? [params.instrumentId, params.date]
      : kind === "cash"
        ? [params.accountId, params.date]
        : [params.id];
  app.patch(
    path + suffix,
    { schema: { body: rowSchema(kind, true) } },
    async (request) => {
      const { expectedAmount, ...patch } = request.body as Record<string, unknown>;
      return mutateRecord(
        db,
        kind,
        keys(request.params as Record<string, string>),
        patch,
        typeof expectedAmount === "string" ? expectedAmount : undefined,
      );
    },
  );
  app.delete(path + suffix, async (request, reply) => {
    mutateRecord(db, kind, keys(request.params as Record<string, string>));
    return reply.code(204).send();
  });
}
