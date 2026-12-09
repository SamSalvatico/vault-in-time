# Google Drive setup and verification

Drive work takes priority over further EODHD work. The offline app remains usable. Financial synchronization is not connected yet: the agreed design requires a live desktop/Android authorization check first.

## What is ready

The foundation contains encrypted batch formats, ancestry-based merge staging, financial validation, immutable Drive uploads, a desktop OAuth probe, and a separate Android authorization probe. The probes use fictional data. They never open the personal financial database.

Google Cloud setup and Google account consent require the owner. No project, credentials or consent were created automatically.

## Verification checkpoint

The owner confirmed the successful phone/desktop exchange. Local `.drive/verification.json`, dated `2026-11-30T13:22:43.264Z`, matches the current probe descriptor. It records `drive.file`, cross-client access, native/Node encryption interoperability and desktop token refresh.

Android SecureStore and encrypted reply persistence passed on the Pixel. A disposable macOS Keychain write/read/delete check also passed. Production key-storage adapters still need implementation and verification.

The owner subsequently confirmed that cancellation and revocation/reconnection worked. The live authorization checks are complete. To repeat those checks with the existing probe:

1. Sign out through the probe. Choose the existing `probe.json`, start explicit sign-in, then cancel the account chooser. Confirm that the probe reports cancellation and does not report success.
2. Open [Google Account connections](https://myaccount.google.com/connections). Remove the connection for Vault In Time. Google can still show the previous name, Financial Life. This revokes its Google grant; it does not delete the fictional test folder or local financial records.
3. Retry the phone probe. Confirm that authorization is required again. Cancel the Drive permission request, then retry and grant it. Use the same Google account and existing descriptor.
4. Run `pnpm drive:probe verify` again on desktop. Complete renewed consent and confirm success.

These checks concern the disposable probe. Financial onboarding remains inactive. Do not clear application storage or generate a new descriptor for these checks.

## Configure your Google project

Run from the repository root:

```sh
bash scripts/setup-google-drive.sh
```

The wizard opens the relevant Cloud Console pages and guides six stages:

1. Create or select one Google Cloud project.
2. Enable Google Drive API.
3. Configure Google Auth Platform branding, audience and `drive.file` access. Use Personal mode if offered. Otherwise use External/Testing and add your own account as a test user.
4. Create a **Desktop app** OAuth client. Save its ID and client secret locally.
5. Create a **Web application** OAuth client for native identity. The phone needs its client ID only. Do not put a Web client secret in the APK. No web callback URL is needed for this native identity client.
6. Create an **Android** OAuth client for the signed probe. Use package `app.vaultintime.companion.driveprobe` and the SHA-1 below.

All clients must belong to the same project and consent application. Both devices must use the same Google account during the probe. The Android client ID is registered with Google; the native library selects it through package/signature identity. The explicit Web client ID goes into the probe descriptor.

The wizard writes private `.drive/setup.env` and `.drive/desktop-client.json`. The directory is ignored by git. Secret input is hidden. Do not paste client secrets or access tokens in chat.

This checkout's signing certificate:

- SHA-1: `9E:07:9D:B4:D9:4F:2B:BF:C1:DB:58:62:F8:75:61:AC:DA:DA:73:B7`.
- SHA-256: `f14e80d43781105891cebe7019c51b57ae3746d31eda334ba270e0ea6fcb40ee`.

To confirm the built probe's certificate:

```sh
"$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --print-certs \
  apps/mobile/artifacts/vault-in-time-drive-probe.apk
```

Use the actual SHA-1 if you use a different signing key. A future financial sync APK will need another Android OAuth client for `app.vaultintime.companion` with the same certificate. Do not replace the existing personal signing key.

## Run the live gate

1. Run `pnpm drive:probe init` on desktop. The system browser opens Google consent. The command uses loopback OAuth and PKCE, checks a refreshed access token, and creates a separate **Financial Life authorization check** folder. Only an encrypted fictional challenge enters Drive.
2. Copy `.drive/probe.json` to the phone. This file contains a disposable test secret and remote file IDs. It contains no financial data or Google access/refresh tokens. Keep it private and delete the phone copy when verification is complete.
3. Install `apps/mobile/artifacts/vault-in-time-drive-probe.apk`. It is a separate application and cannot replace the offline Vault In Time app.
4. Open Drive verification. Its local check first decrypts the Node fixture using Android AES-GCM. Restart the probe to verify SecureStore persistence.
5. Before the first successful authorization, choose the copied `probe.json`, start sign-in and cancel it. Confirm no reply was created. Then tap **Sign in and verify Drive access**, choose the same Google account, and grant the limited Drive permission.
6. Android lists the desktop-created folder, decrypts the challenge, and uploads an encrypted reply. Its pending encrypted bytes survive retry. Each logical reply has a separate file, committed by same-directory rename before upload.
7. Run `pnpm drive:probe verify` on desktop. It signs in again, checks token refresh, lists the same folder, and decrypts the Android reply. Success writes `.drive/verification.json` with non-secret evidence. Tokens stay in process memory.
8. Check revocation separately. Revoke the grant in your Google account's connected-app settings, then confirm the next probe asks for authorization or reports its absence. Reconnect before continuing.

A successful sign-in alone does not pass the gate. The final desktop command must observe and decrypt the phone reply through `drive.file`. The probe never broadens to full Drive access when a file is missing.

Rerunning desktop init reuses the same local descriptor and remote IDs. Retrying Android reuses the pending reply bytes. Do not edit the descriptor manually. To start a fresh probe, retain or remove its disposable Drive folder yourself and move `.drive/probe.json` aside before init.

## Token exchange errors

The browser callback confirms receipt of the authorization code. The terminal must still exchange that code and verify token refresh. A callback message alone does not confirm success.

If the terminal reports `HTTP 401; invalid_client`, Google rejected the saved OAuth client credentials. Check the **Desktop app** client ID and its matching client secret. Do not use the Web client secret or a masked secret shown in the console. See [Google's OAuth error reference](https://developers.google.com/identity/openid-connect/reference).

1. Open Google Auth Platform → Clients in the same Cloud project.
2. Select the **Desktop app** client. Obtain the full client secret from its downloaded JSON. If it is unavailable or disabled, reset it or create a replacement Desktop client and download its JSON.
3. Run `bash scripts/setup-google-drive.sh` again. Keep unchanged values with Enter. At the Desktop client stage, enter the ID and secret from that same client.
4. Run `pnpm drive:probe init` again. Use the new browser flow; do not reload an old callback URL.

The CLI distinguishes authorization-code failures from refresh-token failures. It shows the HTTP status and a known OAuth error code. It does not print provider descriptions, response bodies, credentials, or tokens.

## Upgrade after a pending-reply error

The first probe APK did not await Expo 58's asynchronous file write and rename. That could report `Pending encrypted reply was not retained` before the file reached its final path.

For builds with the same package and signing certificate, install the updated probe as an upgrade. Keep the existing `probe.json`, select it again, and retry **Sign in and verify Drive access**. Then run `pnpm drive:probe verify` on desktop.

If the older probe uses the previous package, finish its pending verification there first. The new probe installs separately. Register its package and signing SHA-1 in the project used for the next test.

The updated probe waits for the complete file write and rename before upload. Its local check exercises encrypted reply persistence and an empty legacy file. Restart verifies retained encrypted bytes.

If the old probe left malformed JSON, recovery first checks the known Drive reply ID. A validated remote reply supplies its exact existing encrypted bytes. HTTP 404 permits a fresh reply. Network, authorization or validation failures preserve the local file. An unreadable copy remains in probe storage, and an interrupted repair resumes from that copy. This recovery applies only to the disposable probe, not financial sync data.

## Build and development

```sh
pnpm install --frozen-lockfile
pnpm drive:probe:apk
```

This builds a signed ARM64 standalone probe with its JavaScript embedded. It does not need Metro for owner testing. Expo development-client support is installed for native integration debugging; Expo Go cannot load the native Google module. For a development session, set `EXPO_PUBLIC_DRIVE_PROBE=1` when running the Expo development client and use the signed probe package identity configured for that build.

The Android-only probe supplies an explicit Web client ID. It does not use Firebase or fabricated iOS OAuth values. The library's non-Firebase config plugin changes only iOS settings but requires an iOS scheme, so Android relies on native autolinking. Native compilation and the local crypto check must pass before claiming this configuration works.

## Remaining financial synchronization work

After live authorization and platform key-storage checks pass, connect transactional change capture and a persistent outbox/inbox to the financial database. Then add enrollment/recovery-secret confirmation, atomic validated remote apply, persistent read-only conflicts, complete-record resolution and explicit restore-generation changes to both apps.

Conflict behavior remains unchanged: financial views stay readable; ordinary financial writes, imports and quote saves are blocked until validated conflict resolution. The probe does not activate or simulate that product mode.

Foundation limits: 2 MiB plaintext per batch, 10,000 changed logical records and 2,048 batches per reconciliation. Product integration must segment initial data and journal output before reaching those bounds. The implementation rejects excessive input rather than truncating records or history.

## Local verification results — 2026-11-30

- Signed ARM64 probe APK built successfully with the previous Android package ID.
- APK SHA-256: `bf253a51ccce84b94500f728605897d67c741b17f32449173a648b5b87d78911`.
- Node/Android AES-256-GCM interoperability passed in both directions on an Android 16 / API 36 emulator. SecureStore retained the disposable test key after restart.
- Probe and normal app source maps select separate entries. The probe excludes the financial app and SQLite adapter; the normal bundle excludes both verification entries. The normal native build also passed and opened its financial Overview on the emulator.
- 277 Node/API tests and both type checks passed after reply-persistence fixes. The earlier foundation verification also passed 98 browser workflows, frozen installation, Expo version checks and production web build.
- Impeccable verdict: **Ship the verification probe**, for its reviewed code and pre-authorization screen. Light and dark themes passed, including 1.5× text.
- The updated probe was installed as an upgrade on the Pixel 8 Pro, Android 17 / API 37. Native reply write/read, empty legacy-file recovery, AES-GCM and SecureStore checks passed. Exact encrypted bytes survived force-stop and restart on Android 17. The complete Google round trip still requires the owner to retry the phone exchange and run desktop verification. Cancellation/revocation, desktop OS keychain verification and financial integration remain pending.

## Sources

Configuration follows [Google's current client setup](https://developers.google.com/workspace/guides/create-credentials) and [Google Auth Platform](https://support.google.com/cloud/answer/15544987). Native scope/refresh behavior follows the [sign-in library API](https://react-native-nitro-google-sign-in.github.io/docs/guide/usage/). Encryption uses [Expo's native AES-GCM API](https://docs.expo.dev/versions/latest/sdk/crypto/). Drive behavior follows the [generated-ID](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/generateIds) and [list pagination](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list) contracts.

Token scope evidence is checked against Google tokeninfo on both clients. A token with broader Drive grants cannot pass this limited-scope gate. Basic identity scopes are allowed. The introspection request follows Google's own library: HTTPS POST with the access token in the Authorization header, not the URL.
