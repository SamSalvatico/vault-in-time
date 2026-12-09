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

test("the Android signing environment can be prepared without an OAuth client ID", async () => {
  const { publicAndroidEnvironment } = await import(modulePath);
  const env = publicAndroidEnvironment({
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "123-pilot.apps.googleusercontent.com",
    FL_STORE_PASSWORD: "fictional-signing-password",
  });
  assert.equal(env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, "");
  assert.equal(env.FL_STORE_PASSWORD, undefined);
});

test("public Android build uses an explicit release OAuth client and discards local settings", async () => {
  const { publicAndroidBuildEnvironment } = await import(modulePath);
  const env = publicAndroidBuildEnvironment({
    PATH: "/build-tools",
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "123-pilot.apps.googleusercontent.com",
    FL_ANDROID_SIGNING_DIR: "/offline-signer",
    FL_KEYSTORE: "/offline-signer/key",
    FL_STORE_PASSWORD: "a fictional test value",
  }, "123-release.apps.googleusercontent.com");
  assert.equal(env.PATH, "/build-tools");
  assert.equal(env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, "123-release.apps.googleusercontent.com");
  assert.equal(env.EXPO_NO_DOTENV, "1");
  assert.equal(env.FL_ANDROID_SIGNING_DIR, undefined);
  assert.equal(env.FL_KEYSTORE, undefined);
  assert.equal(env.FL_STORE_PASSWORD, undefined);
});

test("public Android builds require a valid release client even when a pilot ID is set", async () => {
  const { publicAndroidBuildEnvironment } = await import(modulePath);
  const env = { EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "123-pilot.apps.googleusercontent.com" };
  assert.throws(() => publicAndroidBuildEnvironment(env), /release Google web client ID/);
  assert.throws(() => publicAndroidBuildEnvironment(env, "not-a-client-id"), /release Google web client ID/);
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

test("APK verification reads certificate digests from current and earlier Android SDK output", async () => {
  const { readSignerFingerprint } = await import(modulePath);
  const current = `V3.0 Signer: certificate SHA-256 digest: ${signer}`;
  assert.equal(readSignerFingerprint(current), signer);
  assert.equal(readSignerFingerprint(`Signer #1 certificate SHA-256 digest: ${signer}`), signer);
  assert.throws(() => readSignerFingerprint(`${current}\nV2 Signer: certificate SHA-256 digest: ${"b".repeat(64)}`),
    /one verified signing certificate/);
});

test("final APK must retain the verified signer and configured ARM64 manifest", async () => {
  const { verifyPublicApk } = await import(modulePath);
  const final = { ...known, versionCode: 2, versionName: "0.1.0", architectures: ["arm64-v8a"] };
  assert.doesNotThrow(() => verifyPublicApk(final, known, incoming, "0.1.0"));
  assert.throws(() => verifyPublicApk({ ...final, signer: "b".repeat(64) }, known, incoming, "0.1.0"), /certificate/);
  assert.throws(() => verifyPublicApk({ ...final, architectures: ["arm64-v8a", "x86_64"] }, known, incoming, "0.1.0"), /ARM64/);
});
