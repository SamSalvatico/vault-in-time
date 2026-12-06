import assert from "node:assert/strict";
import { test } from "node:test";

const modulePath = new URL("../scripts/lib/android-release.mjs", import.meta.url).href;
const signer = "a".repeat(64);
const known = { packageId: "app.financiallife.companion", versionCode: 1, signer };
const incoming = { package: "app.financiallife.companion", versionCode: 2 };

test("public Android build requires both retained signing files", async () => {
  const { requireRetainedSigning } = await import(modulePath);
  assert.throws(() => requireRetainedSigning("/missing/keystore", "/missing/signing.json"), /Retained Android keystore/);
});

test("public Android build suppresses pilot OAuth inputs and dotenv", async () => {
  const { publicAndroidEnvironment } = await import(modulePath);
  const env = publicAndroidEnvironment({ EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "123-pilot.apps.googleusercontent.com" });
  assert.equal(env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, "");
  assert.equal(env.EXPO_NO_DOTENV, "1");
});

test("APK verification binds the checked pilot, signing key, package ID and increasing code", async () => {
  const { readApk, verifyPilot } = await import(modulePath);
  assert.throws(() => readApk("/missing/pilot.apk", "/missing/sdk", {}), /Pilot APK or candidate APK does not exist/);
  assert.throws(() => verifyPilot(known, "b".repeat(64), signer, incoming), /Pilot APK does not match/);
  assert.throws(() => verifyPilot(known, signer, "b".repeat(64), incoming), /retained signing key/);
  assert.throws(() => verifyPilot({ ...known, packageId: "app.unknown" }, signer, signer, incoming), /package ID/);
  assert.throws(() => verifyPilot(known, signer, signer, { ...incoming, package: "app.unknown" }), /package ID/);
  assert.throws(() => verifyPilot(known, signer, signer, { ...incoming, versionCode: 1 }), /version code must exceed/);
  assert.throws(() => verifyPilot(known, signer, signer, { ...incoming, versionCode: 0 }), /version code must exceed/);
  assert.doesNotThrow(() => verifyPilot(known, signer, signer, incoming));
});

test("final APK must retain the verified signer and configured ARM64 manifest", async () => {
  const { verifyPublicApk } = await import(modulePath);
  const final = { ...known, versionCode: 2, versionName: "0.1.0", architectures: ["arm64-v8a"] };
  assert.doesNotThrow(() => verifyPublicApk(final, known, incoming, "0.1.0"));
  assert.throws(() => verifyPublicApk({ ...final, signer: "b".repeat(64) }, known, incoming, "0.1.0"), /certificate/);
  assert.throws(() => verifyPublicApk({ ...final, architectures: ["arm64-v8a", "x86_64"] }, known, incoming, "0.1.0"), /ARM64/);
});
