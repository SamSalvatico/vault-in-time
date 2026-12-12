const { copyFileSync, mkdirSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

module.exports = function withFontLicenses(config) {
  return withDangerousMod(config, ['android', mod => {
    const source = join(mod.modRequest.projectRoot, 'assets', 'fonts');
    const destination = join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'assets', 'font-licenses');
    mkdirSync(destination, { recursive: true });
    for (const name of readdirSync(source).filter(name => name.endsWith('-OFL.txt'))) {
      copyFileSync(join(source, name), join(destination, name));
    }
    return mod;
  }]);
};
