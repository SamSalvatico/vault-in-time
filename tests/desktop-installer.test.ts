import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");

test("the relocatable desktop payload boots its bundled API and SQLite outside the checkout", { timeout: 180_000 }, async () => {
  const temp = mkdtempSync(join(tmpdir(), "Vault In Time package test "));
  const stage = join(temp, "original location"), moved = join(temp, "relocated application");
  const executable = process.platform === "win32" ? "node.exe" : "node";
  const database = join(temp, "user data", "test.sqlite");
  let child: ReturnType<typeof spawn> | undefined;
  try {
    if (process.platform === "win32" || process.platform === "linux") {
      execFileSync(process.execPath, ["scripts/package-desktop.mjs", "--stage-only", "--output", stage], { cwd: root });
    } else {
      // The materialized Windows layout can also be exercised with a host-native runtime.
      const { copyApplication } = await import(new URL("../scripts/lib/desktop-package.mjs", import.meta.url).href);
      mkdirSync(join(stage, "bin"), { recursive: true });
      const node = realpathSync(process.execPath);
      cpSync(node, join(stage, "bin", executable));
      cpSync(join(dirname(node), "../LICENSE"), join(stage, "Node-LICENSE.txt"));
      await copyApplication(root, join(stage, "app"), { linkDependencies: false });
    }
    renameSync(stage, moved);
    const entries = readdirSync(moved, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      assert.ok(![".drive", ".env", "data.sqlite", ".android-signing.json"].includes(entry.name));
      const path = join(entry.parentPath, entry.name);
      if (process.platform !== "linux") assert.equal(lstatSync(path).isSymbolicLink(), false, path);
      const resolved = relative(realpathSync(moved), realpathSync(path));
      assert.ok(resolved !== ".." && !resolved.startsWith(".." + sep), path);
    }
    assert.ok(existsSync(join(moved, "Node-LICENSE.txt")));
    const node = join(moved, "bin", executable);
    const api = join(moved, "app", "apps", "api");
    const env = { ...process.env, FINANCIAL_LIFE_DB: database, FINANCIAL_LIFE_LAUNCHER: "1", PORT: "auto" };
    delete (env as NodeJS.ProcessEnv).NODE_PATH;
    child = spawn(node, ["src/index.ts"], { cwd: api, env, stdio: ["pipe", "pipe", "pipe"] });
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
    assert.ok(existsSync(database));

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
  if (process.platform === "linux") {
    execFileSync("dpkg", ["--compare-versions", debianVersion("0.1.0-rc.2"), "lt", debianVersion("0.1.0")]);
  }
});
