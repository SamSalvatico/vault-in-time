import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const modulePath = new URL("../apps/desktop/portable-launcher.mjs", import.meta.url).href;

test("portable launcher selects its own port, owns one dataset and issues private setup and recovery", { timeout: 60_000 }, async () => {
  const { runPortableLauncher } = await import(modulePath);
  const temp = mkdtempSync(join(tmpdir(), "Vault In Time launcher test "));
  const directory = join(temp, "user data");
  const api = join(temp, "test-api");
  mkdirSync(join(api, "src"), { recursive: true });
  writeFileSync(join(api, "package.json"), '{"type":"module"}');
  writeFileSync(join(api, "src/index.ts"), `import ${JSON.stringify(new URL("./helpers/start-test-api.ts", import.meta.url).href)};`);
  writeFileSync(join(api, "src/access-cli.ts"), `import ${JSON.stringify(new URL("../apps/api/src/access-cli.ts", import.meta.url).href)};`);
  const occupied = createServer();
  occupied.listen(3000, "127.0.0.1");
  try { await once(occupied, "listening"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error; }
  const opened: string[] = [];
  const options = { node: process.execPath, api, directory, open: async (url: string) => { opened.push(url); } };
  let instance;
  try {
    instance = await runPortableLauncher(options);
    const setup = new URL(opened[0]!);
    assert.equal(setup.origin, instance.origin);
    assert.equal(setup.hostname, "127.0.0.1");
    assert.notEqual(setup.port, "3000");
    const link = new URLSearchParams(setup.hash.slice(1));
    const capability = link.get("capability");
    assert.match(capability ?? "", /^[a-f0-9]{64}$/);
    assert.equal(link.get("purpose"), "setup");
    const access = join(directory, "financial-life.sqlite.access");
    assert.ok(!readFileSync(join(access, "capability.json"), "utf8").includes(capability!));
    if (process.platform !== "win32") {
      assert.equal(statSync(directory).mode & 0o777, 0o700);
      assert.equal(statSync(join(directory, "financial-life.sqlite")).mode & 0o777, 0o600);
    }

    await assert.rejects(runPortableLauncher(options), /already open in another API process/);
    assert.equal(opened.length, 1, "the second launch must not open another server");
    const response = await fetch(instance.origin + "/api/access/setup", {
      method: "POST",
      headers: { origin: instance.origin, "content-type": "application/json" },
      body: JSON.stringify({ capability, purpose: "setup", pin: "123456", confirmation: "123456" }),
    });
    assert.equal(response.status, 200, await response.text());

    const recovery = await runPortableLauncher({ ...options, recover: true });
    assert.equal(recovery, undefined, "recovery should use the existing server");
    const linkToRecovery = new URL(opened[1]!);
    assert.equal(linkToRecovery.origin, instance.origin);
    assert.equal(new URLSearchParams(linkToRecovery.hash.slice(1)).get("purpose"), "recover");
    await instance.stop();
    instance = undefined;
    const restart = await runPortableLauncher(options);
    try {
      assert.equal(new URL(opened.at(-1)!).hash, "", "the configured PIN must survive restart");
    } finally { await restart.stop(); }
  } finally {
    await instance?.stop();
    occupied.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

test("launcher shutdown waits for an active request before the owned process exits", { timeout: 30_000 }, async () => {
  const { runPortableLauncher } = await import(modulePath);
  const temp = mkdtempSync(join(tmpdir(), "Vault In Time shutdown test "));
  const fixture = join(temp, "fixture");
  const directory = join(temp, "data");
  const access = join(directory, "financial-life.sqlite.access");
  mkdirSync(join(fixture, "src"), { recursive: true });
  mkdirSync(access, { recursive: true });
  writeFileSync(join(fixture, "package.json"), '{"type":"module"}');
  writeFileSync(join(access, "state.json"), "{}");
  writeFileSync(join(fixture, "src/index.ts"), `
    import { createServer } from "node:http";
    const server = createServer((_req, response) => {
      response.write("started");
      setTimeout(() => response.end(" finished"), 350);
    });
    server.listen(0, "127.0.0.1", () => console.log("Financial Life: http://127.0.0.1:" + server.address().port));
    process.stdin.resume();
    process.stdin.once("end", () => server.close(() => process.exit(0)));
  `);
  let instance;
  try {
    instance = await runPortableLauncher({ node: process.execPath, api: fixture, directory, open: async () => {} });
    const response = await fetch(instance.origin);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    assert.equal(decoder.decode((await reader.read()).value), "started");
    const stopped = instance.stop();
    assert.equal(decoder.decode((await reader.read()).value), " finished");
    assert.equal((await reader.read()).done, true);
    await stopped;
  } finally {
    await instance?.stop();
    rmSync(temp, { recursive: true, force: true });
  }
});

test("Ubuntu opens app access through a private file and removes it when the capability is consumed", async () => {
  const { openPrivateBrowserPage } = await import(modulePath);
  const home = mkdtempSync(join(tmpdir(), "vault private handoff "));
  const access = join(home, "state");
  mkdirSync(access);
  const mailbox = join(access, "capability.json");
  writeFileSync(mailbox, "{}");
  const capability = "a".repeat(64);
  try {
    let path = "";
    await openPrivateBrowserPage(`http://127.0.0.1:3100/#capability=${capability}&purpose=setup`, access, async (file: string) => {
      path = file;
      assert.ok(!file.includes(capability));
      assert.match(readFileSync(file, "utf8"), new RegExp(capability));
      if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
      rmSync(mailbox);
    }, home);
    assert.ok(path);
    for (let attempt = 0; attempt < 30 && existsSync(path); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(existsSync(path), false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
