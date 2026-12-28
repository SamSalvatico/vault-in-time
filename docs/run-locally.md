# Run Vault In Time locally

Install Git, Node.js 26.15.1 or later, and pnpm 12.29.0. Use a terminal that supports POSIX shell syntax.

## Get the source

```sh
git clone https://github.com/SamSalvatico/vault-in-time.git vault-in-time
cd vault-in-time
```

## Install dependencies

From the repository directory, run this command.

```sh
pnpm install --frozen-lockfile
```

## Start Vault In Time

From the repository directory, run these commands.

```sh
pnpm build
pnpm start
```

Keep this terminal open while you use Vault In Time.

## Set up the app PIN

1. Open a second terminal in the same repository directory.
2. Run this command.

   ```sh
   node apps/api/src/access-cli.ts setup --database "$PWD/data/financial-life.sqlite"
   ```

3. Open the private URL from the terminal.
4. Enter a new six-digit PIN twice.
5. Select **Create PIN**.

If the setup link expires, run the setup command again. After setup, open [Vault In Time on this device](http://127.0.0.1:3000). If you forget the PIN, follow the [PIN recovery procedure](desktop-app-unlock.md#recover-a-forgotten-or-corrupt-pin).

## Stop Vault In Time

Press Ctrl+C in the terminal that runs the server. Vault In Time keeps saved records when the server stops. Closing the browser tab leaves the server running.

## Find your data

Vault In Time uses `data/financial-life.sqlite` in the repository directory. Git ignores this file. Building Vault In Time keeps saved records.

To use a different database, start Vault In Time with this command. Replace the example path with your absolute path.

```sh
FINANCIAL_LIFE_DB=/absolute/path/history.sqlite pnpm start
```

When you set up the PIN, use the same path in the `--database` option. Vault In Time resolves relative database paths from the repository root.

The PIN controls access to the app. Vault In Time encrypts the database with a key protected by your operating system. On Ubuntu, install `libsecret-tools` and unlock your desktop keyring. Exported JSON backups contain plain text. See [Backup and restore](backup-and-restore.md) and [Local storage](desktop-app-unlock.md#storage-boundary).
