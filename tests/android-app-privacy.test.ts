import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const withPrivacy = require('../apps/mobile/plugins/with-app-privacy.cjs');
const activity = `package app.vaultintime.companion
import android.os.Bundle
class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }
}`;
async function apply(contents: string, language = 'kt') {
  const config = withPrivacy({ name: 'test', slug: 'test' });
  const result = await config.mods.android.mainActivity({
    ...config,
    modRequest: { platform: 'android', modName: 'mainActivity', projectRoot: process.cwd(), introspect: false },
    modResults: { contents, language, path: 'MainActivity.kt' },
  });
  return result.modResults.contents as string;
}
test('generated Kotlin activity always protects recents with one API-33 guarded call', async () => {
  const once = await apply(activity), twice = await apply(once);
  assert.equal(once, twice);
  assert.equal(once.match(/setRecentsScreenshotEnabled\(false\)/g)?.length, 1);
  assert.match(once, /if \(android\.os\.Build\.VERSION\.SDK_INT >= 33\)\s*\{\s*setRecentsScreenshotEnabled\(false\)/);
  assert.ok(once.indexOf('setRecentsScreenshotEnabled') > once.indexOf('super.onCreate(null)'));
});
test('privacy plugin accepts generated onCreate with saved state and a semicolon', async () => {
  assert.match(await apply(activity.replace('super.onCreate(null)', 'super.onCreate(savedInstanceState);')), /setRecentsScreenshotEnabled/);
});
test('unsupported languages and missing insertion points fail the build', async () => {
  await assert.rejects(() => apply(activity, 'java'), /Kotlin/);
  await assert.rejects(() => apply('class MainActivity : ReactActivity() {}'), /onCreate/);
  await assert.rejects(() => apply(activity.replace('super.onCreate(null)', '// no parent call')), /onCreate/);
});
test('app dialogs retain focus while system blur observes every app window', async () => {
  const result = await apply(activity);
  assert.match(result, /override fun onWindowFocusChanged\(hasFocus: Boolean\)/);
  assert.match(result, /WindowInspector\.getGlobalWindowViews\(\)/);
  assert.match(result, /addOnWindowFocusChangeListener/);
  assert.match(result, /val focused = roots\.any\s*\{ it\.hasWindowFocus\(\) \}/);
  assert.match(result, /if \(finoraLastFocus != focused\)/);
  assert.match(result, /super\.onWindowFocusChanged\(focused\)/);
  assert.match(result, /postDelayed/);
  assert.match(result, /removeOnWindowFocusChangeListener/);
  assert.match(result, /override fun onWindowAttributesChanged/);
  assert.match(result, /FLAG_SECURE/);
  assert.match(result, /updateViewLayout/);
  assert.match(result, /addExtraWindowEventListener/);
  assert.match(result, /registerFragmentLifecycleCallbacks/);
  assert.match(result, /onExtraWindowCreate/);
  assert.match(result, /override fun onFragmentStarted/);
  assert.match(result, /super\.onCreate\(null\)[\s\S]*?finoraRegisterWindows\(\)/);
  assert.equal(await apply(result), result);
});
