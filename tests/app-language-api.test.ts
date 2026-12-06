import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openDatabase } from "@financial-life/data/node/db";
import { createAppAccess } from "../apps/api/src/access.ts";
import { buildApp } from "../apps/api/src/app.ts";

const url = "/api/preferences/app-language";
const local = { host: "localhost", origin: "http://localhost" };

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "app-language-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "app-language");
  function start(installation = true, host = "localhost") {
    const db = openDatabase(":memory:");
    const access = createAppAccess({ statePath: join(directory, "access.json") });
    const app = buildApp({
      db, access, allowedHosts: [host],
      appLanguagePreference: installation ? { path, defaultLanguage: "it" } : undefined,
    });
    t.after(async () => { await app.close(); access.close(); db.close(); });
    return app;
  }
  return { path, start };
}

test("the locked preference is independent of sessions, server restarts and addresses", async t => {
  const { start } = fixture(t);
  const app = start();
  const initial = await app.inject({ url, headers: local });
  assert.equal(initial.statusCode, 200);
  assert.equal(initial.headers["x-dataset-generation"], undefined);
  assert.deepEqual(initial.json(), { mode: "installation", language: "it" });
  assert.equal((await app.inject({ method: "PUT", url, headers: local, payload: { language: "en" } })).statusCode, 204);
  const restarted = start(true, "127.0.0.1:8412");
  assert.deepEqual((await restarted.inject({ url, headers: { host: "127.0.0.1:8412" } })).json(), { mode: "installation", language: "en" });
  assert.equal((await app.inject({ url: "/api/accounts", headers: local })).statusCode, 401);
});

test("preference writes require the local origin and a single supported language", async t => {
  const { start } = fixture(t);
  const app = start();
  for (const headers of [{ host: "localhost" }, { ...local, origin: "https://other.invalid" }, { ...local, "sec-fetch-site": "cross-site" }]) {
    assert.equal((await app.inject({ method: "PUT", url, headers, payload: { language: "en" } })).statusCode, 403);
  }
  for (const payload of [{ language: "de" }, { language: "en", extra: true }, { language: ["en"] }]) {
    assert.equal((await app.inject({ method: "PUT", url, headers: local, payload })).statusCode, 400);
  }
});

test("corrupt preferences use the installation default and standalone mode keeps it intact", async t => {
  const { path, start } = fixture(t);
  writeFileSync(path, "unsupported");
  const browser = start(false);
  assert.deepEqual((await browser.inject({ url, headers: local })).json(), { mode: "browser" });
  assert.equal((await browser.inject({ method: "PUT", url, headers: local, payload: { language: "en" } })).statusCode, 405);
  const installation = start();
  assert.deepEqual((await installation.inject({ url, headers: local })).json(), { mode: "installation", language: "it" });
});

test("an unreadable or unwritable preference falls back without blocking app access", async t => {
  const { path, start } = fixture(t);
  mkdirSync(path);
  const app = start();
  assert.deepEqual((await app.inject({ url, headers: local })).json(), { mode: "installation", language: "it" });
  assert.equal((await app.inject({ method: "PUT", url, headers: local, payload: { language: "en" } })).statusCode, 500);
  assert.deepEqual((await app.inject({ url, headers: local })).json(), { mode: "installation", language: "it" });
  const access = await app.inject({ url: "/api/access/status", headers: local });
  assert.equal(access.statusCode, 200);
  assert.equal(access.json().unlocked, false);
});
