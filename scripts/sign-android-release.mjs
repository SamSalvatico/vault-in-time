import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { androidBuildTools, publicAndroidEnvironment, readApk, readApkMetadata, requireRetainedSigning,
  retainedFingerprint, verifyApkMetadata, verifyPilot, verifyPublicApk } from "./lib/android-release.mjs";
import { exportAsset, fileSha256, releaseVersion, verifyReleaseCheckout } from "./lib/release-asset.mjs";

export function signAndroidRelease({ input, sha256, pilotApk, pilotSigner, signingDirectory, output, version, expo, env }) {
  const temporary = mkdtempSync(join(tmpdir(), "vault-in-time-android-release-"));
  try {
    const unsigned = join(temporary, "unsigned.apk");
    copyFileSync(input, unsigned);
    if (fileSha256(unsigned) !== sha256) throw new Error("The APK checksum does not match the reviewed candidate.");

    const sdk = env.ANDROID_HOME;
    const tools = androidBuildTools(sdk, ["apksigner", "aapt", "zipalign"]);
    const pilot = readApk(pilotApk, sdk, env);
    verifyApkMetadata(readApkMetadata(unsigned, tools, env), expo.android, expo.version);
    const aligned = join(temporary, "aligned.apk");
    execFileSync(join(tools, "zipalign"), ["-P", "16", "-f", "4", unsigned, aligned], { env, stdio: "inherit" });

    const keystore = join(signingDirectory, "financial-life.keystore");
    const configuration = join(signingDirectory, ".android-signing.json");
    requireRetainedSigning(keystore, configuration);
    const { password } = JSON.parse(readFileSync(configuration, "utf8"));
    if (typeof password !== "string" || !password) throw new Error("The Android signing password is missing.");
    const signingEnv = { ...env, FL_STORE_PASSWORD: password };
    verifyPilot(pilot, pilotSigner, retainedFingerprint(keystore, signingEnv), expo.android);

    const signed = join(temporary, "signed.apk");
    execFileSync(join(tools, "apksigner"), ["sign", "--ks", keystore, "--ks-key-alias", "financial-life",
      "--ks-pass", "env:FL_STORE_PASSWORD", "--key-pass", "env:FL_STORE_PASSWORD", "--out", signed, aligned],
    { env: signingEnv, stdio: "inherit" });
    const candidate = readApk(signed, sdk, env);
    verifyPublicApk(candidate, pilot, expo.android, expo.version);
    const asset = exportAsset(signed, output, `vault-in-time-${version}-android-arm64.apk`);
    return { asset, versionCode: candidate.versionCode, signer: candidate.signer };
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      input: { type: "string" }, sha256: { type: "string" }, tag: { type: "string" }, output: { type: "string" },
      "pilot-apk": { type: "string" }, "pilot-signer-sha256": { type: "string" },
    } });
    if (!values.input || !/^[a-f0-9]{64}$/.test(values.sha256 ?? "") || !values.tag || !values.output ||
      !values["pilot-apk"] || !values["pilot-signer-sha256"]) {
      throw new Error("Usage: node scripts/sign-android-release.mjs --input APK --sha256 SHA256 --tag TAG --pilot-apk APK --pilot-signer-sha256 SHA256 --output DIRECTORY");
    }
    const signingDirectory = process.env.FL_ANDROID_SIGNING_DIR;
    if (!signingDirectory || !isAbsolute(signingDirectory)) {
      throw new Error("Set FL_ANDROID_SIGNING_DIR to the absolute directory holding the retained signing files on this signing host.");
    }
    const root = fileURLToPath(new URL("../", import.meta.url));
    const version = releaseVersion(values.tag);
    const { expo } = JSON.parse(readFileSync(join(root, "apps/mobile/app.json"), "utf8"));
    if (expo.version !== version.split("-")[0]) throw new Error("The release tag must match the configured Android application version.");
    const commit = verifyReleaseCheckout(values.tag, root);
    const env = publicAndroidEnvironment({ ...process.env, ANDROID_HOME: process.env.ANDROID_HOME ?? join(homedir(), "Library/Android/sdk") });
    const { asset, versionCode, signer } = signAndroidRelease({ input: resolve(values.input), sha256: values.sha256,
      pilotApk: resolve(values["pilot-apk"]), pilotSigner: values["pilot-signer-sha256"], signingDirectory,
      output: resolve(values.output), version, expo, env });
    console.log(`APK: ${asset}\nRelease source commit: ${commit}\nVersion code: ${versionCode}\nCertificate SHA-256: ${signer}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
