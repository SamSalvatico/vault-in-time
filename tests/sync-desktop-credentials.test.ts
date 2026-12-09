import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as desktop from "../apps/api/src/sync/desktop.ts";

test("Windows sync credentials survive a restart and are removed by ID", async () => {
  const directory = mkdtempSync(join(tmpdir(), "vault-in-time-credentials-"));
  const path = join(directory, "test.sqlite");
  const token = "fictional access data with unicode ñ and newline\n";
  const ciphertext = "abcd1234";
  let encoded: string | undefined;
  try {
    const options = process.platform === "win32" ? {} : {
      platform: "win32" as const,
      run: (program: string, args: string[], input?: string) => {
        assert.match(program, /powershell\.exe$/);
        assert.ok(!args.some(arg => arg.includes(token)));
        if (input === ciphertext) return { status: 0, stdout: encoded ?? "", stderr: "" };
        assert.equal(Buffer.from(input ?? "", "base64").toString("utf8"), token);
        encoded = input;
        return { status: 0, stdout: ciphertext, stderr: "" };
      },
    };
    const vault = desktop.createDesktopSyncVault(path, options);
    assert.equal(await vault.get("oauth"), null);
    await vault.set("oauth", token);
    const access = path + ".access";
    const [file] = readdirSync(access);
    assert.ok(file);
    const stored = JSON.parse(readFileSync(join(access, file), "utf8"));
    assert.match(stored, /^[a-f0-9]+$/i);
    assert.notEqual(stored, Buffer.from(token).toString("base64"));
    const restarted = desktop.createDesktopSyncVault(path, options);
    assert.equal(await restarted.get("oauth"), token);
    assert.equal(await restarted.get("another key"), null);
    await restarted.delete("oauth");
    await restarted.delete("oauth");
    assert.equal(await vault.get("oauth"), null);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Ubuntu sync uses a separate keyring entry and never puts credentials in arguments", async () => {
  const token = "fictional refresh token\n";
  let stored: string | undefined;
  const id = createHash("sha256").update("google-refresh").digest("hex");
  const vault = desktop.createDesktopSyncVault("unused.sqlite", {
    platform: "linux",
    run(program, args, input) {
      assert.equal(program, "/usr/bin/secret-tool");
      assert.deepEqual(args.slice(-2), ["vault-in-time-sync", id]);
      assert.ok(!args.some(arg => arg.includes(token)));
      const empty = { status: 1, stdout: "", stderr: "" };
      const success = { status: 0, stdout: "", stderr: "" };
      if (args[0] === "lookup") return stored === undefined ? empty : { ...success, stdout: stored + "\n" };
      if (args[0] === "store") stored = input;
      else if (args[0] === "clear") stored = undefined;
      else assert.fail("Unexpected keyring operation");
      return success;
    },
  });
  assert.equal(await vault.get("google-refresh"), null);
  await vault.set("google-refresh", token);
  assert.equal(await vault.get("google-refresh"), token);
  await vault.delete("google-refresh");
  assert.equal(await vault.get("google-refresh"), null);
});

test("Ubuntu sign-out reports failure if the keyring retains the refresh token", async () => {
  const token = "fictional retained token";
  const vault = desktop.createDesktopSyncVault("unused.sqlite", {
    platform: "linux",
    run(_program, [operation]) {
      if (operation === "lookup") {
        return { status: 0, stdout: Buffer.from(token).toString("base64"), stderr: "" };
      }
      assert.equal(operation, "clear");
      return { status: 1, stdout: "", stderr: "" };
    },
  });
  await assert.rejects(() => vault.delete("google-refresh"), /Linux Secret Service keyring/);
  assert.equal(await vault.get("google-refresh"), token);
});
