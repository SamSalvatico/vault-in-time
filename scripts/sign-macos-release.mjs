import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { exportAsset, fileSha256, releaseVersion } from "./lib/release-asset.mjs";

const runTool = (command, args) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const appName = "Vault In Time.app";
const releaseRepository = "SamSalvatico/vault-in-time";

export function signMacosRelease({ input, output, tag, version, commit, identity, profile }, run = runTool) {
  if (!identity?.startsWith("Developer ID Application:") || !profile) {
    throw new Error("Set MACOS_SIGN_IDENTITY to a Developer ID Application identity and MACOS_NOTARY_PROFILE to a notarytool keychain profile.");
  }
  const candidate = JSON.parse(readFileSync(join(dirname(input), "release-candidate.json"), "utf8"));
  const temporary = mkdtempSync(join(tmpdir(), "vault-in-time-macos-release-"));
  try {
    const unsigned = join(temporary, "unsigned.zip");
    copyFileSync(input, unsigned);
    if (candidate.commit !== commit || candidate.sha256 !== fileSha256(unsigned)) {
      throw new Error("The candidate commit or ZIP checksum does not match the reviewed release input.");
    }
    run("gh", ["attestation", "verify", unsigned,
      "--repo", releaseRepository,
      "--signer-workflow", `${releaseRepository}/.github/workflows/desktop-release.yml`,
      "--signer-digest", commit, "--source-digest", commit, "--source-ref", `refs/tags/${tag}`,
      "--deny-self-hosted-runners"]);
    const payload = join(temporary, "payload");
    run("/usr/bin/ditto", ["-x", "-k", unsigned, payload]);
    const app = join(payload, appName);
    const resources = join(app, "Contents/Resources");
    if (existsSync(join(resources, "app/.drive"))) throw new Error("The candidate contains pilot OAuth configuration.");
    const manifest = join(resources, "app/package.json");
    if (!existsSync(manifest)) throw new Error("The candidate does not contain the bundled Vault In Time application.");
    const appVersion = JSON.parse(readFileSync(manifest, "utf8")).version;
    if (appVersion !== version.split("-")[0]) throw new Error("The tag does not match the bundled desktop application version.");
    const sqlite = join(resources, "app/packages/data/node_modules/better-sqlite3-multiple-ciphers");
    if (!existsSync(join(sqlite, "prebuilds/darwin-arm64.node")) || !existsSync(join(sqlite, "LICENSE"))) {
      throw new Error("The candidate is missing the encrypted SQLite binary or its license.");
    }

    const entitlements = (name, key) => {
      const path = join(temporary, `${name}-entitlements.plist`);
      writeFileSync(path, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>${key}</key><true/></dict></plist>
`);
      return path;
    };
    const sign = (path, extra = []) => run("/usr/bin/codesign", ["--force", "--timestamp", "--options", "runtime", "--sign", identity, ...extra, path]);
    for (const entry of readdirSync(resources, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && /\.(?:node|dylib)$/.test(entry.name)) sign(join(entry.parentPath, entry.name));
    }
    sign(join(resources, "bin/node"), ["--entitlements", entitlements("node", "com.apple.security.cs.allow-jit")]);
    sign(app, ["--entitlements", entitlements("launcher", "com.apple.security.automation.apple-events")]);
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);

    // The pilot archive includes instructions for an unsigned build and for Drive sync.
    writeFileSync(join(payload, "Read Me.txt"), "Vault In Time\n\nMove Vault In Time.app to Applications and open it.\nUser Guide: https://samsalvatico.github.io/vault-in-time/docs/\n");
    const archive = join(temporary, "candidate.zip");
    run("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", payload, archive]);
    const notarization = JSON.parse(run("/usr/bin/xcrun", ["notarytool", "submit", archive, "--keychain-profile", profile, "--wait", "--output-format", "json"]));
    if (notarization.status !== "Accepted") {
      throw new Error(`Notarization status: ${notarization.status ?? "unknown"} (submission ${notarization.id ?? "unavailable"}).`);
    }
    run("/usr/bin/xcrun", ["stapler", "staple", app]);

    const name = `vault-in-time-${version}-macos-arm64.zip`;
    const final = join(temporary, name);
    const verification = join(temporary, "verified");
    run("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", payload, final]);
    run("/usr/bin/ditto", ["-x", "-k", final, verification]);
    const installedApp = join(verification, appName);
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", installedApp]);
    run("/usr/bin/xcrun", ["stapler", "validate", installedApp]);
    run("/usr/sbin/spctl", ["--assess", "--type", "execute", "--verbose", installedApp]);
    return exportAsset(final, output, name);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      input: { type: "string" }, tag: { type: "string" }, output: { type: "string" },
    } });
    if (!values.input || !values.tag || !values.output) throw new Error("Usage: node scripts/sign-macos-release.mjs --input ZIP --tag TAG --output DIRECTORY");
    const identity = process.env.MACOS_SIGN_IDENTITY;
    const profile = process.env.MACOS_NOTARY_PROFILE;
    if (!identity?.startsWith("Developer ID Application:") || !profile) {
      throw new Error("Set MACOS_SIGN_IDENTITY to a Developer ID Application identity and MACOS_NOTARY_PROFILE to a notarytool keychain profile.");
    }
    if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("Sign the release on Apple Silicon.");
    const version = releaseVersion(values.tag);
    const commit = runTool("git", ["rev-parse", "--verify", `refs/tags/${values.tag}^{commit}`]).trim();
    console.log(signMacosRelease({ input: resolve(values.input), output: resolve(values.output), tag: values.tag, version, commit, identity, profile }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
