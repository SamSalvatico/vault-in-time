import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { androidWebClientId } from "./android-oauth.ts";

const appId = "app.financiallife.companion";

export function requireRetainedSigning(keystore, configuration) {
  if (!existsSync(keystore) || !existsSync(configuration)) {
    throw new Error("Retained Android keystore and .android-signing.json are required for a public APK.");
  }
}

export function publicAndroidEnvironment(env) {
  const build = { ...env, EXPO_NO_DOTENV: "1", EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "" };
  for (const key of ["FL_ANDROID_SIGNING_DIR", "FL_KEYSTORE", "FL_STORE_PASSWORD"]) delete build[key];
  return build;
}

export function publicAndroidBuildEnvironment(env, webClientId) {
  let releaseClientId;
  try { releaseClientId = androidWebClientId(webClientId ?? "", ""); }
  catch { throw new Error("Supply a valid release Google web client ID with --google-web-client-id."); }
  return { ...publicAndroidEnvironment(env), EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: releaseClientId };
}

function fingerprint(input) {
  const value = input?.replaceAll(":", "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(value ?? "")) throw new Error("Supply the pilot certificate SHA-256 fingerprint.");
  return value;
}

export function androidBuildTools(sdk, required) {
  const directory = join(sdk, "build-tools");
  const tools = readdirSync(directory)
    .filter(version => /^\d+\.\d+\.\d+$/.test(version))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map(version => join(directory, version))
    .find(path => required.every(tool => existsSync(join(path, tool))));
  if (!tools) throw new Error(`Install Android SDK build-tools with ${required.join(", ")}.`);
  return tools;
}

export function readApk(file, sdk, env) {
  if (!existsSync(file)) throw new Error("Pilot APK or candidate APK does not exist.");
  const tools = androidBuildTools(sdk, ["apksigner", "aapt"]);
  const verify = execFileSync(join(tools, "apksigner"), ["verify", "--print-certs", file], { env, encoding: "utf8" });
  return { ...readApkMetadata(file, tools, env), signer: readSignerFingerprint(verify) };
}

export function readSignerFingerprint(verification) {
  const signers = new Set([...verification.matchAll(/^(?:Signer #\d+|V\d+(?:\.\d+)* Signer):? certificate SHA-256 digest: ([0-9a-f]{64})\s*$/gim)]
    .map(match => fingerprint(match[1])));
  if (signers.size !== 1) throw new Error("The APK must have one verified signing certificate.");
  return [...signers][0];
}

export function readApkMetadata(file, tools, env) {
  const manifest = execFileSync(join(tools, "aapt"), ["dump", "badging", file], { env, encoding: "utf8" });
  const fields = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'/m.exec(manifest);
  if (!fields) throw new Error("Cannot read the APK package ID and version.");
  const nativeCode = /^native-code:(.*)$/m.exec(manifest)?.[1] ?? "";
  return {
    packageId: fields[1], versionCode: Number(fields[2]), versionName: fields[3],
    architectures: [...nativeCode.matchAll(/'([^']+)'/g)].map(match => match[1]),
  };
}

export function retainedFingerprint(keystore, env) {
  const certificate = execFileSync("keytool", ["-exportcert", "-keystore", keystore, "-alias", "financial-life", "-storepass:env", "FL_STORE_PASSWORD"], { env });
  return createHash("sha256").update(certificate).digest("hex");
}

export function verifyPilot(pilot, recorded, retained, configured) {
  if (pilot.signer !== fingerprint(recorded)) throw new Error("Pilot APK does not match the recorded signing certificate.");
  if (retained !== pilot.signer) throw new Error("The retained signing key does not match the pilot APK certificate.");
  if (pilot.packageId !== appId || configured.package !== appId) throw new Error(`The pilot and the release must use package ID ${appId}.`);
  if (!Number.isSafeInteger(configured.versionCode) || configured.versionCode <= pilot.versionCode) {
    throw new Error(`The Android version code must exceed pilot version code ${pilot.versionCode}.`);
  }
}

export function verifyPublicApk(candidate, pilot, configured, versionName) {
  if (candidate.signer !== pilot.signer) throw new Error("The completed APK signing certificate differs from the verified pilot certificate.");
  verifyApkMetadata(candidate, configured, versionName);
}

export function verifyApkMetadata(candidate, configured, versionName) {
  if (candidate.packageId !== appId || candidate.versionCode !== configured.versionCode || candidate.versionName !== versionName) {
    throw new Error("The completed APK package ID or version differs from the release configuration.");
  }
  if (candidate.architectures.join(",") !== "arm64-v8a") throw new Error("The public APK must contain only ARM64 native code.");
}
