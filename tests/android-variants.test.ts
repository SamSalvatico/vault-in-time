import { test } from "node:test";
import assert from "node:assert/strict";
import { configureVariants } from "../scripts/lib/android-variants.ts";
test("build variants migrate old offline Gradle output and remain idempotent", () => {
  const old = `android { defaultConfig {\n applicationId 'app.vaultintime.companion'\n applicationIdSuffix (System.getenv('FL_NATIVE_CHECKS') == '1' ? '.checks' : '')\n} }\ntasks.configureEach { task ->\n if (task.name == 'createBundleReleaseJsAndAssets') {\n task.inputs.property('financialLifeChecks', providers.environmentVariable('EXPO_PUBLIC_NATIVE_CHECKS').orElse('0'))\n }\n}`;
  for (const input of [
    old,
    "android { defaultConfig {\n applicationId 'app.vaultintime.companion'\n} }",
  ]) {
    const changed = configureVariants(input);
    assert.equal(changed, configureVariants(changed));
    assert.equal(changed.match(/applicationIdSuffix/g)?.length, 1);
    assert.ok(changed.includes("FL_PROBE_SUFFIX"));
    assert.equal(changed.match(/financialLifeDriveProbe/g)?.length, 1);
    assert.equal(changed.match(/financialLifeChecks/g)?.length, 1);
    assert.equal(changed.match(/financialLifeGoogleClient/g)?.length, 1);
    assert.ok(changed.includes("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID"));
  }
});
