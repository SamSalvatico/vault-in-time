import { parseArgs } from "node:util";
import { exportAsset, fileSha256, releaseVersion, verifyReleaseCheckout } from "./lib/release-asset.mjs";
import { publicAndroidBuildEnvironment } from "./lib/android-release.mjs";
import { configureVariants } from "./lib/android-variants.ts";
import { androidWebClientId } from "./lib/android-oauth.ts";
import { spawnSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  rmSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const app = fileURLToPath(new URL("../apps/mobile/", import.meta.url));
const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
const { values } = parseArgs({ args, options: {
  checks: { type: "boolean" }, "drive-probe": { type: "boolean" },
  "public-release": { type: "boolean" }, tag: { type: "string" },
  "google-web-client-id": { type: "string" }, "play-bundle": { type: "boolean" },
} });
const check = values.checks, probe = values["drive-probe"], publicRelease = values["public-release"] === true;
const playBundle = values["play-bundle"] === true;
if (playBundle && !publicRelease) throw new Error("The Play bundle requires --public-release.");
if ([check, probe, publicRelease].filter(Boolean).length > 1) throw new Error("Choose one Android build mode.");
if (Boolean(values.tag) !== publicRelease) throw new Error("Public candidate builds require --public-release and --tag.");
if (!publicRelease && values["google-web-client-id"] !== undefined) throw new Error("Use --google-web-client-id with --public-release.");
const version = publicRelease ? releaseVersion(values.tag) : undefined;
let env = {
  ...process.env,
  ANDROID_HOME:
    process.env.ANDROID_HOME ??
    resolve(process.env.HOME, "Library/Android/sdk"),
  EXPO_PUBLIC_NATIVE_CHECKS: check ? "1" : "0",
  EXPO_PUBLIC_DRIVE_PROBE: probe ? "1" : "0",
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID:
    check || probe || publicRelease
      ? ""
      : androidWebClientId(
          process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
          resolve(app, "../../.drive/desktop-client.json"),
        ),
};
if (publicRelease) env = publicAndroidBuildEnvironment(env, values["google-web-client-id"]);
function run(command, args, cwd = app) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.status !== 0)
    throw new Error(`${command} failed (${result.status})`);
}
env.FL_NATIVE_CHECKS = check ? "1" : "0";
env.FL_PROBE_SUFFIX = probe ? ".driveprobe" : check ? ".checks" : "";
const signingPath = resolve(app, ".android-signing.json"), keystore = resolve(app, "financial-life.keystore");
if (publicRelease) {
  if (existsSync(signingPath) || existsSync(keystore) || existsSync(resolve(app, "android"))) {
    const format = playBundle ? "Play bundle" : "public APK";
    throw new Error(`Build the unsigned ${format} in a fresh checkout without a signing key or generated Android project.`);
  }
  const { expo } = JSON.parse(readFileSync(resolve(app, "app.json"), "utf8"));
  if (expo.version !== version.split("-")[0]) throw new Error("The release tag must match the configured Android application version.");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const commit = verifyReleaseCheckout(values.tag, root);
  console.log(`Release source commit: ${commit}`);
}
run("pnpm", [
  "exec",
  "expo",
  "prebuild",
  "--platform",
  "android",
  "--no-install",
]);
const gradlePath = resolve(app, "android/app/build.gradle");
let gradle = readFileSync(gradlePath, "utf8");
if (publicRelease) {
  gradle = gradle.replace(/(\brelease\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/, "$1");
} else {
  // Keep the personal signing identity stable across local rebuilds and APK upgrades.
  if (!existsSync(signingPath)) {
    if (existsSync(keystore)) throw new Error("Signing configuration is missing. Recover .android-signing.json before rebuilding.");
    writeFileSync(signingPath, JSON.stringify({ password: randomBytes(32).toString("hex") }), { mode: 0o600 });
  }
  const { password } = JSON.parse(readFileSync(signingPath, "utf8"));
  env.FL_STORE_PASSWORD = password;
  env.FL_KEYSTORE = keystore;
  if (!existsSync(keystore)) run("keytool", [
    "-genkeypair", "-keystore", keystore, "-alias", "financial-life", "-keyalg", "RSA", "-keysize", "3072",
    "-validity", "10000", "-storepass:env", "FL_STORE_PASSWORD", "-keypass:env", "FL_STORE_PASSWORD",
    "-dname", "CN=Financial Life Personal Android",
  ]);
  if (!gradle.includes("FL_KEYSTORE")) gradle = gradle.replace(
    "signingConfigs {",
    `signingConfigs {
        personal {
            storeFile file(System.getenv('FL_KEYSTORE'))
            storePassword System.getenv('FL_STORE_PASSWORD')
            keyAlias 'financial-life'
            keyPassword System.getenv('FL_STORE_PASSWORD')
        }`,
  ).replace(
    /(release\s*\{[\s\S]*?)signingConfig signingConfigs.debug/,
    "$1signingConfig signingConfigs.personal",
  );
}
gradle = configureVariants(gradle);
writeFileSync(gradlePath, gradle);
// React Native's cache in this checkout does not track the workspace lockfile.
rmSync(resolve(app, "android/build/generated/autolinking/autolinking.json"), { force: true });
run(
  "./gradlew",
  [
    playBundle ? ":app:bundleRelease" : ":app:assembleRelease",
    "-PreactNativeArchitectures=arm64-v8a",
    "--console=plain",
    "--max-workers=4",
  ],
  resolve(app, "android"),
);
if (playBundle) {
  const bundle = resolve(app, "android/app/build/outputs/bundle/release/app-release.aab");
  if (!existsSync(bundle)) throw new Error("Gradle did not produce the Play bundle.");
  console.log(`Unsigned Play bundle: ${bundle}`);
  process.exit(0);
}
const destination = resolve(app, "artifacts");
const apkDirectory = resolve(app, "android/app/build/outputs/apk/release");
if (publicRelease) {
  const output = exportAsset(resolve(apkDirectory, "app-release-unsigned.apk"), destination, `vault-in-time-${version}-android-arm64-unsigned.apk`);
  console.log(`Unsigned APK candidate: ${output}\nSHA-256: ${fileSha256(output)}`);
  process.exit(0);
}
const builtApk = resolve(apkDirectory, "app-release.apk");
mkdirSync(destination, { recursive: true });
const output = resolve(
  destination,
  probe
    ? "vault-in-time-drive-probe.apk"
    : check
      ? "vault-in-time-native-checks.apk"
      : "vault-in-time.apk",
);
copyFileSync(builtApk, output);
const checksum = createHash("sha256")
  .update(readFileSync(output))
  .digest("hex");
writeFileSync(
  output + ".sha256",
  checksum + "  " + output.split("/").at(-1) + "\n",
);
console.log(`APK: ${output}\nSHA-256: ${checksum}`);
