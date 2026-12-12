# Build an Android Play release candidate

The **Build Android Play release candidate** workflow builds the ARM64 bundle for
`app.vaultintime.companion`. Google Play signs the APKs that users install.
GitHub Actions uses the dedicated Play upload key to sign the bundle.

The release manifest requires internet access for optional Google Drive sync
and price lookups, biometric and fingerprint access for device verification,
and AndroidX's signature-protected permission for private receivers. The Play
bundle verifier checks these declarations before export.

Financial backup import and export use Android's document picker and share
sheet. App unlock blocks capture with Android's secure window flag. These
features need no photo, storage, or screenshot detection permission. The
release also excludes vibration and developer overlay access.

## Set up the first run

1. Confirm that the Play Console app uses `app.vaultintime.companion`. Set up
   Play App Signing with a Google-generated app signing key. Register the
   dedicated upload certificate for this app. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)
2. Confirm that the Android `versionCode` in [app.json](../apps/mobile/app.json)
   is available in Play Console. Increase it for each new upload.
3. Create the `android-play-release` GitHub Actions environment. Where your
   GitHub plan supports it, limit the environment to reviewed release tags
   and require release approval. [GitHub environments](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments)
4. Set these variables and secrets on that environment.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `ANDROID_PLAY_WEB_CLIENT_ID` | Public Web OAuth client ID from the Production Google Cloud project |
| Variable | `ANDROID_PLAY_UPLOAD_CERT_SHA256` | SHA-256 fingerprint of the Play upload certificate, with or without colons |
| Secret | `ANDROID_PLAY_UPLOAD_KEYSTORE_BASE64` | Base64-encoded keystore for the dedicated Play upload key |
| Secret | `ANDROID_PLAY_UPLOAD_KEYSTORE_PASSWORD` | Password for the upload keystore |
| Secret | `ANDROID_PLAY_UPLOAD_KEY_ALIAS` | Alias for the upload key |
| Secret | `ANDROID_PLAY_UPLOAD_KEY_PASSWORD` | Password for the upload key |

## Build and upload

1. Use a reviewed release tag that includes the workflow. Match the base tag
   version to `expo.version` in [app.json](../apps/mobile/app.json). For example,
   tag `v0.1.0-rc.1` uses Android version name `0.1.0`.
2. After the workflow is available on the default branch, run it on the tag
   and pass the same tag as the input. For example, run
   `gh workflow run android-play-release.yml --ref v0.1.0-rc.1 -f tag=v0.1.0-rc.1`.
3. Download the artifact. It contains the signed
   `vault-in-time-<version>-android.aab`, its `.sha256` file, and
   `release-candidate.json`. Check the recorded tag, commit, version, and
   checksum. Run `shasum -a 256 -c ./*.aab.sha256` in the extracted directory.
4. Upload the signed bundle to **Internal testing** in Play Console. Review
   Play's checks and release it to the internal testers. Use Play Console for
   any later promotion. [Internal testing](https://support.google.com/googleplay/android-developer/answer/9845334)

## Check the Play-installed app

1. Register `app.vaultintime.companion` and the SHA-1 of the **Play app signing
   certificate** in the Production Android OAuth client.
   [Android OAuth certificate setup](https://developers.google.com/android/guides/client-auth)
2. Install from Internal testing. Verify local use and restore a financial
   backup.
3. Sign in to Google Drive, start a fresh Drive dataset, and verify that a
   second device joins and exchanges changes. [Drive sync setup](google-drive-product-setup.md)
4. On a device that reports a 16 KB page size, verify that the Play-installed
   app starts and that local data and Drive sync work.
   [Android 16 KB compatibility](https://developer.android.com/guide/practices/page-sizes)
