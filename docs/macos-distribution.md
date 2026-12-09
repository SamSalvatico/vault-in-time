# macOS pilot distribution

The pilot covers a small group of nontechnical users on Apple Silicon Macs. The app starts the existing Fastify server and opens the default browser. It includes Node and production dependencies. Recipients do not install developer tools.

The current target is macOS 13.5 or later. Validate this minimum on a separate Mac before claiming support for that version. Intel Macs are outside the pilot.

## Build

Use an Apple Silicon Mac with Xcode command line tools, the official Node 26.14.0 arm64 distribution, and pnpm 12.18.0. Install the repository dependencies first.

```sh
pnpm install --frozen-lockfile
pnpm desktop:package
```

The command builds the web interface, compiles the native launcher, stages production resources, and tests native SQLite and Fastify autoload. It creates `dist/macos/vault-in-time-0.1.0-macos-arm64.zip`. The filename uses the root package version.

Use `--node /path/to/node` if the build process runs under another Node installation. Use `--node-license /path/to/LICENSE` when the selected Node license is not beside its distribution. The packager rejects Node versions other than 26.14.0 and binaries that need non-system dynamic libraries.

The ZIP contains `Vault In Time.app` and `Read Me.txt`. When upgrading from `Financial Life.app`, quit it and replace it with `Vault In Time.app`. Both versions use the same local dataset. It has no Developer ID signature or Apple notarization. This is a deliberate pilot limit. Do not remove quarantine attributes or disable Gatekeeper in a delivery script. Give recipients [Apple's first-launch instructions](https://support.apple.com/en-us/102445).

## Optional Google Drive

Configuration is an explicit build input:

```sh
pnpm desktop:package -- --oauth-config /path/to/desktop-client.json
```

The selected JSON must contain a Desktop client ID, its Desktop client secret, and the companion's public Web client ID:

```json
{
  "clientId": "123-desktop.apps.googleusercontent.com",
  "clientSecret": "desktop-application-client-secret",
  "webClientId": "123-web.apps.googleusercontent.com"
}
```

These are application OAuth configuration. Google treats installed desktop apps as public clients; their client secret cannot remain confidential. Never supply a service account credential or Web client secret. See [Google's desktop authorization guide](https://developers.google.com/identity/protocols/oauth2/native-app).

The packager retains only these three fields. It never implicitly copies the local `.drive` directory, OAuth tokens, recovery secrets, financial database, or environment files. A build without configuration remains usable locally and directs sync users to the distributor for an enabled copy.

Before sharing a sync-enabled build:

1. Confirm that the Google project uses External Testing and add the pilot Google accounts as test users. The packager does not change the project.
2. Verify that Desktop and Android client registrations belong to the intended project. Keep the Web client ID consistent with the distributed Android companion.
3. Test sign-in with a recipient account. A project in Personal mode cannot serve the pilot group. See [Google's audience settings](https://support.google.com/cloud/answer/15549945).
4. Explain that Drive access in External Testing requires renewed sign-in after seven days. See [Google's refresh-token rules](https://developers.google.com/identity/protocols/oauth2#expiration).
5. Verify creation and joining of an encrypted synchronized dataset. Recipients save the recovery secret separately and enter it once on another device.

Google project configuration and physical-account consent are owner release checks. Building the app does not prove either one works.

## Local PIN setup and recovery

First launch opens an authorized PIN setup page. The owner enters a six-digit PIN twice. Upgrading from browser-only unlock requires fresh local setup. All browser profiles use the installation PIN; tabs at the same origin share sessions. Valid sessions survive reload, and API restart invalidates them.

Choose **Reset app PIN…** from the app menu for forgotten-PIN recovery. Confirm this local action before setting a new PIN. Recovery revokes every session and preserves financial records. Reopening the app or clearing browser storage cannot reset its PIN.

The API verifies sessions and expires them after all tabs are hidden for 30 seconds, five minutes without activity, or 12 hours total. Sensitive exports and replacements require another PIN. Google sign-in remains optional and separate. See the [app access guide](desktop-app-unlock.md).

The verifier, attempt limits, runtime record, and capability mailbox stay in `financial-life.sqlite.access` beside the database. They are private local files and never enter financial backups or synchronization. The launcher captures capability URLs through a separate pipe and keeps them out of `server.log`.

## Data, shutdown, and updates

The launcher uses `~/Library/Application Support/Financial Life/financial-life.sqlite`. The app bundle is read-only at runtime. Local tracking works offline. Price entry and imports remain available; simplified EODHD key setup is deferred.

Closing a browser tab does not stop the server. Choose **Quit Vault In Time** from the app menu and wait for it to exit. The launcher waits for Fastify and SQLite to close. Active requests, including Google authorization, can delay shutdown. If the launcher crashes, its pipe closes and the child starts the same shutdown. The child retains the data lock until it exits.

The app tries ports `3000` through `3009` in order. If all ten are busy, macOS assigns a free port. The app opens the browser after its own server is ready.

The browser address uses `vault-in-time.localhost` with the selected port when supported. Otherwise, it uses `127.0.0.1` with that port. Reopen the running app from the Dock or its menu to reach the current address. A second launcher cannot start another server for the same data directory.

The data directory and `server.log` have restricted user permissions. The launcher clears inherited development settings before starting the child. Keychain services retain their existing identity across app replacement.

Before updating, export a financial backup, quit the app, and replace the old app. Keep the data directory. Database migrations run at startup. An older app can reject a newer database schema; do not assume replacement with an older app reverses a migration. Keep the previous app and an exported backup for recovery.

New recipients start with empty local records. The package does not import the distributor's dataset. To move records from a development checkout, export a financial backup from the old app and restore it explicitly in the installed app. JSON backups exclude credentials and local sync state. Reconnect Google Drive through the existing recovery and join flow when needed.

## Verification

```sh
pnpm desktop:test
pnpm test
pnpm typecheck
pnpm build
```

The desktop tests compile the real server owner and build an archive. They extract the archive to a separate path and run the bundled server with temporary user data. They check static assets, API writes, restart persistence, relocation, dependency links, inherited environment isolation, duplicate ownership, occupied ports, and graceful shutdown. The crash test checks that a draining child retains the data lock.

These tests do not automate the default browser's launch through Finder or Google consent. Before delivering the pilot, verify the actual downloaded ZIP on a separate Mac without Node or pnpm. Check first-launch approval, Open and Quit, manual replacement, backup export/restore, Keychain retention, and Google synchronization. Test macOS 13.5 separately if that minimum is advertised.

## Earlier distribution verification: 2026-12-02

The implementation passed 383 tests, including all 13 desktop checks. Type checking and the retained ZIP build passed. ZIP integrity checking reported no errors. A fresh code review found no Critical or Important issues.

The retained ZIP is a local-only build without Google application configuration. Build again with `--oauth-config` after checking the pilot project and test users.

One minor recovery issue is deferred. After a launcher crash, its child can retain the data lock while finishing shutdown. An immediate new launch can return silently because the original launcher cannot receive the Open notification. Wait for shutdown to finish and reopen the app. Keep the data lock; do not delete the data directory as a workaround.


## App access verification: 2026-12-02

App access passed the full Node and browser suites, type checking, and the macOS package build. All 15 desktop checks ran on Apple Silicon without platform skips. The relocated package completed trusted setup, session locking, local PIN recovery, backup restore, and financial data retention with temporary records. The real Vite proxy passed cookie, Origin, and CSRF checks. Mobile type checking passed.

Finder's default-browser launch, Google consent, and macOS 13.5 hardware remain manual release checks. The ZIP remains an unsigned, local-only pilot build unless the distributor supplies Google application configuration.

## Sign a public macOS candidate

Run **Build desktop release candidates** on the reviewed release tag.
Select the tag as the workflow ref and enter the same tag in the `tag` field.
Set the repository Actions secret `VAULT_IN_TIME_RELEASE_OAUTH_JSON` to the
desktop OAuth JSON for the External project. For a local release build, use
`pnpm desktop:package -- --public-release --oauth-config /path/to/desktop-client.json`.
Wait for the attestation job. Download the unsigned ZIP and
`release-candidate.json` into the same directory.

Use an Apple Silicon Mac with a Developer ID Application identity, a configured
`notarytool` keychain profile, and an authenticated GitHub CLI.

```sh
export MACOS_SIGN_IDENTITY='Developer ID Application: Name (TEAMID)'
export MACOS_NOTARY_PROFILE='vault-in-time-notary'
node scripts/sign-macos-release.mjs --input /path/to/candidate.zip --tag v0.1.0-rc.1 --output dist/release
```

The signing command checks the unsigned ZIP checksum and verifies GitHub's
attestation for the reviewed tag, source commit, and desktop release workflow.
It signs the app, submits it to Apple, and staples the notarization ticket.
It checks the signature, ticket, and Gatekeeper assessment on the extracted
final app before it writes the ZIP and checksum. See Apple's [notarization guidance](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).

On a clean Apple Silicon Mac, verify first launch, PIN setup, record entry,
restart, backup and restore, and replacement of the earlier app. Confirm that
the dataset stays in place and that the app has no pilot OAuth configuration.
Record the tested macOS version. On a separate extracted copy, change a
bundled file and confirm that `codesign --verify --deep --strict` fails.

## Prepare a prerelease draft

Use the public repository `SamSalvatico/vault-in-time`. For each platform,
record the tested OS and architecture, installation and update results,
asset name, source commit, package version, and SHA-256. Include the
Android app ID, version code, and certificate fingerprint for an APK.
Include signing and notarization verification for a macOS ZIP,
Authenticode verification for a Windows installer, and artifact attestation
verification for an Ubuntu package.

1. Check that the existing remote tag resolves to the exact reviewed
   source commit. For an annotated tag, use the peeled commit from
   `git ls-remote --tags`. A platform can use a separate tag.
2. Check the package and its checksum in a clean directory with
   `shasum -a 256 -c ASSET.sha256`. Add tested requirements, changes,
   known limits, and local data and backup notes to `release-notes.md`.
3. Create a draft once. On retry, inspect the existing release first.
   Continue only if it is still a draft for the expected tag.

   ```sh
   repo=SamSalvatico/vault-in-time
   tag=v0.1.0-rc.1
   gh release create "$tag" --repo "$repo" --verify-tag --draft --prerelease --notes-file release-notes.md
   gh release view "$tag" --repo "$repo" --json isDraft,isPrerelease,tagName,assets
   ```

4. For each existing draft asset, compare the name and byte size with
   the reviewed file. Use `gh release download "$tag" --repo "$repo"
   --pattern 'ASSET' --dir REVIEW_DIRECTORY` and compare the SHA-256
   digests. Check existing checksum files the same way. Stop on a
   mismatch so the maintainer can inspect it.
5. Upload only missing files with `gh release upload "$tag" --repo "$repo"
   ASSET ASSET.sha256`, listing only the missing files. Keep the existing
   assets in place. Download the draft assets to verify their names,
   sizes, digests, and checksums before review.
6. Obtain approval to publish. The maintainer reviews the prerelease
   status, tag, notes, signing evidence, and install and update results
   before publishing the draft.
7. In a signed-out browser, download each asset and checksum from its
   version-specific release link. Recheck the checksum, then add the
   tested requirements and asset link to the User Guide. Run
   `pnpm docs:package` and `node --test tests/pages-artifact.test.mjs`.
   Confirm the live links after an authorized Pages deployment.
