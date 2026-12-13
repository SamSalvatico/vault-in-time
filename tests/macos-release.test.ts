import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = new URL("../scripts/sign-macos-release.mjs", import.meta.url);

test("macOS signing refuses to create any asset without both signing credentials", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(script), "--input", "candidate.zip", "--tag", "v0.1.0", "--output", "unused-release-output"], {
    encoding: "utf8",
    env: { ...process.env, MACOS_SIGN_IDENTITY: "", MACOS_NOTARY_PROFILE: "" },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Developer ID Application.*notarytool/);
  assert.equal(existsSync("unused-release-output"), false);
});

test("an unattested macOS candidate never reaches extraction or signing", async () => {
  const { signMacosRelease } = await import(script.href);
  const dir = mkdtempSync(join(tmpdir(), "mac-release-test-"));
  try {
    const input = join(dir, "candidate.zip"), output = join(dir, "assets");
    const commit = "a".repeat(40);
    const data = Buffer.from("unsigned candidate");
    writeFileSync(input, data);
    writeFileSync(join(dir, "release-candidate.json"), JSON.stringify({
      commit, sha256: createHash("sha256").update(data).digest("hex"),
    }));
    const commands: string[][] = [];
    assert.throws(() => signMacosRelease({
      input, output, tag: "v0.1.0", version: "0.1.0", commit,
      identity: "Developer ID Application: Example", profile: "notary",
    }, (command: string, args: string[]) => {
      commands.push([command, ...args]);
      if (command === "gh") throw new Error("No trusted candidate attestation");
      return "";
    }), /trusted candidate attestation/);
    assert.equal(commands.length, 1);
    assert.deepEqual(commands[0].slice(0, 3), ["gh", "attestation", "verify"]);
    assert.ok(commands[0].includes("refs/tags/v0.1.0"));
    assert.ok(commands[0].includes(commit));
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rejected notarization never reaches stapling or export", { skip: process.platform !== "darwin" }, async () => {
  const { signMacosRelease } = await import(script.href);
  const dir = mkdtempSync(join(tmpdir(), "mac-release-test-"));
  try {
    const input = join(dir, "candidate.zip"), output = join(dir, "assets");
    const app = join(dir, "payload/Vault In Time.app/Contents/Resources/app");
    mkdirSync(app, { recursive: true });
    const data = Buffer.from("unsigned candidate");
    writeFileSync(input, data);
    writeFileSync(join(dir, "release-candidate.json"), JSON.stringify({
      commit: "a".repeat(40),
      sha256: createHash("sha256").update(data).digest("hex"),
    }));
    const commands: string[][] = [];
    let appEntitlements: string | undefined;
    assert.throws(() => signMacosRelease({
      input, output, tag: "v0.1.0", version: "0.1.0", commit: "a".repeat(40),
      identity: "Developer ID Application: Example", profile: "notary",
    }, (command: string, args: string[]) => {
      commands.push([command, ...args]);
      if (command.endsWith("ditto") && args[0] === "-x") {
        const packaged = join(args.at(-1)!, "Vault In Time.app/Contents/Resources/app");
        const sqlite = join(packaged, "packages/data/node_modules/better-sqlite3-multiple-ciphers");
        mkdirSync(join(sqlite, "prebuilds"), { recursive: true });
        writeFileSync(join(sqlite, "prebuilds/darwin-arm64.node"), "native binary fixture");
        writeFileSync(join(sqlite, "LICENSE"), "license fixture");
        writeFileSync(join(packaged, "package.json"), '{"version":"0.1.0"}');
      }
      if (command.endsWith("codesign") && args.includes("--sign") && args.at(-1)?.endsWith(".app")) {
        const index = args.indexOf("--entitlements");
        if (index >= 0) appEntitlements = readFileSync(args[index + 1]!, "utf8");
      }
      if (args[0] === "notarytool") return '{"status":"Invalid","id":"example-id"}';
      return "";
    }), /Notarization.*Invalid/);
    assert.ok(commands.some(command => command.includes("notarytool")));
    assert.ok(commands.some(command => command[0].endsWith("codesign") && command.at(-1)?.endsWith("darwin-arm64.node")));
    assert.match(appEntitlements ?? "", /<key>com\.apple\.security\.automation\.apple-events<\/key><true\/>/);
    assert.ok(!commands.some(command => command.includes("stapler")));
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
