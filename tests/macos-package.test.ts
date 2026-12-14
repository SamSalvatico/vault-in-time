import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { copyApplication } from "../scripts/lib/macos-package.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const configuration = {
  clientId: "123-desktop.apps.googleusercontent.com",
  webClientId: "123-web.apps.googleusercontent.com",
  clientSecret: "application-client-secret",
};

function temporary(t: { after: (fn: () => void) => void }) {
  const directory = mkdtempSync(join(tmpdir(), "macos-package-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function assertContainedLinks(directory: string, root: string = realpathSync(directory)) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry), info = lstatSync(path);
    if (info.isSymbolicLink()) {
      const target = relative(root, realpathSync(path));
      assert.ok(target !== ".." && !target.startsWith("../"), `External dependency link: ${path}`);
    } else if (info.isDirectory()) assertContainedLinks(path, root);
  }
}

test("staged production resources run the real API without checkout links or mobile dependencies", async t => {
  const directory = temporary(t), destination = join(directory, "Application with spaces");
  await copyApplication(root, destination);
  assertContainedLinks(destination);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import {buildApp} from './src/app.ts';
    import {createAppAccess} from './src/access.ts';
    import {mkdtempSync,rmSync} from 'node:fs';
    import {tmpdir} from 'node:os';
    import {join} from 'node:path';
    import {openDatabase} from '@financial-life/data/node/db';
    import {migrations} from '@financial-life/data/migrations';
    import {createBackup} from '@financial-life/data/node/backups';
    const db = openDatabase(':memory:');
    const directory=mkdtempSync(join(tmpdir(),"packaged-access-"));
    const access=createAppAccess({statePath:join(directory,"state.json")});
    const app = buildApp({db,access});
    try {
      const response = await app.inject('/api/health');
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), {status:'ok'});
      assert.equal(db.pragma('user_version', {simple:true}), migrations.at(-1).version);
      assert.equal(createBackup(db, {staleDays:7, priceDateGapDays:7}).formatVersion, 1);
    } finally {await app.close(); db.close();rmSync(directory,{recursive:true,force:true});}
  `], { cwd: join(destination, "apps/api"), env: { PATH: "/usr/bin:/bin", NODE_ENV: "production" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(destination, "apps/mobile")), false);
  assert.equal(existsSync(join(destination, "data")), false);
  assert.equal(existsSync(join(destination, ".drive")), false);
  assert.equal(existsSync(join(destination, "apps/api/.env")), false);
  const manifests = readdirSync(join(destination, "vendor")).map(name => JSON.parse(readFileSync(join(destination, "vendor", name, "package.json"), "utf8")));
  assert.ok(manifests.some(pkg => pkg.name === "better-sqlite3"));
  assert.ok(!manifests.some(pkg => /^(expo|typescript|vite|@playwright\/test)$/.test(pkg.name)));
});

function fixture(directory: string) {
  function file(path: string, contents: string) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }
  file("package.json", JSON.stringify({ name: "financial-life", version: "0.1.0", type: "module" }));
  file("apps/api/package.json", JSON.stringify({ name: "@financial-life/api", type: "module", dependencies: { "runtime-parent": "1.0.0", "@financial-life/data": "workspace:*" } }));
  file("apps/api/src/index.ts", "export const entry = true;");
  for (const name of ["data", "domain", "sync"]) {
    file(`packages/${name}/package.json`, JSON.stringify({ name: `@financial-life/${name}`, private: true, type: "module", exports: { "./value": "./src/value.ts" } }));
    file(`packages/${name}/src/value.ts`, 'export const value: string = "workspace";');
  }
  file("scripts/lib/drive-oauth.mjs", "export const oauth = true;");
  file("dist/client/index.html", "<html>Vault In Time</html>");
  file(".drive/desktop-client.json", JSON.stringify({ ...configuration, refreshToken: "personal-token" }));
  file(".env", "EODHD_API_KEY=personal-key");
  file("apps/api/.env", "EODHD_API_KEY=personal-key");
  file("data/financial-life.sqlite", "personal-financial-data");
  file("node_modules/runtime-parent/package.json", JSON.stringify({ name: "runtime-parent", version: "1.0.0", main: "index.cjs", dependencies: { "runtime-child": "1.0.0" } }));
  file("node_modules/runtime-parent/index.cjs", 'module.exports = require("runtime-child");');
  file("node_modules/runtime-parent/node_modules/runtime-child/package.json", JSON.stringify({ name: "runtime-child", version: "1.0.0", main: "index.cjs" }));
  file("node_modules/runtime-parent/node_modules/runtime-child/index.cjs", 'module.exports = "nested-version";');
  file("node_modules/runtime-child/package.json", JSON.stringify({ name: "runtime-child", version: "2.0.0", main: "index.cjs" }));
  file("node_modules/runtime-child/index.cjs", 'module.exports = "wrong-version";');
}

test("the production closure preserves nested dependency resolution and TypeScript workspace exports", async t => {
  const directory = temporary(t), source = join(directory, "source"), destination = join(directory, "copy");
  fixture(source);
  await copyApplication(source, destination);
  assertContainedLinks(destination);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import value from 'runtime-parent';
    import {value as workspace} from '@financial-life/data/value';
    assert.equal(value, 'nested-version'); assert.equal(workspace, 'workspace');
  `], { cwd: join(destination, "apps/api"), env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  for (const path of [".env", ".drive", "data", "apps/api/.env"]) assert.equal(existsSync(join(destination, path)), false);
});

