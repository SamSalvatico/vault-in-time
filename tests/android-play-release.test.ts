import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const verifier = new URL("../scripts/verify-android-play-bundle.mjs", import.meta.url).href;
const build = new URL("../scripts/build-android.mjs", import.meta.url).pathname;

test("the Play bundle build requires public release mode", () => {
  const result = spawnSync(process.execPath, [build, "--play-bundle", "--checks"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Play bundle requires --public-release/);
});

test("Play manifest verification requires the configured production package and version", async () => {
  const { verifyPlayManifest } = await import(verifier);
  const expo = { version: "0.1.0", android: { package: "app.vaultintime.companion", versionCode: 2 } };
  const manifest = { packageId: "app.vaultintime.companion", versionName: "0.1.0", versionCode: 2, targetSdk: 36 };
  assert.doesNotThrow(() => verifyPlayManifest(manifest, expo));
  assert.throws(() => verifyPlayManifest({ ...manifest, packageId: "app.vaultintime.companion.checks" }, expo), /package ID or version/);
  assert.throws(() => verifyPlayManifest({ ...manifest, versionName: "0.1.0-rc.1" }, expo), /package ID or version/);
  assert.throws(() => verifyPlayManifest({ ...manifest, versionCode: 1 }, expo), /package ID or version/);
  assert.throws(() => verifyPlayManifest({ ...manifest, targetSdk: 35 }, expo), /target SDK/);
});

test("Play native library verification checks every load segment for 16 KB alignment", async () => {
  const { verifyElfAlignment } = await import(verifier);
  const aligned = "  LOAD 0x004000 0x008000 0x008000 0x01 0x01 R E 0x4000";
  const misaligned = "  LOAD 0x000000 0x000000 0x000000 0x01 0x01 RW  0x1000";
  const wrongOffset = "  LOAD 0x001000 0x004000 0x004000 0x01 0x01 RW  0x4000";
  assert.doesNotThrow(() => verifyElfAlignment(aligned, "libexample.so"));
  for (const headers of ["", aligned + "\n" + misaligned, wrongOffset]) {
    assert.throws(() => verifyElfAlignment(headers, "libexample.so"), /libexample.so.*16 KB/);
  }
});

test("Play bundle permissions match the release permission policy", async () => {
  const { verifyPlayPermissions } = await import(verifier);
  const permissions = [
    "android.permission.INTERNET",
    "android.permission.USE_BIOMETRIC",
    "android.permission.USE_FINGERPRINT",
    "app.vaultintime.companion.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
  ];
  const declarations = permissions.map(name => `<uses-permission android:name="${name}" />`);
  const manifest = (...entries: string[]) => `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    ${entries.join("\n")}
    <permission android:name="${permissions[3]}" android:protectionLevel="signature" />
    <application><receiver android:permission="android.permission.DUMP" /></application>
  </manifest>`;

  assert.doesNotThrow(() => verifyPlayPermissions(manifest(...declarations)));
  assert.throws(() => verifyPlayPermissions(manifest(...declarations.slice(1))), /missing.*INTERNET/);
  assert.throws(() => verifyPlayPermissions(manifest(...declarations,
    '<uses-permission-sdk-23 android:maxSdkVersion="33" android:name="android.permission.READ_MEDIA_IMAGES" />'
  )), /unexpected.*READ_MEDIA_IMAGES/);
});

test("Play native library verification rejects writable data in the last unaligned RELRO page", async () => {
  const { verifyElfAlignment } = await import(verifier);
  const writable = "  LOAD      0x004000 0x008000 0x008000 0x8000 0x8000 RW 0x4000";
  const misaligned = "  GNU_RELRO 0x004000 0x008000 0x008000 0x1000 0x1000 R  0x1";
  const aligned = "  GNU_RELRO 0x004000 0x008000 0x008000 0x4000 0x4000 R  0x1";
  const shortLoad = "  LOAD      0x004000 0x008000 0x008000 0x1000 0x1000 RW 0x4000";
  assert.throws(() => verifyElfAlignment(writable + "\n" + misaligned, "libexample.so"), /libexample.so.*16 KB.*RELRO/);
  assert.doesNotThrow(() => verifyElfAlignment(writable + "\n" + aligned, "libexample.so"));
  assert.doesNotThrow(() => verifyElfAlignment(shortLoad + "\n" + misaligned, "libexample.so"));
});
