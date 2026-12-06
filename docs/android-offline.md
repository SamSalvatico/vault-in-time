# Offline Android companion

The companion runs independently of the desktop API. Financial reads and edits use local SQLite. Price fetching and optional Google Drive sync require internet access.

## Build and install

The target is a Pixel 8 Pro running Android 17. The APK contains ARM64 native libraries and its JavaScript bundle. It needs no Metro server, desktop server, Expo account, or cloud build service.

Requirements verified for this checkout:

| Component | Version |
| --- | --- |
| Node | 26.13.0 or newer |
| pnpm | 12.18.0 |
| Expo | 58.1.0 (SDK 58) |
| React Native | 0.88.1 |
| Mobile React | 19.3.0 |
| Expo SQLite | 58.0.18 |
| Java | Zulu OpenJDK 17.0.21.1 |
| Gradle wrapper | 9.4.1 |
| Android compile SDK | 37 |
| Android target SDK | 36 |

Desktop direct dependencies remain unchanged. Mobile owns its separate React version. See [Expo's SDK matrix](https://docs.expo.dev/versions/latest/), [monorepo guidance](https://docs.expo.dev/guides/monorepos/), and [SQLite API](https://docs.expo.dev/versions/latest/sdk/sqlite/).

1. Run `pnpm install --frozen-lockfile` from the repository root.
2. Set `ANDROID_HOME` if the SDK is not at `~/Library/Android/sdk`. Use Java 17 for this build.
3. Run `pnpm mobile:apk`.
4. Find `apps/mobile/artifacts/vault-in-time.apk` and its `.sha256` file.
5. Follow [Download and install](https://samsalvatico.github.io/vault-in-time/docs/download-and-install/#android) for device installation and updates.

For USB testing, run `adb install -r apps/mobile/artifacts/vault-in-time.apk`. Choose a device with `adb -s SERIAL` if more than one is connected.

The build script generates a personal signing key once. Keep both `apps/mobile/financial-life.keystore` and `apps/mobile/.android-signing.json` in a private backup. These files are ignored by git. Future APK upgrades need the same signing identity. The JSON file contains the signing password. Do not publish either file.

`apps/mobile/android/` is generated and ignored. The build script applies local release signing after Expo prebuild. No generated native project or APK is committed.

## Using the app

Follow the User Guide to [record a transaction](https://samsalvatico.github.io/vault-in-time/docs/record-a-transaction/#android), [read the portfolio overview](https://samsalvatico.github.io/vault-in-time/docs/read-a-report/#android), or [back up and restore](https://samsalvatico.github.io/vault-in-time/docs/backup-and-restore/#android).

**Prices** supports manual price observations and fetching from EODHD. Select instruments and a date. Inspect the existing and incoming quotes before saving. Cached quotes remain available offline.

Date fields support typed YYYY-MM-DD entry and a calendar button. Set date applies the selected day; Cancel keeps the current value.
Today beside each date field applies the device's current local calendar date as YYYY-MM-DD.
Optional account tracking dates also offer Clear. Record changes still require Save.

Cash snapshots remain independent of transactions. Optional transaction cash adjustments affect calculated cash only. Imported redemption transactions keep their action and can be edited without conversion into sales. Same-day order remains intact; use desktop to change that order.

The phone includes asset history in Overview. Other historical reports, monthly review editing, allocation planning and bond-calendar editing remain desktop features. Their records and completion evidence remain in the phone dataset and its exports. An edit that affects a review marks affected current checks for review through the existing SQLite triggers. Historical completion evidence stays retained.

JSON exports contain unencrypted financial data. Provider credentials stay in Android SecureStore and never enter financial backups. Destination day settings remain unchanged during import. The phone accepts JSON files up to 64 MiB; malformed, corrupt or incompatible files cannot replace the dataset.

A successful replacement rotates the recovery copy once. A repeated operation with the same identity returns its saved result. If the process stops before commit, SQLite rolls back the replacement and retains the previous dataset and recovery copy. **Import & export** shows the last replacement result after restart.

## Native verification

Run the isolated verification build with `pnpm --filter @financial-life/mobile checks:apk`. It uses application ID `app.financiallife.companion.checks` and database `native-checks.sqlite`. It cannot access the personal application's storage.

The test fixture is fictional. It contains records in every portable table, including income, bond schedules, receipt links, allocation settings, import and price receipts, current monthly checks, historical completion versions and an unidentified historical instrument.

The verification build logs lines prefixed `FL_CHECK` and native export chunks prefixed `FL_EXPORT`. A complete run ends with `ALL_NATIVE_CHECKS_PASSED`. Native interruption checks use these commands after installing the checks APK:

```sh
adb shell am start -W -a android.intent.action.VIEW \
  -d 'financiallife://checks?phase=prepare-crash' \
  app.financiallife.companion.checks
# Wait for FL_CHECK READY_TO_KILL in logcat, then:
adb shell am force-stop app.financiallife.companion.checks
adb shell am start -W -a android.intent.action.VIEW \
  -d 'financiallife://checks?phase=recover' \
  app.financiallife.companion.checks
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

Use the retained pilot keystore and signing configuration in a controlled
environment. If the files are outside this checkout, set
`FL_ANDROID_SIGNING_DIR` to the directory that holds both files.

Use a known-good pilot APK. Read its signer, package ID, and version with
`apksigner verify --print-certs` and `aapt dump badging` from Android SDK
build-tools. Record the SHA-256 certificate fingerprint and version code in
the release log. Keep the signing password and key private.

Increase `expo.android.versionCode` in `apps/mobile/app.json` above both
the pilot code and all previously published Android APK codes. Check out
the exact reviewed release tag before the public build. Use a clean
checkout. The command records the commit in its output.

```sh
pnpm mobile:apk -- --public-release --tag v0.1.0-rc.1 \
  --pilot-apk /path/to/known-good-pilot.apk \
  --pilot-signer-sha256 RECORDED_SHA256
```

The public command disables pilot OAuth input and requires the same
certificate and app ID as the pilot. It checks the completed APK before
exporting the versioned APK and checksum in `apps/mobile/artifacts/`.

On a supported Android device, check a clean install and a pilot-to-public
update with fictional data. Keep the pilot installed for the update test.
Verify device unlock, local records, backup, and the absence of pilot
OAuth configuration. Record the device model, Android version, app ID,
version code, and certificate fingerprint.

Follow the [prerelease draft procedure](macos-distribution.md#prepare-a-prerelease-draft)
after you verify the APK and its checksum.
