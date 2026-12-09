# Google Drive sync setup and delivery

The desktop/phone Drive probe, cancellation, and revocation checks passed with the previous package ID. Verify sign-in again after registering the new Android package.

## Set up public OAuth branding

The Vault In Time homepage, Privacy Policy, and Terms of Service are built by the GitHub Pages workflow. The current Pages addresses are:

| Google Auth Platform → Branding field | GitHub Pages address or value |
| --- | --- |
| App name | Vault In Time |
| User support email | `vaultintime@gmail.com` |
| Application home page | `https://samsalvatico.github.io/vault-in-time/` |
| Application privacy policy link | `https://samsalvatico.github.io/vault-in-time/docs/privacy/` |
| Application terms of service link | `https://samsalvatico.github.io/vault-in-time/docs/terms/` |

Use the Pages addresses to review the published pages. For production verification, set up an owned custom domain for the GitHub Pages site and verify its DNS domain in Google Search Console with a Cloud project owner account. Use the resulting public HTTPS URLs in **Branding** and register the domain under **Authorized domains**. Use the same privacy policy URL on the homepage and in Branding. Check all three addresses while signed out. [Google branding requirements](https://support.google.com/cloud/answer/15549049) · [Google domain verification](https://support.google.com/cloud/answer/13804266) · [GitHub Pages custom domains](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)

If GitHub Pages serves the showcase at the root of the custom domain, use that domain as the User Guide's `site` and `/docs` as its `base` in `apps/docs/astro.config.mjs`. Rebuild and check the Pages artifact before using the custom URLs in Google Cloud.

Sign in to the Cloud Console as the support account when selecting that address in Branding. The support address must be available in the drop-down. Enter the monitored project contact under **Contact Information**. [Google support email setup](https://support.google.com/cloud/answer/15549049)

Under **Data Access**, declare `https://www.googleapis.com/auth/drive.file` for synchronization. Before publishing, verify that the official Desktop and Android clients belong to this External project and that signed release builds can exchange data with a Google account outside the testing list once production access is available. Register Android against the package name and signing certificate used by the distributed APK. Keep development clients in a separate testing project. [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) · [OAuth production setup](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance)

## Register the financial Android app

Use the same Google Cloud project as the existing desktop and web OAuth clients. The probe registration does not cover the financial app.

1. Open Google Cloud Console. Select that project.
2. Open **Google Auth platform → Clients → Create client**.
3. Select **Android**. Use a name such as `Vault In Time personal Android`.
4. Enter package name `app.vaultintime.companion`.
5. Enter the SHA-1 of the certificate that signs the APK users install. For Google Play, use the app signing certificate shown in Play Console. For a local APK signed with the existing personal key, use:

   `9E:07:9D:B4:D9:4F:2B:BF:C1:DB:58:62:F8:75:61:AC:DA:DA:73:B7`

6. Create the client. Keep the existing desktop, web, and probe clients.
7. If the consent app is in Testing, keep the owner's Google account in its test-user list. The Drive API must remain enabled.

Google documents the [Android package and SHA-1 client fields](https://developers.google.com/workspace/guides/create-credentials). The normal APK build obtains only the public web client ID from `.drive/desktop-client.json`, or from `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`. No connection file, client secret in the APK, Firebase project, or new signing key is needed.

For `pnpm mobile:start` or `pnpm mobile:bundle`, set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` to that public web client ID. Use the existing web client in the same Google Cloud project. An Android client ID cannot replace it. The standalone probe and offline verification builds do not need this production configuration.

The APK public signing certificate SHA-256 is:

`f14e80d43781105891cebe7019c51b57ae3746d31eda334ba270e0ea6fcb40ee`

To verify the public certificate locally:

```sh
"$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --print-certs apps/mobile/artifacts/vault-in-time.apk
```

## Connect when ready

You can set up sync from desktop or Android.

1. On Android, open **Settings** and choose **Google Drive sync**. On desktop, open **Sync**. Choose **Sign in to Google**. The app looks for the synchronized dataset.
2. If the app finds no dataset, choose **Set up sync** to upload this device's records. On a connected device, choose **Show Sync code** and verify your identity to view or copy the code. Save a copy in a password manager in case you lose access to your connected devices.
3. On another device, sign in to the same Google account and submit the Sync code. A previously saved `FL1` recovery secret works as the Sync code. The first device can be offline.
4. An empty device starts syncing immediately. If the new device has local records, review the incoming counts and confirm replacement. The app saves a recovery copy of the previous records before it replaces them.
5. After setup, **Automatic sync** exchanges saved changes while the app is open and unlocked. It checks for changes when you open or return to the app if the last successful sync was more than 30 minutes ago. You can turn it off or on for each device. Choose **Sync now** for an immediate check.

Dated instrument tax settings, the tax residence, and entered disposal proceeds travel with the dataset. Use compatible builds on all synced devices.

If you lose every connected device and every copy of the Sync code, Google sign-in alone cannot recover the encrypted data. Financial JSON exports are unencrypted.

For updates within the same Android package, install the signed financial APK over the existing app. This retains local records and secure storage. When moving from the previous package, follow the [Android backup and restore instructions](https://samsalvatico.github.io/vault-in-time/docs/download-and-install/#android). For the one-time disposal tax upgrade, complete the [disposal tax cutover](disposal-tax-cutover.md) before reconnecting Android.

If the Google account changes, a connected dataset is missing, or several datasets are found, the app stops and preserves local records. Check the original Google account and Drive folder before retrying. It does not silently create a replacement. Cancel an unfinished first setup or sign out to release its provisional account choice.

An interrupted first upload retains the dataset and key locally. Choose **Sync now** to retry. The retry also supports an older desktop setup interrupted before its first generation was uploaded.

## Conflict and recovery controls

During a conflict, financial views and exports remain available. Ordinary edits, imports, and quote saves are disabled. In Sync, review every complete record version, including null deletion versions. Select versions or enter complete record corrections as JSON. Include linked corrections together. Validation covers the complete financial dataset before resolution commits. A failed correction stays in the screen; export the draft before closing or restarting the app. Refresh current conflicts after a stale-frontier error, review them, and submit the retained correction again.

A manual JSON restore is separate. After a restore, Sync requires an explicit choice to publish a replacement generation or join shared data. Replacement previews show incoming counts and require confirmation. Sync recovery copies retain the previous financial dataset and pending replica state locally. Recovery export contains financial records; it does not contain the encryption key or OAuth credentials.

## Owner checks that remain

The normal package's Google registration and physical-device flow require owner participation. Emulator evidence cannot establish native Google authorization for the owner's normal package.

1. After registration, install the delivered APK on the Pixel. Restore a backup if you are moving from the previous package. Confirm that you can read the records offline before connecting to Drive.
2. Use a disposable Google account and fictional records. Start sync on each platform and join from the other platform using the Sync code. Check that you can reveal the code only after local verification. Test joining an empty device, then test replacing local records and exporting the recovery copy.
3. Make independent fictional edits on both devices. Sync each device, then sync the first device again. Confirm convergence.
4. Make conflicting edits to one complete record. Sync both. Confirm read-only financial browsing, blocked saves/imports/quote saves, and persistence after force-stop/reopen.
5. Resolve the record, sync both devices, and confirm ordinary editing returns. Confirm recovery export and a disconnected Sync now preserve records and pending changes.
6. Check Android dark theme, enlarged text, keyboard, system Back, and file sharing on the Pixel.

These checks exercise the financial interface. The completed probe cancellation and revocation checks do not need to be repeated. Do not enroll personal records until the owner chooses to do so.

For development troubleshooting, see the [Drive authorization probe guide](drive-sync-setup.md).
