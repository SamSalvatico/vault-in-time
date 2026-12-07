import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { resolve } from "node:path";
import { buildApp, createServer } from "./app.ts";
import { openDesktopDatabase } from "./desktop-database.ts";
import type { openDatabase } from "@financial-life/data/node/db";
import { loadServerEnvironment } from "./env.ts";
import { repositoryRoot, defaultDatabasePath, uiDirectory } from './paths.ts';
import {createAppAccess} from "./access.ts";
import {listenerHosts} from "./access-http.ts";
import {acquireDatasetOwnership} from "./dataset-ownership.ts";

export async function runServer({
  loadDatabase = openDesktopDatabase,
  developmentOrigins: selectedDevelopmentOrigins,
}: {
  loadDatabase?: (path: string) => ReturnType<typeof openDatabase> | Promise<ReturnType<typeof openDatabase>>;
  developmentOrigins?: string[];
} = {}) {
const server = createServer();
await loadServerEnvironment(server);
const ownership=acquireDatasetOwnership(resolve(repositoryRoot, process.env.FINANCIAL_LIFE_DB || defaultDatabasePath));
const {databasePath}=ownership;
const launched = process.env.FINANCIAL_LIFE_LAUNCHER === "1";
try {
if (launched) console.log("Vault In Time: preparing database");
const db = await loadDatabase(databasePath);
const access=createAppAccess({statePath:databasePath+".access/state.json"});
const automaticPort = launched && process.env.PORT === "auto";
const port = automaticPort ? 3000 : Number(process.env.PORT || 3000);
const brandedHostname = "vault-in-time.localhost";
const developmentOrigins = selectedDevelopmentOrigins ?? (process.env.FINANCIAL_LIFE_DEV ? ["http://127.0.0.1:5173", "http://localhost:5173"] : []);
const allowedHosts: string[] = [];
const app = buildApp({
  access,
  app: server,
  db,
  uiDirectory,
  allowedHosts,
  developmentOrigins,
  appLanguagePreference: launched && process.env.FINANCIAL_LIFE_APP_LANGUAGE_PATH ? {
    path: process.env.FINANCIAL_LIFE_APP_LANGUAGE_PATH,
    defaultLanguage: process.env.FINANCIAL_LIFE_APP_LANGUAGE_DEFAULT === "it" ? "it" : "en",
  } : undefined,
});
const ipv6 = launched && process.env.FINANCIAL_LIFE_BRANDED_HOST === "1"
  ? createHttpServer((request, response) => {
      response.once("finish", () => {
        // A request that finishes during shutdown can leave a newly idle keep-alive socket.
        if (closing) ipv6?.closeIdleConnections();
      });
      app.routing(request, response);
    })
  : undefined;
if (ipv6) {
  app.addHook("preClose", async () => {
    if (ipv6.listening) await new Promise<void>((resolve, reject) => {
      ipv6.close(error => error ? reject(error) : resolve());
    });
  });
}
let closing: Promise<void> | undefined;
function close() {
  return closing ??= (async () => {
    try { await app.close(); }
    finally { try { access.close();db.close(); } finally { ownership.close(); } }
  })();
}
function shutdown() {
  void close().then(() => process.exit(0), () => process.exit(1));
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, shutdown);
if (launched) {
  // The launcher owns this pipe. Its unexpected exit must not leave a server behind.
  process.stdin.once("end", shutdown);
  process.stdin.once("error", shutdown);
  process.stdin.resume();
}

async function listen() {
  const ports = automaticPort ? [...Array.from({ length: 10 }, (_, offset) => port + offset), 0] : [port];
  for (const candidate of ports) {
    if (closing) return;
    try {
      return await app.listen({ port: candidate, host: "127.0.0.1" });
    } catch (error) {
      if (!automaticPort || candidate === 0 || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
}

try {
  await app.ready();
  const address = await listen();
  if (address) {
    const browser = new URL(address);
    // A browser may connect over IPv6 first. Only advertise the name when this server owns that address too.
    if (ipv6 && !closing) {
      try {
        ipv6.listen({ host: "::1", port: Number(browser.port || 80), ipv6Only: true });
        await once(ipv6, "listening");
        browser.hostname = brandedHostname;
      } catch {
        // IPv6 is unavailable. The IPv4 listener remains ready for the numeric URL.
      }
    }
    if (!closing) {
      allowedHosts.push(...new Set([...listenerHosts(address), browser.host]));
      access.startLocalControl(address, [...developmentOrigins, browser.origin]);
      console.log(`Financial Life: ${address.replace("127.0.0.1", browser.hostname)}`);
    }
  }
} catch (error) {
  await close();
  throw error;
}

} catch(error) {
  ownership.close();
  throw error;
}
}

if (import.meta.main) await runServer();
