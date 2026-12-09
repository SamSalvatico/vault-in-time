import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { databaseRequiresKey, openEncryptedDatabase } from "@financial-life/data/node/db";
import { writePrivateJson } from "./access-control.ts";
import { desktopKeychain } from "./sync/keychain.ts";

type DatabaseVault = {
  get(id: string): Promise<string | null>;
  set(id: string, key: string): Promise<void>;
};

const validKey = /^[a-f0-9]{64}$/;

type CredentialResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};
export type RunCredentialCommand = (
  program: string, args: string[], input?: string,
) => CredentialResult | Promise<CredentialResult>;

const runCredentialCommand: RunCredentialCommand = (program, args, input) =>
  new Promise<CredentialResult>((resolve, reject) => {
    const unavailable = () => reject(new Error("The operating system credential store did not respond."));
    const child = execFile(program, args, {
      encoding: "utf8", timeout: 20_000, maxBuffer: 131_072, windowsHide: true,
    }, (error, stdout, stderr) => {
      if (typeof error?.code === "number") resolve({ status: error.code, stdout, stderr });
      else if (error) unavailable();
      else resolve({ status: 0, stdout, stderr });
    });
    child.stdin?.on("error", unavailable);
    child.stdin?.end(input);
  });

export function secretServiceVault(
  attribute = "vault-in-time-database",
  label = "Vault In Time database key",
  run = runCredentialCommand,
) {
  const unavailable = () => new Error("Unlock the Linux Secret Service keyring and try again.");
  const missing = (result: CredentialResult) =>
    result.status === 1 && !result.stdout.trim() && !result.stderr.trim();
  async function get(id: string) {
    const result = await run("/usr/bin/secret-tool", ["lookup", attribute, id]);
    if (missing(result)) return null;
    if (result.status !== 0) throw unavailable();
    return result.stdout.trim();
  }
  return {
    get,
    async set(id: string, value: string) {
      const result = await run("/usr/bin/secret-tool", ["store", "--label=" + label, attribute, id], value);
      if (result.status !== 0) throw unavailable();
    },
    async delete(id: string) {
      if (await get(id) === null) return;
      const result = await run("/usr/bin/secret-tool", ["clear", attribute, id]);
      if (result.status !== 0 || await get(id) !== null) throw unavailable();
    },
  };
}

export function dpapiVault(credentialPath: (id: string) => string, run = runCredentialCommand) {
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const validBlob = /^[a-f0-9]{1,131072}$/i;
  async function transform(expression: string, input: string) {
    const result = await run(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; " + expression], input);
    if (result.status !== 0 || !result.stdout.trim()) throw new Error("Windows could not access the protected credential for this account.");
    return result.stdout.trim();
  }
  return {
    async get(id: string) {
      let raw: string;
      try { raw = readFileSync(credentialPath(id), "utf8"); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      const blob: unknown = JSON.parse(raw);
      if (typeof blob !== "string" || !validBlob.test(blob))
        throw new Error("The protected Windows credential is invalid.");
      return transform("$s = ConvertTo-SecureString ([Console]::In.ReadToEnd()); $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }", blob);
    },
    async set(id: string, value: string) {
      const path = credentialPath(id);
      const blob = await transform("ConvertFrom-SecureString (ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force)", value);
      if (!validBlob.test(blob)) throw new Error("Windows could not protect the credential.");
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writePrivateJson(path, blob);
    },
    async delete(id: string) { rmSync(credentialPath(id), { force: true }); },
  };
}

function desktopVault(databasePath: string): DatabaseVault {
  if (process.platform === "darwin") return desktopKeychain();
  if (process.platform === "win32") return dpapiVault(() => join(databasePath + ".access", "database-key.dpapi.json"));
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
