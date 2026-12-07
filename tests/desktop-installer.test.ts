import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const ubuntu = process.platform === "linux" && existsSync("/etc/os-release")
  && /^ID=ubuntu$/m.test(readFileSync("/etc/os-release", "utf8"))
  && /^VERSION_ID="?24\.04"?$/m.test(readFileSync("/etc/os-release", "utf8"));
const releaseHost = (process.platform === "win32" || ubuntu) && process.arch === "x64" && process.version === "v26.14.0";

test("the relocatable desktop payload boots its bundled API and SQLite outside the checkout", { timeout: 180_000 }, async () => {
  const temp = mkdtempSync(join(tmpdir(), "Vault In Time package test "));
  const stage = join(temp, "original location"), moved = join(temp, "relocated application");
  const executable = process.platform === "win32" ? "node.exe" : "node";
  const database = join(temp, "user data", "test.sqlite");
  let child: ReturnType<typeof spawn> | undefined;
  try {
    if (releaseHost) {
      execFileSync(process.execPath, ["scripts/package-desktop.mjs", "--stage-only", "--output", stage], { cwd: root });
    } else {
      // Exercise the link-free layout even on a host that cannot build installers.
      const { copyApplication } = await import(new URL("../scripts/lib/desktop-package.mjs", import.meta.url).href);
      mkdirSync(join(stage, "bin"), { recursive: true });
      const node = realpathSync(process.execPath);
      cpSync(node, join(stage, "bin", executable));
      writeFileSync(join(stage, "Node-LICENSE.txt"), "Host runtime test");
      await copyApplication(root, join(stage, "app"), { linkDependencies: false });
    }
    renameSync(stage, moved);
    const entries = readdirSync(moved, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      assert.ok(![".drive", ".env", "data.sqlite", ".android-signing.json"].includes(entry.name));
      const path = join(entry.parentPath, entry.name);
      if (!releaseHost || !ubuntu) assert.equal(lstatSync(path).isSymbolicLink(), false, path);
      const resolved = relative(realpathSync(moved), realpathSync(path));
      assert.ok(resolved !== ".." && !resolved.startsWith(".." + sep), path);
    }
    const sqliteBindings = new Set(entries
      .filter(entry => entry.isFile() && entry.name.endsWith(".node") && entry.parentPath.endsWith(sep + "prebuilds"))
      .map(entry => realpathSync(join(entry.parentPath, entry.name))));
    assert.ok([...sqliteBindings].some(path => path.includes("better-sqlite3-multiple-ciphers")));
    assert.ok([...sqliteBindings].every(path => basename(path) === `${process.platform}-${process.arch}.node`));
    assert.ok(existsSync(join(moved, "Node-LICENSE.txt")));
    const node = join(moved, "bin", executable);
    const api = join(moved, "app", "apps", "api");
    const env = { ...process.env, FINANCIAL_LIFE_DB: database, FINANCIAL_LIFE_LAUNCHER: "1", PORT: "auto" };
    delete (env as NodeJS.ProcessEnv).NODE_PATH;
    child = spawn(node, ["--input-type=module", "--eval", `
      import { runServer } from "./src/index.ts";
      import { openEncryptedDatabase } from "@financial-life/data/node/db";
      await runServer({ loadDatabase: path => openEncryptedDatabase(path, "1".repeat(64)) });
    `], { cwd: api, env, stdio: ["pipe", "pipe", "pipe"] });
    const output = createInterface({ input: child.stdout! });
    const url = await new Promise<string>((ready, reject) => {
      const errors: string[] = [];
      child!.stderr!.on("data", data => errors.push(String(data)));
      child!.once("error", reject);
      child!.once("exit", code => reject(new Error(`Packaged server exited (${code}): ${errors.join("")}`)));
      output.on("line", line => {
        if (line.startsWith("Financial Life: ")) ready(line.slice("Financial Life: ".length));
      });
    });
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(url + "/api/health")).status, 200);
    const ui = await fetch(url);
    assert.equal(ui.status, 200);
    assert.match(await ui.text(), /Vault In Time/);
    const exit = once(child, "exit");
    child.stdin!.end();
    assert.deepEqual(await exit, [0, null]);
    const stored = readFileSync(database);
    assert.ok(stored.length > 16);
    assert.notDeepEqual(stored.subarray(0, 16), Buffer.from("SQLite format 3\0"));

    const sqlite = join(temp, "user data", "native-test.sqlite");
    execFileSync(node, ["--input-type=module", "-e", `
      import assert from "node:assert/strict";
      import Database from "better-sqlite3";
      const file = process.argv[1];
      let db = new Database(file);
      db.exec("CREATE TABLE example (name TEXT); INSERT INTO example VALUES ('Demo broker')");
      db.close();
      db = new Database(file);
      assert.equal(db.prepare("SELECT name FROM example").get().name, "Demo broker");
      db.close();
    `, sqlite], { cwd: api });
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.stdin?.end();
      await exit;
    }
    rmSync(temp, { recursive: true, force: true });
  }
});

test("Windows installer uses four numeric version components and rejects overflow", async () => {
  const { windowsVersionMetadata } = await import(new URL("../scripts/lib/windows-installer.mjs", import.meta.url).href);
  assert.equal(windowsVersionMetadata("0.1.0-rc.2"), "0.1.0.0");
  assert.equal(windowsVersionMetadata("65535.14.6"), "65535.14.6.0");
  assert.throws(() => windowsVersionMetadata("65536.0.0"), /65535/);
});

test("Debian installer versions sort a prerelease before its stable release", async () => {
  const { debianVersion } = await import(new URL("../scripts/lib/ubuntu-installer.mjs", import.meta.url).href);
  assert.equal(debianVersion("0.1.0-rc.2"), "0.1.0~rc.2");
  assert.equal(debianVersion("0.1.0"), "0.1.0");
  if (ubuntu) {
    execFileSync("dpkg", ["--compare-versions", debianVersion("0.1.0-rc.2"), "lt", debianVersion("0.1.0")]);
  }
});

test("a final installer tag must identify the exact clean checkout", async () => {
  const { verifyReleaseCheckout } = await import(new URL("../scripts/lib/release-asset.mjs", import.meta.url).href);
  const folder = mkdtempSync(join(tmpdir(), "Vault release source "));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
  const commit = (subject: string) => git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-m", subject);
  try {
    git("init");
    commit("Reviewed candidate");
    git("tag", "v0.1.0-rc.1");
    assert.equal(verifyReleaseCheckout("v0.1.0-rc.1", folder), git("rev-parse", "HEAD"));
    commit("Different candidate with the same base version");
    assert.throws(() => verifyReleaseCheckout("v0.1.0-rc.1", folder), /checked-out commit/);
    git("tag", "v0.1.0-rc.2");
    writeFileSync(join(folder, "extra"), "untracked input");
    assert.throws(() => verifyReleaseCheckout("v0.1.0-rc.2", folder), /clean checkout/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
