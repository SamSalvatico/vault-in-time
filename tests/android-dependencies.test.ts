import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { expo } = require("../apps/mobile/app.json");
const plugin = "./plugins/with-android-dependencies.cjs";
const { android } = require("../apps/mobile/" + plugin)(expo).mods;

test("Expo keeps one Kotlin version and preserves SQLCipher on regeneration", async () => {
  const cipher = { type: "property", key: "expo.sqlite.useSQLCipher", value: "true" };
  const kotlin = { type: "property", key: "android.kotlinVersion", value: "2.2.10" };
  const apply = async (modResults: typeof cipher[]) =>
    (await android.gradleProperties({ modResults, modRequest: {} })).modResults;
  const result = await apply([kotlin, cipher]);
  assert.deepEqual(result, [cipher, { ...kotlin, value: "2.4.20" }]);
  assert.deepEqual(await apply(result), result);
});

test("Expo keeps Android dependency constraints scoped and repeatable", async () => {
  assert.ok(expo.plugins.includes(plugin));
  async function apply(name: string, contents: string) {
    const result = await android[name]({ modResults: { contents }, modRequest: {} });
    return result.modResults.contents as string;
  }
  for (const name of ["appBuildGradle", "projectBuildGradle"]) {
    const original = 'dependencies {\n    // existing dependencies\n}';
    const result = await apply(name, original);
    assert.equal(await apply(name, result), result);
    assert.ok(result.includes("// existing dependencies"));
    if (name === "appBuildGradle") {
      assert.ok(result.includes('implementation("com.google.code.gson:gson:2.13.2")'));
      assert.ok(result.includes('implementation("commons-io:commons-io:2.16.1")'));
      assert.doesNotMatch(result, /classpath/);
    } else {
      assert.ok(result.includes('classpath("org.bouncycastle:bcprov-jdk18on:1.85")'));
      assert.doesNotMatch(result, /implementation/);
    }
    await assert.rejects(apply(name, "plugins {}"), /Missing Gradle dependencies/);
  }
});

test("Expo pairs the wrapper checksum with the reviewed Gradle distribution", async t => {
  const root = await mkdtemp(join(tmpdir(), "vault-wrapper-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "gradle/wrapper"), { recursive: true });
  const file = join(root, "gradle/wrapper/gradle-wrapper.properties");
  const url = "distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip";
  const apply = () => android.dangerous({ modRequest: { platformProjectRoot: root } });
  await writeFile(file, url + "\nnetworkTimeout=10000\n");
  await apply();
  await apply();
  assert.equal(await readFile(file, "utf8"), url + "\ndistributionSha256Sum=2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb\nnetworkTimeout=10000\n");
  await writeFile(file, url.replace("9.4.1", "9.9.4"));
  await assert.rejects(apply(), /Review the Gradle wrapper/);
});
