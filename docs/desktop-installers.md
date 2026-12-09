# Windows and Ubuntu installer verification

Use Node 26.14.0 and pnpm 12.18.0 on the target architecture. Check out
the exact reviewed release tag. Keep the installation directory separate
from user data.

Release builds require OAuth configuration from the Vault In Time External
Google Cloud project. Use `--oauth-config FILE` with the reviewed desktop JSON
or set `VAULT_IN_TIME_RELEASE_OAUTH_JSON` to its contents. Set the same value as
a repository Actions secret for the desktop release workflow. The JSON contains
the Desktop client ID, its installed-app client secret, and the public Web
client ID used by Android. See [the configuration format](macos-distribution.md#optional-google-drive).
Keep user tokens and confidential Web client secrets out of the release configuration.

## Windows

Use Windows 11 x64 with Inno Setup 6. Set `INNO_SETUP_COMPILER` to the
path to `ISCC.exe` if it is outside `PATH`.

```powershell
pnpm install --frozen-lockfile
node --test tests/desktop-installer.test.ts tests/desktop-portable-launcher.test.ts
node scripts/package-desktop.mjs --tag v0.1.0-rc.1 --candidate --output dist/windows
```

The candidate has `-unsigned.exe` in its filename. For the public build,
set `WINDOWS_SIGN_CERT_THUMBPRINT` to the publisher's trusted
Authenticode certificate thumbprint in the current user's certificate
store. Set `WINDOWS_SIGNTOOL` if Windows SDK `signtool.exe` is outside
`PATH`. Repeat the command without `--candidate`. The command signs and
verifies the installer before writing its checksum.

Install the signed candidate as a normal user on a Windows 11 x64
machine without developer tools. Open **Vault In Time** from Start.
Press Enter in the app console to stop the server. Use **Recover Vault In
Time PIN** from Start for PIN recovery.

Confirm the dataset and app access files are private in
`%LOCALAPPDATA%\Vault In Time`. Use a separate ordinary Windows user
to check that the user cannot read either file.

## Ubuntu

Build on Ubuntu 24.04 x64 from a clean checkout of the reviewed tag.
Select that tag as the desktop release workflow ref and enter the same `tag`
input. For a prerelease, the Debian version uses a tilde so it sorts before
the stable version.

```sh
pnpm install --frozen-lockfile
node --test tests/desktop-installer.test.ts tests/desktop-portable-launcher.test.ts
node scripts/package-desktop.mjs --tag v0.1.0-rc.1 --output dist/ubuntu
dpkg-deb --contents dist/ubuntu/vault-in-time-0.1.0-rc.1-ubuntu-amd64.deb
dpkg --compare-versions '0.1.0~rc.1' lt '0.1.0'
```

Use the package from the desktop release workflow for distribution. Verify
its attestation against the reviewed tag and its exact commit before installation.

```sh
tag=v0.1.0-rc.1
commit=$(git rev-parse "refs/tags/$tag^{commit}")
repo=SamSalvatico/vault-in-time
gh attestation verify vault-in-time-0.1.0-rc.1-ubuntu-amd64.deb --repo "$repo" \
  --signer-workflow "$repo/.github/workflows/desktop-release.yml" \
  --signer-digest "$commit" --source-digest "$commit" --source-ref "refs/tags/$tag" \
  --deny-self-hosted-runners
```

Install on Ubuntu 24.04 Desktop x64 without a system Node installation.
The package installs `libsecret-tools`. The app uses your desktop session's
Secret Service to store the database key.
Open **Vault In Time** from the app menu. Use its **Recover app PIN**
action for PIN recovery. Press Enter in the app terminal to stop the server.
Check that a second ordinary user cannot read the SQLite database or
app access files under `$XDG_DATA_HOME/vault-in-time`. The default is
`~/.local/share/vault-in-time`.

## Acceptance checks

Check first launch, browser readiness, loopback-only listening, PIN
setup and recovery, a fictional record, restart, backup and restore, and
an update over an earlier candidate. Stop the app before an update or
uninstall. Remove and reinstall the app. Check that the PIN and dataset
remain available. Record the OS build and architecture, asset name,
version, signature verification where applicable, and checksum.

Sign in to Google Drive, set up or join a fictional dataset, and restart the
app. Check that the device can still sync. Verify that sign-out preserves local
records and stops sync. Confirm the same dataset can sync with a second
supported platform.

Follow the [prerelease draft procedure](macos-distribution.md#prepare-a-prerelease-draft)
after the package passes the acceptance checks.
