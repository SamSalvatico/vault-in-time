# Offline Android companion

The companion runs independently of the desktop API. Financial reads and edits use local SQLite. Price fetching and optional Google Drive sync require internet access.

## Build and install

The target is a Pixel 8 Pro running Android 17. The APK contains ARM64 native libraries and its JavaScript bundle. It needs no Metro server, desktop server, Expo account, or cloud build service.

Requirements verified for this checkout:

| Component | Version |
| --- | --- |
| Node | 26.15.1 or newer |
| pnpm | 12.29.0 |
| Expo | 58.1.5 (SDK 58) |
| React Native | 0.88.2 |
| Mobile React | 19.3.0 |
| Expo SQLite | 58.0.20 |
| Java | Zulu OpenJDK 17.0.21.1 |
| Gradle wrapper | 9.4.1 |
| Android Gradle Plugin | 9.2.1 |
| Kotlin Gradle plugin (root build) | 2.4.20 |
| Android compile SDK | 37 |
| Android target SDK | 36 |

Mobile owns its separate React version. See [Expo's SDK matrix](https://docs.expo.dev/versions/latest/), [monorepo guidance](https://docs.expo.dev/guides/monorepos/), and [SQLite API](https://docs.expo.dev/versions/latest/sdk/sqlite/).

1. Run `pnpm install --frozen-lockfile` from the repository root.
2. Set `ANDROID_HOME` if the SDK is not at `~/Library/Android/sdk`. Use Java 17 for this build.
3. Run `pnpm mobile:apk`.
4. Find `apps/mobile/artifacts/vault-in-time.apk` and its `.sha256` file.
5. Follow [Download and install](https://samsalvatico.github.io/vault-in-time/docs/download-and-install/#android) for device installation and updates.

For USB testing, run `adb install -r apps/mobile/artifacts/vault-in-time.apk`. Choose a device with `adb -s SERIAL` if more than one is connected.

The build script generates a personal signing key once. Keep both `apps/mobile/financial-life.keystore` and `apps/mobile/.android-signing.json` in a private backup. These files are ignored by git. Future APK upgrades need the same signing identity. The JSON file contains the signing password. Do not publish either file.

`apps/mobile/android/` is generated and ignored. The build script applies local release signing after Expo prebuild. No generated native project or APK is committed.

## Android dependency security

Expo runs [with-android-dependencies.cjs](../apps/mobile/plugins/with-android-dependencies.cjs) during prebuild. It sets the root Kotlin version and separate minimum versions for app and build dependencies. When the template changes, verify the wrapper URL and [distribution checksum](https://gradle.org/release-checksums/) together. The checksum protects new downloads. Use a fresh Gradle cache if the existing distribution is untrusted.

Gradle 9.9.4 fails to compile React Native 0.88.2's settings plugin. That included build uses Kotlin 2.2.0, which cannot read Gradle's Kotlin 2.4 metadata. The root Kotlin setting does not change that compiler. Recheck the [Gradle compatibility table](https://docs.gradle.org/current/userguide/compatibility.html) when updating React Native.

Gradle 9.4.1 still has [security advisories](https://github.com/gradle/gradle/security/advisories), including critical issues in generated accessors. Its bundled [Plexus Utils 3.5.1](https://osv.dev/vulnerability/GHSA-6fmv-xxpf-w3cw) also remains affected. Use isolated build workers, trusted dependencies and private caches. Keep signing keys away from untrusted builds. A distribution checksum cannot fix these issues.

Expo SQLite 58.0.20 still embeds SQLCipher 4.17.0 with SQLite 3.53.3. [SQLite lists ten fixes in 3.54.0](https://sqlite.org/cves.html) for CVE-2026-119371 through CVE-2026-119379 and CVE-2026-119591. The app imports validated backup records. It provides no general SQL or database file import. A malformed local write-ahead log remains relevant during migration. Keep SQLCipher enabled. Before changing the engine, verify encrypted upgrades, PIN unlock, migrations, backup import and recovery with a supported Expo build.

## Using the app

Follow the User Guide to [record a transaction](https://samsalvatico.github.io/vault-in-time/docs/record-a-transaction/#android), [read the portfolio overview](https://samsalvatico.github.io/vault-in-time/docs/read-a-report/#android), or [back up and restore](https://samsalvatico.github.io/vault-in-time/docs/backup-and-restore/#android).

Open **Records → Prices** to see saved price observations, newest first. Filter by instrument or select **Add price** to enter an observation. Select **Fetch quotes** to choose instruments and a date. Inspect existing and incoming quotes before saving. Cached quotes remain available offline.

Date fields support typed YYYY-MM-DD entry and a calendar button. Set date applies the selected day; Cancel keeps the current value.
Today beside each date field applies the device's current local calendar date as YYYY-MM-DD.
Optional account tracking dates also offer Clear. Record changes still require Save.

Cash snapshots remain independent of transactions. Optional transaction cash adjustments affect calculated cash only. Imported redemption transactions keep their action and can be edited without conversion into sales. Same-day order remains intact; use desktop to change that order.

The phone includes asset history in Overview. Other historical reports, monthly review editing, allocation planning and bond-calendar editing remain desktop features. Their records and completion evidence remain in the phone dataset and its exports. An edit that affects a review marks affected current checks for review through the existing SQLite triggers. Historical completion evidence stays retained.

JSON exports contain unencrypted financial data. Provider credentials stay in Android SecureStore and never enter financial backups. Destination day settings remain unchanged during import. The phone accepts JSON files up to 64 MiB; malformed, corrupt or incompatible files cannot replace the dataset.

A successful replacement rotates the recovery copy once. A repeated operation with the same identity returns its saved result. If the process stops before commit, SQLite rolls back the replacement and retains the previous dataset and recovery copy. **Import & export** shows the last replacement result after restart.

## Native verification

Run the isolated verification build with `pnpm --filter @financial-life/mobile checks:apk`. It uses application ID `app.vaultintime.companion.checks` and database `native-checks.sqlite`. It cannot access the personal application's storage.

The test fixture is fictional. It contains records in every portable table, including income, bond schedules, receipt links, allocation settings, import and price receipts, current monthly checks, historical completion versions and an unidentified historical instrument.

The verification build logs lines prefixed `FL_CHECK` and native export chunks prefixed `FL_EXPORT`. A complete run ends with `ALL_NATIVE_CHECKS_PASSED`. Native interruption checks use these commands after installing the checks APK:

```sh
adb shell am start -W -a android.intent.action.VIEW \
  -d 'financiallife://checks?phase=prepare-crash' \
  app.vaultintime.companion.checks
# Wait for FL_CHECK READY_TO_KILL in logcat, then:
adb shell am force-stop app.vaultintime.companion.checks
adb shell am start -W -a android.intent.action.VIEW \
  -d 'financiallife://checks?phase=recover' \
  app.vaultintime.companion.checks
```

The normal APK excludes the verification entry point and fixture from its JavaScript bundle. The check APK emits fictional backup data to logs for desktop round-trip validation. Do not adapt that logging to the personal database.

## Physical Pixel checks

These checks require the phone and its owner. Emulator evidence cannot replace them.

- Install the APK on Android 17. Confirm the app opens without Metro or desktop services.
- Enable airplane mode. Import a desktop backup from Files. Check totals, holdings, cash, allocation and source dates against desktop.
- Create and edit each record type. Cancel an edit and a deletion. Confirm that invalid sale histories and dependent deletions fail.
- Force-stop and reopen after committed edits. Confirm that offline data remains. Test replacement and recovery with disposable data first.
- Export through Android sharing, then import that file on desktop. Compare retained desktop-only records and review evidence.
- Save the local EODHD credential. Restart, fetch a valid EUR listing/date, inspect the quote, and save it separately. Verify a failed or disconnected request changes no saved price.
- Check the keyboard, Back gesture, display cutout, navigation bar, dark theme and large font settings.
- Check chart gestures, motion and performance on the phone. Use TalkBack to check the chart controls and date pickers.
- Install a rebuilt APK with the same signing key using an upgrade. Confirm records and the local provider credential remain.

For optional encrypted Google Drive sync, see the [setup guide and remaining device checks](google-drive-product-setup.md).

## Build and verify a public ARM64 APK

Build on a machine or under an account that cannot read the retained pilot
keystore or signing configuration. Use a fresh checkout of the exact reviewed
release tag. Install dependencies with `pnpm install --frozen-lockfile`.

Use a known-good test APK with package `app.vaultintime.companion` and the
retained signing key as the pilot APK. For the first release of this package,
build it on the signing host with `pnpm mobile:apk` before raising the version
code. Use the retained signing files at the mobile paths in [Build and install](#build-and-install)
and the release Web client ID in `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`. Save the APK
for the signing check. Read its signer, package ID, and version with `apksigner
verify --print-certs` and `aapt dump badging` from Android SDK build-tools.
Record the SHA-256 certificate fingerprint and version code in the release log.
Keep the signing password and key private.

Before you tag the release, set `expo.android.versionCode` in
`apps/mobile/app.json` above the pilot code and all published codes for this package.

Use the public Web client ID from the same production OAuth project as the
desktop clients. Register the Android client with the package ID and the
SHA-1 fingerprint of the retained signing certificate.

```sh
pnpm mobile:apk -- --public-release --tag v0.1.0-rc.1 \
  --google-web-client-id YOUR_RELEASE_WEB_CLIENT_ID
```

The build uses the explicit release client ID and exports a candidate APK with
`-unsigned.apk` in its filename. Record the source commit and SHA-256 from the
build output. Transfer the reviewed candidate to the signing host.

On the signing host, use a separate clean checkout of the reviewed tag.
Set `FL_ANDROID_SIGNING_DIR` to the absolute path where that host keeps
`financial-life.keystore` and `.android-signing.json`. Keep the retained
key on the signing host for future public updates. Use separate keys for local builds.

```sh
node scripts/sign-android-release.mjs --tag v0.1.0-rc.1 \
  --input /path/to/vault-in-time-0.1.0-rc.1-android-arm64-unsigned.apk \
  --sha256 REVIEWED_CANDIDATE_SHA256 \
  --pilot-apk /path/to/known-good-pilot.apk \
  --pilot-signer-sha256 RECORDED_SIGNER_SHA256 --output dist/release
```

The signing command checks the candidate checksum, app ID, version, and
architecture before signing. It verifies the pilot certificate and the signed APK
before exporting the public APK and checksum in `dist/release/`.

On a supported Android device, check a clean install and an update from the
signed test APK with fictional data. For an older pilot with the previous package,
check that you can export a backup and restore it in the new app.
Verify device unlock, local records, backup, and Google sign-in with a
fictional dataset. Verify sync with a second supported platform. Record the
device model, Android version, app ID,
version code, and certificate fingerprint.

Follow the [prerelease draft procedure](macos-distribution.md#prepare-a-prerelease-draft)
after you verify the APK and its checksum.
