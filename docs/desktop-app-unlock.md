# Desktop app access

Vault In Time works offline with one owner per financial dataset. One six-digit PIN protects each local installation across browser profiles. Google sign-in is optional for Drive sync. It does not unlock the app or recover the app PIN. Mobile keeps its existing operating-system unlock.

## First setup and upgrades

1. Start the macOS app. The launcher opens an authorized setup page on first use.
2. Enter a new six-digit PIN twice.
3. Select **Create PIN**.

If you close the setup page or the link expires, choose **Set up app PIN…** in the Vault In Time menu to open a fresh link. The menu item disappears after you create a PIN.

Previous browser PIN records cannot authenticate the API. After upgrading from browser-only protection, complete local setup again. Clearing browser storage does not reset the device PIN.

For development without the launcher, start the API and run this command in another terminal. Use the same absolute database path as the running server.

```sh
node apps/api/src/access-cli.ts setup --database /absolute/path/financial-life.sqlite
```

Open the returned URL privately. It contains a single-use capability in its fragment. The page removes that fragment immediately. The capability expires after five minutes and works only for that running installation and purpose. Ordinary browser requests cannot issue setup or recovery capabilities.

For Vite development, start `pnpm dev` and use:

```sh
node apps/api/src/access-cli.ts setup --database /absolute/path/financial-life.sqlite --ui-origin http://127.0.0.1:5173
```

The server permits only its configured UI origins. Never share setup or recovery URLs.

## Sessions and locking

Tabs at the same browser origin share a session. Unlocking one tab allows its visible tabs to resume after API confirmation. Other browser profiles have separate sessions. A valid session survives page reload. Restarting the API invalidates every session. Only one API process can open a dataset, including when started without the launcher. Setup and recovery resolve database symlinks to the same installation. Startup rejects database files with multiple hard links; use a single file.

The browser stores a session proof in local storage for the app's origin. If local storage is unavailable or full, the proof stays in the active tab's memory. Other tabs and a reload then require PIN unlock. An interrupted lock stays pending until the server confirms revocation or expiry, even if a reload loses the proof.

- A hidden tab immediately covers financial data and stops new financial requests.
- All tabs hidden for 30 seconds expires the shared session.
- Missing visibility reports also expire the session within 30 seconds of the last report.
- Five minutes without user activity expires the session. Polling does not count as activity.
- Every session expires after 12 hours, even with activity.

The API enforces these deadlines. The UI measures the remaining server lease with elapsed time, independently of financial calendar dates. A stalled presence request cannot keep records visible after that lease. Unsaved drafts remain covered in memory until the page closes, reloads, or replaces the dataset.

Five incorrect PIN attempts start a 30-second wait. The API shares this limit across profiles, unlock, and sensitive actions. Restarting the API does not remove the wait. Failed attempts never delete records.

## Lock, change, and confirm the PIN

Open **Settings → App unlock**. **Lock now** revokes the shared browser session. If delivery fails, all tabs stay covered. Use **Retry lock**, or reconnect to let the app retry. Pending lock intent survives page reload. A non-secret session cookie keeps the intent when browser storage is blocked or full. This cookie cannot unlock the API. **Change PIN** requires the current PIN and the new PIN twice. A successful change revokes all browser sessions.

Restore requires browser storage for its operation receipt. If that storage is unavailable, the UI shows an error before sending a replacement.

Confirm the PIN for each backup export, backup restore, sync recovery-copy export, sync dataset replacement, and Sync code setup, reveal, or rotation. Moving archived Drive history to Trash also requires the PIN. Ordinary edits and normal sync exchanges use the existing session.

Accepted work can finish after locking. The UI hides late responses and never automatically replays an interrupted write. Unlock, check the operation result, then choose whether to retry.

## Recover a forgotten or corrupt PIN

1. In the local macOS app menu, choose **Reset app PIN…**.
2. Confirm the local recovery action.
3. Enter and confirm a new PIN on the authorized page.

Without the launcher, run:

```sh
node apps/api/src/access-cli.ts recover --database /absolute/path/financial-life.sqlite
```

Add the permitted `--ui-origin` option for Vite. Open the returned link privately. Recovery locks all sessions before further protected work. It preserves financial data and requires a new PIN. Reopening an already configured app does not reset its PIN.

App PIN recovery is separate from the encrypted-sync recovery secret. Google cannot recover either secret for you.

## Storage boundary

The API binds to `127.0.0.1`. The macOS app also binds to `::1` when it uses `vault-in-time.localhost`. Protected requests require the session cookie and a matching proof in `X-App-Proof`. Writes also require CSRF verification. Cookies are host-only, HttpOnly, SameSite=Strict, and restricted to `/api`. The cookie value stays in the cookie. A separate lock reference lets the app confirm revocation or expiry after an interrupted request.

The API stores a salted scrypt PIN verifier and attempt limits in `<database-path>.access/state.json`, outside the financial dataset. The database and its SQLite sidecars use mode `0600`. A new data directory uses `0700`. An existing parent directory keeps its current permissions. Restore and sync preserve the device PIN.

Open `<database-path>.access/events.json` to inspect the latest 100 local security events. These include PIN changes and cooldowns, Sync code reveals and rotations, and device approvals. Each entry contains an event type and a UTC timestamp. The file uses mode `0600`. Backups and sync exclude both access files. If the API cannot record an event, it writes a warning to the terminal or the macOS launcher's `server.log`.

The desktop app encrypts its SQLite database. It stores the key using macOS Keychain, Windows DPAPI, or Linux Secret Service. On Ubuntu, unlock the desktop keyring before you start the app. Keep the OS credential store available when you upgrade. Use backup and restore to move records to another OS account or device, or between a macOS source checkout and the packaged app. Exported JSON backups contain plain text.

## Verification

Node tests cover credentials, persistent limits, races, session deadlines, API enforcement, local capabilities, and sensitive-action admission. Browser tests cover shared tabs, profiles, reload, recovery, storage clearing, draft retention, and explicit PIN confirmation. Native tests exercise the real Swift server owner and relocated package with temporary data.
