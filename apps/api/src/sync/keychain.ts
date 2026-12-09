import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

const namespaceDefault = "app.financiallife.sync";
const maxValueBytes = 16000;
const bridgePrefix = "Vault In Time Keychain: ";
const keyDigest = (id: string) => createHash("sha256").update(id).digest("hex");
const unavailable = () => new Error("Could not access macOS Keychain. Unlock the login keychain and retry.");

export function encodeValue(value: string) {
  if (!value || Buffer.byteLength(value) > maxValueBytes) throw new Error("Invalid secure-storage value");
  return Buffer.from(value, "utf8").toString("base64");
}

export function decodeValue(encoded: string) {
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > maxValueBytes || bytes.toString("base64") !== encoded)
    throw new Error("Stored sync credential is invalid. Reconnect or restore the recovery secret.");
  return bytes.toString("utf8");
}

type Result = { code: number; stdout: string };
type Run = (args: string[], input?: string) => Promise<Result>;
const systemRun: Run = (args, input) =>
  new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/security", args, {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let stdout = "",
      done = false;
    const fail = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      reject(new Error("Could not access macOS Keychain"));
    };
    const timer = setTimeout(fail, 30000);
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      stdout += data;
      if (stdout.length > 65536) fail();
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout });
    });
    child.stdin.end(input);
  });

/** Values pass through a pipe to security's documented interactive mode, never argv or a shell. */
export function createKeychainStore({
  run = systemRun,
  platform = process.platform,
  namespace = namespaceDefault,
}: { run?: Run; platform?: string; namespace?: string } = {}) {
  if (!/^[a-zA-Z0-9.-]{1,100}$/.test(namespace))
    throw new Error("Invalid keychain namespace");
  const legacyService = (id: string) => namespace + "." + keyDigest(id);
  const currentService = (id: string) => legacyService(id) + ".cli";
  function check() {
    if (platform !== "darwin")
      throw new Error("Desktop secure storage requires macOS Keychain");
  }
  async function read(service: string): Promise<string | null> {
    const result = await run([
      "find-generic-password",
      "-a",
      "financial-life",
      "-s",
      service,
      "-w",
    ]);
    if (result.code === 44) return null;
    if (result.code !== 0)
      throw new Error(
        "Could not read macOS Keychain. Unlock the login keychain and retry.",
      );
    return decodeValue(result.stdout.trim());
  }
  async function write(service: string, value: string) {
    const encoded = encodeValue(value);
    const result = await run(
      ["-q", "-i", "-p", ""],
      `add-generic-password -U -a financial-life -s ${service} -w ${encoded} -T ""\n`,
    );
    // Interactive security can exit successfully after a command fails. Verify the exact retained value.
    if (result.code !== 0 || (await read(service)) !== value)
      throw new Error(
        "macOS Keychain did not retain the sync credential. Unlock it and retry.",
      );
  }
  async function remove(service: string) {
    const result = await run([
      "delete-generic-password",
      "-a",
      "financial-life",
      "-s",
      service,
    ]);
    if (result.code !== 0 && result.code !== 44)
      throw new Error("Could not delete the unused macOS Keychain credential");
  }
  return {
    async get(id: string) {
      check();
      const current = await read(currentService(id));
      if (current !== null) {
        await remove(legacyService(id));
        return current;
      }
      const legacy = await read(legacyService(id));
      if (legacy !== null) {
        await write(currentService(id), legacy);
        await remove(legacyService(id));
      }
      return legacy;
    },
    async set(id: string, value: string) {
      check();
      await write(currentService(id), value);
      await remove(legacyService(id));
    },
    async delete(id: string) {
      check();
      await remove(legacyService(id));
      await remove(currentService(id));
    },
  };
}

export function createLauncherKeychainStore({input = process.stdin, output = process.stdout}: {
  input?: Readable; output?: Writable;
} = {}) {
  type Finish = (error: Error | null, value?: string | null) => void;
  const pending = new Map<string, Finish>();
  const lines = createInterface({input, crlfDelay: Infinity});
  let closed = false;
  function closeBridge() {
    closed = true;
    for (const finish of pending.values()) finish(unavailable());
  }
  lines.on("line", line => {
    if (!line.startsWith(bridgePrefix) || line.length > 22000) return;
    try {
      const response = JSON.parse(line.slice(bridgePrefix.length));
      const finish = pending.get(response?.id);
      if (!finish) return;
      if (response.error === true || (response.value !== null && typeof response.value !== "string"))
        finish(unavailable());
      else finish(null, response.value);
    } catch { /* The request times out if the reply is unreadable. */ }
  });
  lines.on("close", closeBridge);
  lines.on("error", closeBridge);
  output.on("error", closeBridge);

  async function request(action: "get" | "set" | "delete", id: string, value?: string) {
    if (closed) throw unavailable();
    return new Promise<string | null>((resolve, reject) => {
      const requestId = randomBytes(16).toString("hex");
      const timeout = setTimeout(() => finish(unavailable()), 30000);
      const finish: Finish = (error, value = null) => {
        clearTimeout(timeout);
        pending.delete(requestId);
        if (error) reject(error);
        else resolve(value);
      };
      pending.set(requestId, finish);
      const message = {id: requestId, action, key: keyDigest(id), value};
      output.write(bridgePrefix + JSON.stringify(message) + "\n", error => {
        if (error) finish(unavailable());
      });
    });
  }

  return {
    async get(id: string) {
      const value = await request("get", id);
      return value === null ? null : decodeValue(value);
    },
    async set(id: string, value: string) { await request("set", id, encodeValue(value)); },
    async delete(id: string) { await request("delete", id); },
  };
}

let sharedStore: ReturnType<typeof createKeychainStore> | undefined;
export function desktopKeychain() {
  return sharedStore ??= process.platform === "darwin" && process.env.FINANCIAL_LIFE_NATIVE_KEYCHAIN === "1"
    ? createLauncherKeychainStore() : createKeychainStore();
}
