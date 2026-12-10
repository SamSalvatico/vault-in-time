const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

module.exports = function withPredictiveBack(config) {
  // React Native 0.88 only forwards predictive Back to JS on Android 16 and later.
  // https://github.com/react/react-native/issues/58407
  config = withAndroidManifest(config, mod => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    application.$['android:enableOnBackInvokedCallback'] = '@bool/vault_predictive_back';
    return mod;
  });

  return withDangerousMod(config, ['android', async mod => {
    const resources = join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res');
    for (const [directory, enabled] of [['values', false], ['values-v36', true]]) {
      const path = join(resources, directory);
      await mkdir(path, { recursive: true });
      await writeFile(join(path, 'vault_predictive_back.xml'),
        `<resources><bool name="vault_predictive_back">${enabled}</bool></resources>\n`);
    }
    return mod;
  }]);
};
