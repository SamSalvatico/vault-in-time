import Fastify from "fastify";
import { createDesktopSync } from "./sync/desktop.ts";
import type { DesktopSync } from "./sync/desktop.ts";
import type { FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import type Database from "better-sqlite3";
import autoload from "@fastify/autoload";
import { fileURLToPath } from "node:url";
import type { AppLanguagePreference } from "./app-language-preference.ts";
import { trackDatasetHandlers } from "./plugins/dataset-boundary.ts";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";

type AppOptions = {
  access: import("./access.ts").AppAccess;
  db: Database.Database;
  sync?: DesktopSync;
  app?: FastifyInstance;
  uiDirectory?: string;
  allowedHosts?: string[];
  developmentOrigins?: string[];
  appLanguagePreference?: AppLanguagePreference;
};
export function createServer() {
  return Fastify({
    logger: {level: "silent", redact: ['req.headers.cookie', 'res.headers["set-cookie"]', 'req.headers["x-app-pin"]', 'req.headers["x-app-proof"]', 'req.headers["x-app-csrf"]', 'req.body.key', 'proof', '*.proof', '*.pin', '*.currentPin', '*.nextPin', '*.confirmation', '*.capability']},
    ajv: {
      customOptions: {
        coerceTypes: false,
        removeAdditional: false,
        allErrors: true,
      },
    },
  });
}
export function buildApp({
  db,
  access,
  sync = createDesktopSync(db),
  uiDirectory,
  allowedHosts = ["localhost", "localhost:80", "127.0.0.1", "[::1]"],
  developmentOrigins = [],
  appLanguagePreference,
  app = createServer(),
}: AppOptions) {
  const base = new URL("./", import.meta.url);
  createPricingSettings(db).initializeGap(process.env.EODHD_MIN_PRICE_DATE_GAP_DAYS);
  const generations = trackDatasetHandlers(app, db);
  app.register(autoload, {
    dir: fileURLToPath(new URL("plugins", base)),
    encapsulate: false,
    forceESM: true,
    options: { db, sync, access, allowedHosts, developmentOrigins, generations },
  });
  app.register(autoload, {
    dir: fileURLToPath(new URL("routes", base)),
    dirNameRoutePrefix: false,
    forceESM: true,
    options: { db, sync, access, appLanguagePreference },
  });
  if (uiDirectory) app.register(fastifyStatic, {
    root: uiDirectory,
    setHeaders(reply) {
      reply.header("Content-Security-Policy", "frame-ancestors 'none'");
      reply.header("X-Frame-Options", "DENY");
    },
  });
  return app;
}
