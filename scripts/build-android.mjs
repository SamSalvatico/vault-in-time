import { parseArgs } from "node:util";
import { exportAsset, releaseVersion, verifyReleaseCheckout } from "./lib/release-asset.mjs";
import { publicAndroidEnvironment, readApk, requireRetainedSigning, retainedFingerprint, verifyPilot, verifyPublicApk } from "./lib/android-release.mjs";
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
  "pilot-apk": { type: "string" }, "pilot-signer-sha256": { type: "string" },
} });
const check = values.checks, probe = values["drive-probe"], publicRelease = values["public-release"];
if ([check, probe, publicRelease].filter(Boolean).length > 1) throw new Error("Choose one Android build mode.");
if (publicRelease && (!values.tag || !values["pilot-apk"] || !values["pilot-signer-sha256"])) {
  throw new Error("Public releases require --tag, --pilot-apk, and --pilot-signer-sha256.");
}
if (!publicRelease && (values.tag || values["pilot-apk"] || values["pilot-signer-sha256"])) throw new Error("Release arguments require --public-release.");
const version = publicRelease ? releaseVersion(values.tag) : undefined;
const env = {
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
if (publicRelease) Object.assign(env, publicAndroidEnvironment(env));
function run(command, args, cwd = app) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.status !== 0)
    throw new Error(`${command} failed (${result.status})`);
}
// Keep the personal signing identity stable across local rebuilds and APK upgrades.
const signingDir = publicRelease ? resolve(process.env.FL_ANDROID_SIGNING_DIR ?? app) : app;
const signingPath = resolve(signingDir, ".android-signing.json"),
  keystore = resolve(signingDir, "financial-life.keystore");
if (publicRelease) requireRetainedSigning(keystore, signingPath);
let signing;
if (existsSync(signingPath))
  signing = JSON.parse(readFileSync(signingPath, "utf8"));
else {
  if (existsSync(keystore))
    throw new Error(
      "Signing configuration is missing. Recover .android-signing.json before rebuilding.",
    );
  signing = { password: randomBytes(32).toString("hex") };
  writeFileSync(signingPath, JSON.stringify(signing), { mode: 0o600 });
}
env.FL_STORE_PASSWORD = signing.password;
env.FL_KEYSTORE = keystore;
env.FL_NATIVE_CHECKS = check ? "1" : "0";
env.FL_PROBE_SUFFIX = probe ? ".driveprobe" : check ? ".checks" : "";
const expo = publicRelease ? JSON.parse(readFileSync(resolve(app, "app.json"), "utf8")).expo : undefined;
let pilot;
if (publicRelease) {
  if (expo.version !== version.split("-")[0]) throw new Error("The release tag must match the configured Android application version.");
  const caller = process.env.INIT_CWD ?? process.cwd();
  pilot = readApk(resolve(caller, values["pilot-apk"]), env.ANDROID_HOME, env);
  verifyPilot(pilot, values["pilot-signer-sha256"], retainedFingerprint(keystore, env), expo.android);
  const root = fileURLToPath(new URL("../", import.meta.url));
  const commit = verifyReleaseCheckout(values.tag, root);
  console.log(`Release source commit: ${commit}`);
  console.log(`Verified pilot APK: ${pilot.packageId}, version code ${pilot.versionCode}, certificate ${pilot.signer}`);
}
if (!existsSync(keystore))
  run("keytool", [
    "-genkeypair",
    "-keystore",
    keystore,
    "-alias",
    "financial-life",
    "-keyalg",
    "RSA",
    "-keysize",
    "3072",
    "-validity",
    "10000",
    "-storepass:env",
    "FL_STORE_PASSWORD",
    "-keypass:env",
    "FL_STORE_PASSWORD",
    "-dname",
    "CN=Financial Life Personal Android",
  ]);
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
if (!gradle.includes("FL_KEYSTORE")) {
  gradle = gradle.replace(
    "signingConfigs {",
    `signingConfigs {
        personal {
            storeFile file(System.getenv('FL_KEYSTORE'))
            storePassword System.getenv('FL_STORE_PASSWORD')
            keyAlias 'financial-life'
            keyPassword System.getenv('FL_STORE_PASSWORD')
        }`,
  );
  gradle = gradle.replace(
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
    ":app:assembleRelease",
    "-PreactNativeArchitectures=arm64-v8a",
    "--console=plain",
    "--max-workers=4",
  ],
  resolve(app, "android"),
);
const destination = resolve(app, "artifacts");
const builtApk = resolve(app, "android/app/build/outputs/apk/release/app-release.apk");
if (publicRelease) {
  const candidate = readApk(builtApk, env.ANDROID_HOME, env);
  verifyPublicApk(candidate, pilot, expo.android, expo.version);
  const output = exportAsset(builtApk, destination, `vault-in-time-${version}-android-arm64.apk`);
  console.log(`APK: ${output}\nVersion code: ${candidate.versionCode}\nCertificate SHA-256: ${candidate.signer}`);
  process.exit(0);
}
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
