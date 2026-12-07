import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { databaseRequiresKey, openEncryptedDatabase } from "@financial-life/data/node/db";
import { writePrivateJson } from "./access-control.ts";
import { desktopKeychain } from "./sync/keychain.ts";

type DatabaseVault = {
  get(id: string): Promise<string | null>;
  set(id: string, key: string): Promise<void>;
};

const validKey = /^[a-f0-9]{64}$/;

function runCredentialCommand(program: string, args: string[], input?: string) {
  const result = spawnSync(program, args, { input, encoding: "utf8", timeout: 20_000, maxBuffer: 8_192, windowsHide: true });
  if (result.error || result.signal) throw new Error("The operating system credential store did not respond.");
  return result;
}

function secretServiceVault(): DatabaseVault {
  return {
    async get(id) {
      const result = runCredentialCommand("/usr/bin/secret-tool", ["lookup", "vault-in-time-database", id]);
      if (result.status === 1 && !result.stdout.trim() && !result.stderr.trim()) return null;
      if (result.status !== 0) throw new Error("Unlock the Linux Secret Service keyring and try again.");
      return result.stdout.trim();
    },
    async set(id, key) {
      const result = runCredentialCommand("/usr/bin/secret-tool", ["store", "--label=Vault In Time database key", "vault-in-time-database", id], key);
      if (result.status !== 0) throw new Error("Unlock the Linux Secret Service keyring and try again.");
    },
  };
}

function dpapiVault(databasePath: string): DatabaseVault {
  const credentialPath = join(databasePath + ".access", "database-key.dpapi.json");
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  function transform(expression: string, input: string) {
    const result = runCredentialCommand(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; " + expression], input);
    if (result.status !== 0 || !result.stdout.trim()) throw new Error("Windows could not access the database key for this account.");
    return result.stdout.trim();
  }
  return {
    async get() {
      let raw: string;
      try { raw = readFileSync(credentialPath, "utf8"); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      const blob: unknown = JSON.parse(raw);
      if (typeof blob !== "string" || !/^[a-f0-9]{1,8192}$/i.test(blob))
        throw new Error("The protected Windows database key is invalid.");
      return transform("$s = ConvertTo-SecureString ([Console]::In.ReadToEnd()); $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }", blob);
    },
    async set(_id, key) {
      const blob = transform("ConvertFrom-SecureString (ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force)", key);
      writePrivateJson(credentialPath, blob);
    },
  };
}

function desktopVault(databasePath: string): DatabaseVault {
  if (process.platform === "darwin") return desktopKeychain();
  if (process.platform === "win32") return dpapiVault(databasePath);
  if (process.platform === "linux") return secretServiceVault();
  throw new Error("Desktop database encryption requires macOS Keychain, Windows DPAPI, or Linux Secret Service.");
}

export async function openDesktopDatabase(databasePath: string, vault = desktopVault(databasePath)) {
  const id = "database:" + createHash("sha256").update(databasePath).digest("hex");
  let key = await vault.get(id);
  if (key === null) {
    if (databaseRequiresKey(databasePath))
      throw new Error("The database key is missing. Use the original OS account or restore a backup.");
    key = randomBytes(32).toString("hex");
    await vault.set(id, key);
    if (await vault.get(id) !== key) throw new Error("The operating system did not retain the database key.");
  }
  if (!validKey.test(key)) throw new Error("The operating system returned an invalid database key.");
  return openEncryptedDatabase(databasePath, key);
}
