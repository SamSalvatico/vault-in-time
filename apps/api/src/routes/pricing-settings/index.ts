import type { FastifyInstance } from "fastify";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";
import { DomainError } from "@financial-life/domain/contracts";
import type { RouteOptions } from "../../routes.ts";

type Action =
  | { action: "save-key"; key: string }
  | { action: "save-gap"; days: number }
  | { action: "publish-shared-key"; revision: string; localKeyRevision: number; confirm: true }
  | { action: "remove-shared-key"; revision: string; confirm: true }
  | { action: "refresh-shared-key" }
  | { action: "remove-local-key" | "use-local-key" | "use-shared-key" };

const command = (action: Action["action"], fields: Record<string, object> = {}) => ({
  type: "object",
  required: ["action", ...Object.keys(fields)],
  additionalProperties: false,
  properties: { action: { const: action }, ...fields },
});

export default async function (app: FastifyInstance, { db, sync }: RouteOptions) {
  const settings = createPricingSettings(db);
  const path = "/api/pricing-settings";
  const status = () => ({ ...settings.status(), share: sync?.pricingShareStatus?.() ?? null });
  const confirmation = { revision: { type: "string", pattern: "^[a-f0-9]{64}$" }, confirm: { const: true } };

  app.get(path, async (_request, reply) => reply.header("Cache-Control", "no-store").send(status()));
  app.post<{ Body: Action }>(path, {
    bodyLimit: 4096,
    config: { financialReadOnly: true },
    schema: { body: { oneOf: [
      command("save-key", { key: { type: "string" } }),
      command("save-gap", { days: { type: "number" } }),
      command("remove-local-key"),
      command("use-local-key"),
      command("use-shared-key"),
      command("refresh-shared-key"),
      command("publish-shared-key", { ...confirmation, localKeyRevision: { type: "integer", minimum: 0 } }),
      command("remove-shared-key", confirmation),
    ] } },
  }, async ({ body }) => {
    switch (body.action) {
      case "save-key": settings.saveLocalKey(body.key); break;
      case "save-gap": settings.saveGap(body.days); break;
      case "remove-local-key": settings.removeLocalKey(); break;
      case "use-local-key": settings.use("local"); break;
      case "use-shared-key": settings.use("shared"); break;
      case "refresh-shared-key":
      case "publish-shared-key":
      case "remove-shared-key": {
        const message = "Could not reach the shared EODHD key. Check your Drive connection and retry.";
        try {
          if (!sync?.pricingShareStatus?.().available) throw new Error();
          if (body.action === "refresh-shared-key") await sync.changePricingShare("refresh");
          else if (body.action === "publish-shared-key") await sync.changePricingShare("publish", body.revision, body.localKeyRevision);
          else await sync.changePricingShare("remove", body.revision);
        } catch (error) {
          if (error instanceof DomainError) throw error;
          throw new DomainError(message, 409, [{ message, messageKey: "pricingShareRetry" }]);
        }
        break;
      }
    }
    return status();
  });
}
