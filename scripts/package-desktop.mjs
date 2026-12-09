import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { copyApplication, desktopOAuthOptions } from "./lib/desktop-package.mjs";
import { releaseVersion, verifyReleaseCheckout } from "./lib/release-asset.mjs";
import { buildWindowsInstaller } from "./lib/windows-installer.mjs";
import { buildUbuntuInstaller } from "./lib/ubuntu-installer.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const windows = process.platform === "win32";

function checkHost() {
  const ubuntu = process.platform === "linux" && /^ID=ubuntu$/m.test(readFileSync("/etc/os-release", "utf8"))
    && /^VERSION_ID="?24\.04"?$/m.test(readFileSync("/etc/os-release", "utf8"));
  if ((!windows && !ubuntu) || process.arch !== "x64" || process.version !== "v26.14.0") {
    throw new Error("Build on Windows x64 or Ubuntu 24.04 x64 with official Node 26.14.0.");
  }
}

function buildWeb() {
  const env = { ...process.env };
  delete env.VAULT_IN_TIME_RELEASE_OAUTH_JSON;
  const options = { cwd: root, env, stdio: "inherit" };
  if (windows) execFileSync("cmd.exe", ["/d", "/c", "pnpm", "build"], options);
  else execFileSync("pnpm", ["build"], options);
}

async function stage(output, oauth) {
  const runtime = realpathSync(process.execPath);
  const license = [join(dirname(runtime), "LICENSE"), join(dirname(runtime), "../LICENSE")].find(existsSync);
  if (!license) throw new Error("Use an official Node distribution with its LICENSE file.");
  const outputParent = realpathSync(dirname(output));
  const destination = join(outputParent, relative(dirname(output), output));
  const within = relative(realpathSync(root), destination);
  if (within === "" || (!isAbsolute(within) && within !== ".." && !within.startsWith(".." + sep) && !within.startsWith("dist" + sep))) {
    throw new Error("Stage outside the checkout or under its dist directory.");
  }
  mkdirSync(destination);
  try {
    mkdirSync(join(destination, "bin"));
    const node = join(destination, "bin", windows ? "node.exe" : "node");
    copyFileSync(runtime, node);
    if (!windows) chmodSync(node, 0o755);
    copyFileSync(license, join(destination, "Node-LICENSE.txt"));
    copyFileSync(join(root, "apps/desktop/portable-launcher.mjs"), join(destination, "launcher.mjs"));
    await copyApplication(root, join(destination, "app"), { ...oauth, linkDependencies: !windows });
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

try {
  const { values } = parseArgs({ options: {
    "stage-only": { type: "boolean" }, output: { type: "string" },
    tag: { type: "string" }, candidate: { type: "boolean" }, "oauth-config": { type: "string" },
  } });
  if (!values.output || (values["stage-only"] ? values.tag || values.candidate : !values.tag)) {
    throw new Error("Usage: node scripts/package-desktop.mjs (--stage-only | --tag TAG [--candidate]) --output DIRECTORY [--oauth-config FILE]");
  }
  const oauth = desktopOAuthOptions(values["oauth-config"], !values["stage-only"]);
  checkHost();
  const output = resolve(values.output);
  if (values["stage-only"]) {
    buildWeb();
    await stage(output, oauth);
    console.log(`Staged Vault In Time: ${output}`);
  } else {
    if (!windows && values.candidate) throw new Error("--candidate is only for unsigned Windows installers.");
    const version = releaseVersion(values.tag);
    if (!values.candidate) verifyReleaseCheckout(values.tag, root);
    const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (version.split("-")[0] !== app.version) throw new Error("The release tag must match the configured desktop version.");
    const temporary = mkdtempSync(join(tmpdir(), "vault-in-time-installer-"));
    try {
      const payload = join(temporary, "payload");
      buildWeb();
      await stage(payload, oauth);
      const buildInstaller = windows ? buildWindowsInstaller : buildUbuntuInstaller;
      console.log(buildInstaller({ root, payload, temporary, output, version, candidate: values.candidate }));
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
