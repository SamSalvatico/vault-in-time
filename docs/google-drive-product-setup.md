# Google Drive sync setup and delivery

The desktop/phone Drive probe, cancellation, and revocation checks are complete. Do not repeat those checks.

## Register the financial Android app

Use the same Google Cloud project as the existing desktop and web OAuth clients. The probe registration does not cover the financial app.

1. Open Google Cloud Console. Select that project.
2. Open **Google Auth platform → Clients → Create client**.
3. Select **Android**. Use a name such as `Vault In Time personal Android`.
4. Enter package name `app.financiallife.companion`.
5. Enter this SHA-1 fingerprint from the existing personal signing certificate:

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

No personal financial dataset has been enrolled by development or tests. Either desktop or Android can create a dataset. Google sign-in does not start synchronization.

1. On Android, open **Settings** and choose **Google Drive sync**. On desktop, open **Sync**. Choose **Sign in to Google**.
2. Choose **Sync now**. The app finds the existing synchronized dataset automatically.
3. If no dataset exists, choose **Copy recovery secret** and save the complete secret in a password manager. Choose **I saved my recovery secret** to start the first upload.
4. On another device, sign in to the same Google account and choose **Sync now**. Open **Sync** on a connected device and choose **Review request**.
5. Compare the code on both devices. Choose **Approve** on the connected device and **Codes match** on the new device. If the codes differ, choose **Codes do not match**. An approval request expires after five minutes. Choose **Use recovery secret** if you cannot use a connected device.
6. An empty device connects automatically after both confirmations and key validation. If the new device has local records, review the incoming counts. Confirm to retain a recovery copy and replace the local dataset. The recovery copy includes local edits made before replacement.
7. After setup, **Automatic sync** exchanges saved changes while the app is open and unlocked. It also checks for changes when you open or return to the app if the last successful sync was more than 30 minutes ago. Turn it off or back on from the Sync page on each device. If a connection fails temporarily, the app retries when it can. Choose **Sync now** for an immediate check.

Dated instrument tax settings, the tax residence, and entered disposal proceeds travel with the dataset. Use compatible builds on all synced devices.

Google sign-in cannot recover a lost encryption secret. Financial JSON exports are unencrypted. Connection-file transfer is no longer part of setup.

For routine updates, install the signed financial APK over the existing app. This retains local records and secure storage. For the one-time disposal tax upgrade, complete the [disposal tax cutover](disposal-tax-cutover.md) before reconnecting Android.

If the Google account changes, a connected dataset is missing, or several datasets are found, the app stops and preserves local records. Check the original Google account and Drive folder before retrying. It does not silently create a replacement. Cancel an unfinished first setup or sign out to release its provisional account choice.

An interrupted first upload retains the dataset and key locally. Choose **Sync now** to retry. The retry also supports an older desktop setup interrupted before its first generation was uploaded.

## Conflict and recovery controls

During a conflict, financial views and exports remain available. Ordinary edits, imports, and quote saves are disabled. In Sync, review every complete record version, including null deletion versions. Select versions or enter complete record corrections as JSON. Include linked corrections together. Validation covers the complete financial dataset before resolution commits. A failed correction stays in the screen; export the draft before closing or restarting the app. Refresh current conflicts after a stale-frontier error, review them, and submit the retained correction again.

A manual JSON restore is separate. After a restore, Sync requires an explicit choice to publish a replacement generation or join shared data. Replacement previews show incoming counts and require confirmation. Sync recovery copies retain the previous financial dataset and pending replica state locally. Recovery export contains financial records; it does not contain the encryption key or OAuth credentials.

## Owner checks that remain

The normal package's Google registration and physical-device flow require owner participation. Emulator evidence cannot establish native Google authorization for the owner's normal package.

1. After registration, install the delivered APK on the Pixel. Confirm the offline records remain readable before connection.
2. Use a disposable Google account and isolated fictional records. Verify creation from each platform, approval in both directions, and recovery-secret entry. Confirm that an empty device connects automatically. With local records, review the incoming counts, confirm replacement, and export the recovery copy.
3. Make independent fictional edits on both devices. Sync each device, then sync the first device again. Confirm convergence.
4. Make conflicting edits to one complete record. Sync both. Confirm read-only financial browsing, blocked saves/imports/quote saves, and persistence after force-stop/reopen.
5. Resolve the record, sync both devices, and confirm ordinary editing returns. Confirm recovery export and a disconnected Sync now preserve records and pending changes.
6. Check Android dark theme, enlarged text, keyboard, system Back, and file sharing on the Pixel.

These checks exercise the financial interface. The completed probe cancellation and revocation checks do not need to be repeated. Do not enroll personal records until the owner chooses to do so.

For development troubleshooting, see the [Drive authorization probe guide](drive-sync-setup.md).
