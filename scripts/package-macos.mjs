import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { copyApplication, copyLauncherLocalizations } from "./lib/macos-package.mjs";
import { desktopOAuthOptions } from "./lib/desktop-package.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const arguments_ = process.argv.slice(2);
if (arguments_[0] === "--") arguments_.shift();
const { values } = parseArgs({ args: arguments_, options: {
  output: { type: "string" }, node: { type: "string" },
  "node-license": { type: "string" }, "oauth-config": { type: "string" }, "public-release": { type: "boolean" },
  help: { type: "boolean" },
} });

if (values.help) {
  console.log("Usage: pnpm desktop:package [--output DIRECTORY] [--node EXECUTABLE] [--node-license FILE] [--public-release] [--oauth-config FILE]");
  process.exit(0);
}

let temporary;
try {
  const oauth = desktopOAuthOptions(values["oauth-config"], values["public-release"]);
  if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("Build the pilot on an Apple Silicon Mac with Node 26.14.0 and Xcode command line tools.");
  const node = realpathSync(values.node ?? process.execPath);
  const environment = { ...process.env };
  delete environment.NODE_OPTIONS;
  delete environment.NODE_PATH;
  delete environment.VAULT_IN_TIME_RELEASE_OAUTH_JSON;
  const runtime = JSON.parse(execFileSync(node, ["-p", "JSON.stringify({version:process.version,platform:process.platform,arch:process.arch})"], { env: environment, encoding: "utf8" }));
  if (runtime.version !== "v26.14.0" || runtime.platform !== "darwin" || runtime.arch !== "arm64") throw new Error("Select the official Node 26.14.0 macOS arm64 runtime with --node.");
  const libraries = execFileSync("/usr/bin/otool", ["-L", node], { encoding: "utf8" }).trim().split("\n").slice(1);
  if (libraries.some(line => !/^\s*\/(usr\/lib\/|System\/Library\/)/.test(line))) throw new Error("This Node binary needs non-system libraries. Use the official standalone Node distribution.");
  const license = resolve(values["node-license"] ?? join(dirname(node), "../LICENSE"));
  // Read before building, so a missing runtime license cannot leave a release artifact.
  readFileSync(license);
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("The macOS pilot requires a three-part numeric application version.");
  const output = resolve(values.output ?? join(root, "dist/macos"));
  temporary = mkdtempSync(join(tmpdir(), "financial-life-macos-build-"));
  const payload = join(temporary, "payload"), bundle = join(payload, "Vault In Time.app");
  const contents = join(bundle, "Contents"), resources = join(contents, "Resources");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  mkdirSync(join(resources, "bin"), { recursive: true });
  console.log("Building the web interface…");
  execFileSync("pnpm", ["build"], { cwd: root, env: environment, stdio: "inherit" });
  console.log("Staging the server and production dependencies…");
  await copyApplication(root, join(resources, "app"), oauth);
  copyFileSync(node, join(resources, "bin/node"));
  chmodSync(join(resources, "bin/node"), 0o755);
  copyFileSync(license, join(resources, "Node-LICENSE.txt"));
  copyFileSync(join(root, "docs/brand/vault-in-time/icons/macos/vault-in-time.icns"), join(resources, "vault-in-time.icns"));
  await copyLauncherLocalizations(root, resources);
  copyFileSync(join(root, "apps/desktop/Info.plist"), join(contents, "Info.plist"));
  execFileSync("/usr/bin/plutil", ["-replace", "CFBundleShortVersionString", "-string", version, join(contents, "Info.plist")]);
  copyFileSync(join(root, "apps/desktop/Read Me.txt"), join(payload, "Read Me.txt"));
  console.log("Compiling the native launcher…");
  execFileSync("/usr/bin/xcrun", ["swiftc", "-swift-version", "6", "-O", "-module-cache-path", join(temporary, "swift-modules"), "-target", "arm64-apple-macosx13.5", join(root, "apps/desktop/ServerProcess.swift"), join(root, "apps/desktop/BrowserTabs.swift"), join(root, "apps/desktop/main.swift"), "-o", join(contents, "MacOS/vault-in-time")], { stdio: "inherit" });
  // Exercise native SQLite and autoload from the staged tree, using only the bundled runtime.
  execFileSync(join(resources, "bin/node"), ["--input-type=module", "-e", `
    import {openDatabase} from '@financial-life/data/node/db';
    import {buildApp} from './src/app.ts';
    const db = openDatabase(':memory:'); const app = buildApp({db});
    try {const response = await app.inject('/api/health'); if(response.statusCode !== 200) throw new Error('Packaged API check failed');}
    finally {await app.close();db.close();}
  `], { cwd: join(resources, "app/apps/api"), env: { PATH: "/usr/bin:/bin", NODE_ENV: "production" }, stdio: "inherit" });
  // The Swift linker signs only the executable. Seal the complete app bundle before archiving it.
  const codesign = "/usr/bin/codesign";
  execFileSync(codesign, ["--force", "--sign", "-", bundle], { stdio: "inherit" });
  execFileSync(codesign, ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
  mkdirSync(output, { recursive: true });
  const name = `vault-in-time-${version}-macos-arm64.zip`;
  const archive = join(temporary, name);
  execFileSync("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", payload, archive]);
  // Rename on the destination filesystem to keep an existing archive intact on build failure.
  const stagedArchive = join(output, `.${name}.${process.pid}.tmp`);
  try {
    copyFileSync(archive, stagedArchive);
    renameSync(stagedArchive, join(output, name));
  } finally { rmSync(stagedArchive, { force: true }); }
  console.log(`Created ${join(output, name)}`);
  if (!oauth.oauthConfigurationPath && !oauth.oauthConfigurationJson) console.log("This copy supports local use. Add --oauth-config to include distributor-managed Google Drive sign-in.");
  console.log("Pilot distribution has no Developer ID signature or Apple notarization. See docs/macos-distribution.md before sharing.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "macOS packaging failed.");
  process.exitCode = 1;
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}
