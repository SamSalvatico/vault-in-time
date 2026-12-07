import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { createKeychainStore, createLauncherKeychainStore } from "../apps/api/src/sync/keychain.ts";

test("keychain writes send secrets through stdin, verify retention, and never put values in process arguments", async () => {
  const secret = 'fictional-token-with-quote\" and newline\n',
    calls: { args: string[]; input?: string }[] = [];
  const stored = new Map<string, string>();
  const vault = createKeychainStore({
    platform: "darwin",
    run: async (args, input) => {
      calls.push({ args, input });
      assert.ok(
        !args.some(
          (a) =>
            a.includes(secret) ||
            a.includes(Buffer.from(secret).toString("base64")),
        ),
      );
      if (args.includes("-i")) {
        const parts = input!.trim().split(" ");
        assert.match(input!, / -T ""(?: |\n)/);
        stored.set(parts[parts.indexOf("-s") + 1], parts[parts.indexOf("-w") + 1]);
        return { code: 0, stdout: "" };
      }
      const service = args[args.indexOf("-s") + 1];
      if (args[0] === "delete-generic-password") {
        return { code: stored.delete(service) ? 0 : 44, stdout: "" };
      }
      return !stored.has(service)
        ? { code: 44, stdout: "" }
        : { code: 0, stdout: stored.get(service) + "\n" };
    },
  });
  assert.equal(await vault.get("oauth"), null);
  await vault.set("oauth", secret);
  assert.ok((await vault.get("oauth")) === secret);
  assert.ok(
    calls.some((c) =>
      c.input?.includes(Buffer.from(secret).toString("base64")),
    ),
  );
  await vault.delete("oauth");
  assert.equal(await vault.get("oauth"), null);
});

test("command-line keychain migrates a legacy item only after retaining the replacement", async () => {
  const legacy = `app.financiallife.sync.${createHash("sha256").update("oauth").digest("hex")}`;
  const encoded = Buffer.from("fictional token").toString("base64");
  const stored = new Map([[legacy, encoded]]);
  let canWrite = false;
  const vault = createKeychainStore({ platform: "darwin", run: async (args, input) => {
    if (input) {
      const parts = input.trim().split(" ");
      const service = parts[parts.indexOf("-s") + 1];
      assert.notEqual(service, legacy);
      if (canWrite) stored.set(service, parts[parts.indexOf("-w") + 1]);
      return {code: 0, stdout: ""};
    }
    const service = args[args.indexOf("-s") + 1];
    if (args[0] === "delete-generic-password") return {code: stored.delete(service) ? 0 : 44, stdout: ""};
    return {code: stored.has(service) ? 0 : 44, stdout: stored.get(service) ?? ""};
  } });
  await assert.rejects(() => vault.get("oauth"), /retain/);
  assert.equal(stored.get(legacy), encoded);
  canWrite = true;
  assert.equal(await vault.get("oauth"), "fictional token");
  assert.equal(stored.has(legacy), false);
  assert.equal(await vault.get("oauth"), "fictional token");
});

test("native launcher keychain operations use framed private pipe messages", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const requests = createInterface({ input: output });
  const prefix = "Vault In Time Keychain: ";
  let stored: string | null = null;
  requests.on("line", line => {
    assert.ok(line.startsWith(prefix));
    const request = JSON.parse(line.slice(prefix.length));
    assert.match(request.key, /^[a-f0-9]{64}$/);
    if (request.action === "set") stored = request.value;
    if (request.action === "delete") stored = null;
    const response = prefix + JSON.stringify({id: request.id, value: request.action === "get" ? stored : null}) + "\n";
    input.write(response.slice(0, 15));
    input.write(response.slice(15));
  });
  const vault = createLauncherKeychainStore({input, output});
  try {
    assert.equal(await vault.get("oauth"), null);
    await vault.set("oauth", "fictional token");
    assert.equal(await vault.get("oauth"), "fictional token");
    await vault.delete("oauth");
    assert.equal(await vault.get("oauth"), null);
  } finally {
    requests.close();
    output.end();
    input.end();
  }
});

test("failed or truncated keychain storage never reports success or includes process output", async () => {
  const secret = "fictional secret";
  const vault = createKeychainStore({
    platform: "darwin",
    run: async (args) => ({
      code: 0,
      stdout: args.includes("-i") ? secret : "corrupt",
    }),
  });
  await assert.rejects(
    () => vault.set("key", secret),
    (error) => {
      assert.ok(error instanceof Error && !error.message.includes(secret));
      return true;
    },
  );
  const unsupported = createKeychainStore({ platform: "linux" });
  await assert.rejects(() => unsupported.get("oauth"), /macOS/);
});