test("desktop packaging keeps the cipher license and only the target native binary", async t => {
  const directory = temporary(t), source = join(directory, "source"), destination = join(directory, "copy");
  fixture(source);
  const apiManifest = join(source, "apps/api/package.json");
  const api = JSON.parse(readFileSync(apiManifest, "utf8"));
  const name = "better-sqlite3-multiple-ciphers";
  api.dependencies[name] = "13.2.0";
  writeFileSync(apiManifest, JSON.stringify(api));
  const dependency = join(source, "node_modules", name);
  mkdirSync(join(dependency, "prebuilds"), { recursive: true });
  writeFileSync(join(dependency, "package.json"), JSON.stringify({ name, version: "13.2.0" }));
  const binary = `${process.platform}-${process.arch}.node`;
  writeFileSync(join(dependency, "prebuilds", binary), "target binary fixture");
  writeFileSync(join(dependency, "prebuilds", "another-platform.node"), "other binary fixture");
  await assert.rejects(() => copyApplication(source, join(directory, "missing-license")), /license/i);
  writeFileSync(join(dependency, "LICENSE"), "license fixture");
  await copyApplication(source, destination);
  const packaged = join(destination, "apps/api/node_modules", name);
  assert.deepEqual(readdirSync(join(packaged, "prebuilds")), [binary]);
  assert.equal(readFileSync(join(packaged, "LICENSE"), "utf8"), "license fixture");
  rmSync(join(dependency, "prebuilds", binary));
  await assert.rejects(() => copyApplication(source, join(directory, "missing-binary")), /prebuild/i);
});

test("only explicitly selected OAuth application fields enter the package", async t => {
  const directory = temporary(t), source = join(directory, "source"), destination = join(directory, "copy");
  fixture(source);
  const selected = join(directory, "selected-client.json");
  writeFileSync(selected, JSON.stringify({ ...configuration, refreshToken: "never-copy", recoverySecret: "never-copy", extra: { private: true } }));
  await copyApplication(source, destination, { oauthConfigurationPath: selected });
  assert.deepEqual(JSON.parse(readFileSync(join(destination, ".drive/desktop-client.json"), "utf8")), configuration);
});

test("the release package stages OAuth configuration from the build environment", async t => {
  const directory = temporary(t), source = join(directory, "source"), destination = join(directory, "copy");
  fixture(source);
  const oauthConfigurationJson = JSON.stringify({ ...configuration, refreshToken: "never-copy" });
  await copyApplication(source, destination, { oauthConfigurationJson });
  const packaged = join(destination, ".drive/desktop-client.json");
  assert.deepEqual(JSON.parse(readFileSync(packaged, "utf8")), configuration);
  if (process.platform !== "win32") assert.equal(statSync(packaged).mode & 0o004, 0o004);
});

test("desktop public release commands reject a build without OAuth settings", () => {
  const env = { ...process.env };
  delete env.VAULT_IN_TIME_RELEASE_OAUTH_JSON;
  for (const command of [
    ["scripts/package-macos.mjs", "--public-release"],
    ["scripts/package-desktop.mjs", "--tag", "v0.1.0", "--output", "dist/test-release"],
  ]) {
    const result = spawnSync(process.execPath, command, { cwd: root, env, encoding: "utf8" });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Public releases require desktop OAuth configuration/);
  }
});

test("invalid OAuth configuration and unsafe destinations fail without exposing input or changing source data", async t => {
  const directory = temporary(t), source = join(directory, "source");
  fixture(source);
  const selected = join(directory, "invalid-client.json");
  writeFileSync(selected, JSON.stringify({ clientId: "personal-secret-do-not-print" }));
  await assert.rejects(() => copyApplication(source, join(directory, "copy"), { oauthConfigurationPath: selected }), error => {
    assert.match(String(error), /OAuth configuration/);
    assert.doesNotMatch(String(error), /personal-secret-do-not-print/);
    return true;
  });
  await assert.rejects(() => copyApplication(source, source));
  await assert.rejects(() => copyApplication(source, resolve(source, "apps/api/src/copy")));
  assert.equal(readFileSync(join(source, "data/financial-life.sqlite"), "utf8"), "personal-financial-data");
});

test("a local-only packaged app explains that its distributor must configure Google Drive", async t => {
  const directory = temporary(t), destination = join(directory, "copy");
  await copyApplication(root, destination);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import {loadSyncConfiguration} from './src/sync/desktop.ts';
    try { loadSyncConfiguration(); process.exitCode = 1; }
    catch (error) { console.log(error.message); }
  `], { cwd: join(destination, "apps/api"), env: { PATH: "/usr/bin:/bin", FINANCIAL_LIFE_LAUNCHER: "1" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /distributor/i);
  assert.doesNotMatch(result.stdout, /bash|scripts\//);
});
