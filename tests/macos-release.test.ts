import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    assert.throws(() => signMacosRelease({
      input, output, version: "0.1.0", commit: "a".repeat(40),
      identity: "Developer ID Application: Example", profile: "notary",
    }, (command: string, args: string[]) => {
      commands.push([command, ...args]);
      if (command.endsWith("ditto") && args[0] === "-x") {
        mkdirSync(join(args.at(-1)!, "Vault In Time.app/Contents/Resources/app"), { recursive: true });
        writeFileSync(join(args.at(-1)!, "Vault In Time.app/Contents/Resources/app/package.json"), '{"version":"0.1.0"}');
      }
      if (args[0] === "notarytool") return '{"status":"Invalid","id":"example-id"}';
      return "";
    }), /Notarization.*Invalid/);
    assert.ok(commands.some(command => command.includes("notarytool")));
    assert.ok(!commands.some(command => command.includes("stapler")));
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
