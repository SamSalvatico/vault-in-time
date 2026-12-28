const { readFile, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { withAppBuildGradle, withProjectBuildGradle, withGradleProperties, withDangerousMod } = require("expo/config-plugins");

// Set lower bounds only where the affected modules already occur.
function constrain(source, configuration, modules) {
  const marker = "// Vault " + configuration + " dependency constraints";
  const previous = new RegExp("^[ \\t]*" + marker + "[\\s\\S]*?// End Vault constraints\\n", "m");
  const clean = source.replace(previous, "");
  const anchor = /^([ \t]*)dependencies\s*\{[ \t]*$/m;
  if (!anchor.test(clean)) throw new Error("Missing Gradle dependencies block for " + configuration);
  return clean.replace(anchor, (line, indent) => [
    line,
    indent + "    " + marker,
    indent + "    constraints {",
    ...modules.map(module => indent + '        ' + configuration + '("' + module + '")'),
    indent + "    }",
    indent + "    // End Vault constraints",
  ].join("\n"));
}

module.exports = function withAndroidDependencies(config) {
  config = withGradleProperties(config, mod => {
    const key = "android.kotlinVersion";
    mod.modResults = mod.modResults.filter(entry => entry.key !== key);
    mod.modResults.push({ type: "property", key, value: "2.4.20" });
    return mod;
  });
  config = withAppBuildGradle(config, mod => {
    mod.modResults.contents = constrain(mod.modResults.contents, "implementation", [
      "com.google.code.gson:gson:2.13.2",
      "commons-io:commons-io:2.16.1",
    ]);
    return mod;
  });
  config = withProjectBuildGradle(config, mod => {
    mod.modResults.contents = constrain(mod.modResults.contents, "classpath", [
      "com.google.guava:guava:33.7.2-jre",
      "org.apache.commons:commons-lang3:3.18.0",
      "org.bitbucket.b_c:jose4j:0.9.6",
      "org.bouncycastle:bcpkix-jdk18on:1.85",
      "org.bouncycastle:bcprov-jdk18on:1.85",
      "org.bouncycastle:bcutil-jdk18on:1.85",
      "org.jdom:jdom2:2.0.6.1",
    ]);
    return mod;
  });
  return withDangerousMod(config, ["android", async mod => {
    const file = join(mod.modRequest.platformProjectRoot, "gradle/wrapper/gradle-wrapper.properties");
    const source = await readFile(file, "utf8");
    // https://services.gradle.org/distributions/gradle-9.4.1-bin.zip.sha256
    const checksum = "2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb";
    const url = "distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip";
    const urls = source.split(/\r?\n/).filter(line => line.startsWith("distributionUrl="));
    if (urls.length !== 1 || urls[0] !== url) throw new Error("Review the Gradle wrapper URL and checksum together.");
    const clean = source.replace(/^distributionSha256Sum=.*\r?\n?/gm, "");
    await writeFile(file, clean.replace(url, url + "\ndistributionSha256Sum=" + checksum));
    return mod;
  }]);
};
