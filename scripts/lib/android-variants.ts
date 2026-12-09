/** Migrate generated offline/probe Gradle snippets without duplicating suffixes or cached entry inputs. */
export function configureVariants(source: string): string {
  let result = source.replace(
    /^\s*applicationIdSuffix[^\n]*(?:FL_NATIVE_CHECKS|FL_PROBE_SUFFIX)[^\n]*\n/gm,
    "",
  );
  result = result.replace(
    /applicationId 'app\.vaultintime\.companion(?:\.checks|\.driveprobe)?'/,
    "applicationId 'app.vaultintime.companion'\n        applicationIdSuffix (System.getenv('FL_PROBE_SUFFIX') ?: '')",
  );
  if (!result.includes("task.inputs.property('financialLifeChecks'"))
    result += `\ntasks.configureEach { task ->
    if (task.name == 'createBundleReleaseJsAndAssets') {
        task.inputs.property('financialLifeChecks', providers.environmentVariable('EXPO_PUBLIC_NATIVE_CHECKS').orElse('0'))
    }
}\n`;
  if (!result.includes("task.inputs.property('financialLifeDriveProbe'"))
    result = result.replace(
      "task.inputs.property('financialLifeChecks',",
      "task.inputs.property('financialLifeDriveProbe', providers.environmentVariable('EXPO_PUBLIC_DRIVE_PROBE').orElse('0'))\n        task.inputs.property('financialLifeChecks',",
    );
  if (!result.includes("task.inputs.property('financialLifeGoogleClient'"))
    result = result.replace(
      "task.inputs.property('financialLifeChecks',",
      "task.inputs.property('financialLifeGoogleClient', providers.environmentVariable('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID').orElse(''))\n        task.inputs.property('financialLifeChecks',",
    );
  return result;
}
