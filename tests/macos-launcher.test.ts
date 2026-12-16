import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestContext } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const supported = process.platform === "darwin" && process.arch === "arm64";
let temporaryRoot: string, executable: string;

before(() => {
  if (!supported) return;
  temporaryRoot = mkdtempSync(join(tmpdir(), "financial-life-launcher-"));
  executable = join(temporaryRoot, "launcher-tests");
  const compiled = spawnSync("/usr/bin/xcrun", ["swiftc", "-swift-version", "6", "-module-cache-path", join(temporaryRoot, "modules"), "-target", "arm64-apple-macosx13.5", join(root, "apps/desktop/ServerProcess.swift"), join(root, "apps/desktop/BrowserTabs.swift"), join(root, "tests/macos/ServerProcessTests.swift"), "-o", executable], { encoding: "utf8" });
  assert.equal(compiled.status, 0, compiled.stderr);
});
after(() => { if (temporaryRoot) rmSync(temporaryRoot, { recursive: true, force: true }); });

test("tab reuse prefers the selected Vault tab and matches the current server address", { skip: !supported }, () => {
  const match = (origin: string, selected: number, ...tabs: string[]) => {
    const result = spawnSync(executable, ["match-tab", origin, String(selected), ...tabs], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const vault = "http://vault-in-time.localhost:3000";
  assert.equal(match(vault, 3, `${vault}/accounts`, "https://example.com", `${vault}/reports`), "3");
  assert.equal(match(vault, 2, `${vault}/accounts`, "https://example.com", `${vault}/reports`), "1");
  assert.equal(match(vault, 1, "http://vault-in-time.localhost:3001", "https://vault-in-time.localhost:3000", "http://vault-in-time.localhost.example.com:3000"), "none");
  const loopback = "http://127.0.0.1:3000";
  assert.equal(match(loopback, 1, `${loopback}/|Other app`, `${loopback}/reports|Vault In Time`), "2");
  assert.equal(match(loopback, 1, `${loopback}/|Other app`), "none");
});

const fixture = `
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
const directory=dirname(process.env.FINANCIAL_LIFE_DB);
writeFileSync(join(directory,'server-pid'),String(process.pid));
const server=createServer((request,response)=>{
  response.setHeader('content-type','application/json');
  response.end(JSON.stringify({database:process.env.FINANCIAL_LIFE_DB, path:process.env.PATH,
    options:process.env.NODE_OPTIONS, development:process.env.FINANCIAL_LIFE_DEV, pricing:process.env.EODHD_API_KEY}));
});
let stopping=false;
function stop(){if(stopping)return;stopping=true;writeFileSync(join(directory,'stopping'),'yes');
  setTimeout(()=>server.close(()=>process.exit(0)),500);}
process.on('SIGTERM',stop);process.stdin.on('end',stop);process.stdin.resume();
server.listen(process.env.PORT === 'auto' ? 0 : Number(process.env.PORT),'127.0.0.1',()=>{
  const host=process.env.FINANCIAL_LIFE_BRANDED_HOST === '1' ? 'vault-in-time.localhost' : '127.0.0.1';
  console.log('Financial Life: http://'+host+':'+server.address().port);
});
`;

function resources(t: TestContext) {
  const directory = mkdtempSync(join(temporaryRoot, "case-")), resource = join(directory, "Resources");
  mkdirSync(join(resource, "bin"), { recursive: true });
  mkdirSync(join(resource, "app/apps/api/src"), { recursive: true });
  symlinkSync(process.execPath, join(resource, "bin/node"));
  writeFileSync(join(resource, "app/package.json"), '{"type":"module"}');
  writeFileSync(join(resource, "app/apps/api/src/index.ts"), fixture);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { resource, data: join(directory, "Data with spaces") };
}

async function until(predicate: () => boolean | Promise<boolean>, message: string, milliseconds = 5000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail(message);
}

function launch(t: TestContext, resource: string, data: string, port: number | "auto" = 0, environment: NodeJS.ProcessEnv = {}, branded = false) {
  const child = spawn(executable, [resource, data, String(port), String(branded)], {
    env: { ...process.env, ...environment }, stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "", errors = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { errors += chunk; });
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
  });
  async function ready() {
    await until(() => /READY:http/.test(output) || child.exitCode !== null, "The native launcher did not become ready");
    assert.equal(child.exitCode, null, output + errors);
    return output.match(/READY:(http:\/\/(?:127\.0\.0\.1|vault-in-time\.localhost):\d+)/)![1];
  }
  async function quit() {
    child.stdin.end("quit\n");
    await until(() => child.exitCode !== null, "Quit did not wait for and close the child server");
    assert.deepEqual(await exited, [0, null], output + errors);
  }
  return { child, exited, ready, quit, output: () => output, errors: () => errors };
}

test("native startup alerts use the saved language or the first supported macOS language", { skip: !supported }, t => {
  const { data } = resources(t);
  mkdirSync(data);
  const path = join(data, "app-language");
  function resolve(...languages: string[]) {
    const result = spawnSync(executable, [join(root, "apps/desktop/localizations"), path, "language", ...languages], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split("\n");
  }
  assert.deepEqual(resolve("fr-FR", "it-IT"), ["it", "Impossibile avviare Vault In Time"]);
  assert.deepEqual(resolve("de-DE"), ["en", "Vault In Time could not run"]);
  writeFileSync(path, "it\n");
  assert.deepEqual(resolve("en-US"), ["it", "Impossibile avviare Vault In Time"]);
  writeFileSync(path, "corrupt");
  assert.deepEqual(resolve("en-US"), ["en", "Vault In Time could not run"]);
});

test("the native launcher sanitizes inherited configuration and waits for graceful child exit", { skip: !supported }, async t => {
  const { resource, data } = resources(t);
  const launcher = launch(t, resource, data, 0, {
    NODE_OPTIONS: "--no-strip-types", NODE_PATH: "/untrusted", FINANCIAL_LIFE_DEV: "1", FINANCIAL_LIFE_DB: "/untrusted.sqlite", EODHD_API_KEY: "not-for-the-recipient",
  });
  const address = await launcher.ready();
  assert.deepEqual(await (await fetch(address)).json(), { database: join(data, "financial-life.sqlite"), path: "/usr/bin:/bin:/usr/sbin:/sbin" });
  assert.equal(statSync(data).mode & 0o077, 0);
  assert.equal(statSync(join(data, "server.log")).mode & 0o077, 0);
  launcher.child.stdin.write("quit\n");
  await until(() => existsSync(join(data, "stopping")), "The server did not receive shutdown");
  assert.equal(launcher.child.exitCode, null, "Launcher exited before its child finished");
  await launcher.quit();
});

test("the native Keychain bridge accepts requests before readiness and keeps them out of the log", { skip: !supported }, async t => {
  const { resource, data } = resources(t);
  const encoded = Buffer.from("synthetic test credential").toString("base64");
  writeFileSync(join(resource, "app/apps/api/src/index.ts"), String.raw`
    import { once } from "node:events";
    import { createInterface } from "node:readline";
    const lines = createInterface({ input: process.stdin });
    const prefix = "Vault In Time Keychain: ";
    const operation = { id: "1".repeat(32), key: "2".repeat(64), action: "set", value: "${encoded}" };
    const reply = once(lines, "line");
    process.stdout.write(prefix.slice(0, 15));
    process.stdout.write(prefix.slice(15) + JSON.stringify(operation) + "\n");
    const [line] = await reply;
    const response = JSON.parse(line.slice(prefix.length));
    if (response.id !== operation.id || response.error || response.value !== null) throw new Error("Keychain bridge failed");
    process.on("SIGTERM", () => process.exit(0));
    console.log("Financial Life: http://127.0.0.1:3000");
  `);
  const launcher = launch(t, resource, data);
  assert.equal(await launcher.ready(), "http://127.0.0.1:3000");
  const log = readFileSync(join(data, "server.log"), "utf8");
  assert.ok(log.includes("Financial Life:"));
  assert.equal(log.includes("Vault In Time Keychain:"), false);
  assert.equal(log.includes(encoded), false);
  await launcher.quit();
});

test("a second launcher cannot start a second server for the same data directory", { skip: !supported }, async t => {
  const { resource, data } = resources(t);
  const first = launch(t, resource, data), address = await first.ready();
  const second = launch(t, resource, data);
  await second.exited;
  assert.match(second.output(), /ALREADY_RUNNING/);
  assert.doesNotMatch(second.output(), /READY:/);
  assert.equal((await fetch(address)).status, 200);
  await first.quit();
});

test("launcher setup follows PIN state beside a symlinked database", {skip: !supported}, async t => {
  const {resource, data} = resources(t);
  mkdirSync(data);
  const database = join(data, "existing.sqlite");
  writeFileSync(database, "");
  symlinkSync(database, join(data, "financial-life.sqlite"));

  const launcher = launch(t, resource, data);
  await launcher.ready();
  launcher.child.stdin.write("setup-status\n");
  await until(() => launcher.output().includes("NEEDS_SETUP:true"), "An unconfigured database should offer setup");

  mkdirSync(database + ".access");
  writeFileSync(join(database + ".access", "state.json"), "{}");
  launcher.child.stdin.write("setup-status\n");
  await until(() => (launcher.output().match(/NEEDS_SETUP:\w+/g) ?? []).length === 2, "Launcher did not update setup availability");
  assert.match(launcher.output(), /NEEDS_SETUP:false/, "An existing PIN state should hide setup");
  await launcher.quit();
});

test("startup failure leaves an unrelated port listener untouched and never reports readiness", { skip: !supported }, async t => {
  const { resource, data } = resources(t), listener = createServer();
  await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => listener.close(() => resolve())));
  const bound = listener.address();
  assert.ok(bound && typeof bound !== "string");
  const launcher = launch(t, resource, data, bound.port);
  const [code] = await launcher.exited;
  assert.notEqual(code, 0);
  assert.doesNotMatch(launcher.output(), /READY:/);
  assert.equal(listener.listening, true);
  assert.match(readFileSync(join(data, "server.log"), "utf8"), /EADDRINUSE/);
});

test("a crashed launcher leaves the data lock with its child until the child safely stops", { skip: !supported }, async t => {
  const { resource, data } = resources(t);
  const first = launch(t, resource, data), address = await first.ready();
  first.child.kill("SIGKILL");
  await first.exited;
  await until(() => existsSync(join(data, "stopping")), "Launcher death did not close the child lifetime pipe");
  const duplicate = launch(t, resource, data);
  await duplicate.exited;
  assert.match(duplicate.output(), /ALREADY_RUNNING/);
  await until(async () => {
    try { await fetch(address, { signal: AbortSignal.timeout(200) }); return false; }
    catch { return true; }
  }, "The orphaned server did not stop");
  const restarted = launch(t, resource, data);
  await restarted.ready();
  await restarted.quit();
});

test("the delivered ZIP runs after relocation with bundled Node, persistent data, and no developer environment", { skip: !supported, timeout: 120000 }, async t => {
  const directory = mkdtempSync(join(temporaryRoot, "archive-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, "artifacts"), selected = join(directory, "google-client.json");
  writeFileSync(selected, JSON.stringify({clientId:"123-desktop.apps.googleusercontent.com", webClientId:"123-web.apps.googleusercontent.com", clientSecret:"application-secret", refreshToken:"must-not-ship"}));
  const built = spawnSync(process.execPath, [join(root, "scripts/package-macos.mjs"), "--output", output, "--oauth-config", selected], { cwd: root, encoding: "utf8", timeout: 90000 });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const archives = readdirSync(output).filter(name => name.endsWith(".zip"));
  assert.equal(archives.length, 1);
  assert.match(archives[0]!, /^vault-in-time-.*-macos-arm64\.zip$/);
  const extracted = join(directory, "Extracted with spaces");
  const unpacked = spawnSync("/usr/bin/ditto", ["-x", "-k", join(output, archives[0]), extracted], { encoding: "utf8" });
  assert.equal(unpacked.status, 0, unpacked.stderr);
  const app = join(extracted, "Vault In Time.app");
  const signature = spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
  assert.equal(signature.status, 0, signature.stderr);
  assert.ok(existsSync(join(extracted, "Read Me.txt")));
  let resource = join(app, "Contents/Resources");
  assert.ok(existsSync(join(resource, "vault-in-time.icns")));
  assert.ok(existsSync(join(resource, "../MacOS/vault-in-time")));
  assert.ok(existsSync(join(resource, "bin/node")));
  assert.ok(existsSync(join(resource, "Node-LICENSE.txt")));
  const usage = spawnSync("/usr/bin/plutil", ["-extract", "NSAppleEventsUsageDescription", "raw", join(resource, "../Info.plist")], { encoding: "utf8" });
  assert.equal(usage.status, 0, usage.stderr || usage.stdout);
  assert.match(usage.stdout, /existing Vault In Time tab/);
  for (const language of ["en", "it"]) {
    assert.ok(existsSync(join(resource, language + ".lproj", "Localizable.strings")));
  }
  const packaged = JSON.parse(readFileSync(join(resource, "app/.drive/desktop-client.json"), "utf8"));
  assert.equal(packaged.refreshToken, undefined);
  function links(directory: string) {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name), stat = lstatSync(path);
      if (stat.isSymbolicLink()) assert.ok(!relative(realpathSync(resource), realpathSync(path)).startsWith(".."));
      else if (stat.isDirectory()) links(path);
    }
  }
  links(resource);
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const bound = reservation.address();
  assert.ok(bound && typeof bound !== "string");
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const data = join(directory, "User data"), first = launch(t, resource, data, bound.port, { PATH: "/usr/bin:/bin" });
  const address = await first.ready();
  const html = await (await fetch(address)).text();
  assert.match(html, /<html/);
  const script = html.match(/src="([^"]+\.js)"/);
  assert.ok(script, "The packaged page must reference built JavaScript");
  assert.equal((await fetch(new URL(script[1], address))).status, 200);
  assert.equal((await fetch(address+"/api/accounts")).status,401);
  const languagePath = "/api/preferences/app-language";
  assert.equal((await fetch(address + languagePath, {
    method: "PUT", headers: { origin: address, "content-type": "application/json" }, body: JSON.stringify({ language: "it" }),
  })).status, 204);
  assert.equal(readFileSync(join(data, "app-language"), "utf8"), "it\n");
  const setupLinks = () => [...first.output().matchAll(/ACCESS_URL:(\S+)\n/g)];
  async function issueSetup() {
    const previousCount = setupLinks().length;
    first.child.stdin.write("setup\n");
    await until(() => setupLinks().length > previousCount, "Launcher did not issue a private setup link");
    const url = new URL(setupLinks()[previousCount]![1]!);
    return new URLSearchParams(url.hash.slice(1)).get("capability")!;
  }
  function submitSetup(capability: string) {
    return fetch(address + "/api/access/setup", {
      method: "POST",
      headers: {origin: address, "content-type": "application/json"},
      body: JSON.stringify({capability, purpose: "setup", pin: "123456", confirmation: "123456"}),
    });
  }
  const abandonedCapability = await issueSetup();
  const freshCapability = await issueSetup();
  assert.equal((await submitSetup(abandonedCapability)).status, 403);
  const setup = await submitSetup(freshCapability);
  assert.equal(setup.status,200,await setup.clone().text());
  const cookie=setup.headers.get('set-cookie')!.split(';')[0],{csrf,proof}=await setup.json();
  first.child.stdin.write("setup\n");
  await until(() => first.output().includes("ACCESS_ERROR") || setupLinks().length > 2, "Launcher did not respond after setup");
  assert.equal(setupLinks().length, 2, "Launcher issued setup after a PIN was already set");
  const log = readFileSync(join(data, "server.log"), "utf8");
  assert.equal(log.includes(abandonedCapability) || log.includes(freshCapability), false, "launcher never logs capability URLs");
  assert.equal(log.includes("Vault In Time Keychain:"), false, "launcher never logs Keychain messages");
  const auth={cookie,'x-app-proof':proof,'x-app-csrf':csrf,'x-app-pin':'123456',"content-type":"application/json"};
  const saved = await fetch(address + "/api/accounts", {method:"POST", headers:auth, body:JSON.stringify({name:"Pilot account", institution:"Test bank", kind:"bank"})});
  assert.equal(saved.status, 201, await saved.text());
  const storedDatabase = readFileSync(join(data, "financial-life.sqlite"));
  assert.ok(storedDatabase.length >= 16);
  assert.notDeepEqual(storedDatabase.subarray(0, 16), Buffer.from("SQLite format 3\0"));
  const post = (path: string, value: unknown) => fetch(address + path, { method: "POST", headers: auth, body: JSON.stringify(value) });
  const configuration = { staleDays: 7, priceDateGapDays: 7 };
  const downloaded = await post("/api/backups/download", { configuration });
  assert.equal(downloaded.status, 200);
  const backup = await downloaded.json();
  assert.equal(backup.data.accounts[0].name, "Pilot account");
  assert.equal((await post("/api/accounts", { name: "Replace this record", institution: "Test bank", kind: "bank" })).status, 201);
  const previewed = await post("/api/backups/preview", { backup, configuration });
  assert.equal(previewed.status, 200);
  const preview = await previewed.json();
  const restored = await post("/api/backups/restore", { backup, configuration, token: preview.token, operationId: "packaged-restore", confirm: true });
  assert.equal(restored.status, 200, await restored.text());
  await first.quit();
  const relocated = join(directory, "Updated application.app");
  renameSync(join(extracted, "Vault In Time.app"), relocated);
  resource = join(relocated, "Contents/Resources");
  const second = launch(t, resource, data, bound.port, { PATH: "/usr/bin:/bin" });
  const secondAddress = await second.ready();
  const alternateHost = new URL(secondAddress);
  alternateHost.hostname = "localhost";
  assert.deepEqual(await (await fetch(alternateHost.href + "api/preferences/app-language")).json(), {
    mode: "installation", language: "it",
  });
  assert.equal((await fetch(secondAddress+"/api/accounts",{headers:{cookie,'x-app-proof':proof}})).status,401);
  async function unlock(origin:string) {
    const response=await fetch(origin+'/api/access/unlock',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({pin:'123456'})});
    assert.equal(response.status,200);return {cookie:response.headers.get('set-cookie')!.split(';')[0],'x-app-proof':(await response.json()).proof};
  }
  const secondAuth=await unlock(secondAddress);
  const accounts = await (await fetch(secondAddress + "/api/accounts",{headers:secondAuth})).json();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].name, "Pilot account");
  assert.equal(existsSync(join(resource, "app/data")), false);
  await second.quit();
  const replacement = join(directory, "Replacement");
  assert.equal(spawnSync("/usr/bin/ditto", ["-x", "-k", join(output, archives[0]), replacement]).status, 0);
  const third = launch(t, join(replacement, "Vault In Time.app/Contents/Resources"), data, bound.port, { PATH: "/usr/bin:/bin" });
  const thirdAddress = await third.ready();
  assert.equal((await (await fetch(thirdAddress + "/api/accounts",{headers:await unlock(thirdAddress)})).json())[0].name, "Pilot account");
  const thirdAuth=await unlock(thirdAddress);
  const thirdStatus=await (await fetch(thirdAddress+'/api/access/status',{headers:thirdAuth})).json();
  const locked=await fetch(thirdAddress+'/api/access/lock',{method:'POST',headers:{origin:thirdAddress,...thirdAuth,'x-app-csrf':thirdStatus.csrf,'content-type':'application/json'},body:JSON.stringify({lockRef:thirdStatus.lockRef})});
  assert.equal(locked.status,200);assert.equal((await fetch(thirdAddress+'/api/accounts',{headers:thirdAuth})).status,401);
  const beforeRecovery=await unlock(thirdAddress);third.child.stdin.write('recover\n');
  await until(()=>third.output().includes('ACCESS_URL:'),'The packaged launcher did not authorize recovery');
  const recoveryURL=new URL(third.output().match(/ACCESS_URL:(\S+)/)![1]);
  const recoveryCapability=new URLSearchParams(recoveryURL.hash.slice(1)).get('capability');
  assert.equal((await fetch(thirdAddress+'/api/accounts',{headers:beforeRecovery})).status,401);
  const recovered=await fetch(thirdAddress+'/api/access/setup',{method:'POST',headers:{origin:thirdAddress,'content-type':'application/json'},body:JSON.stringify({capability:recoveryCapability,purpose:'recover',pin:'654321',confirmation:'654321'})});
  assert.equal(recovered.status,200,await recovered.clone().text());
  const recoveredCookie=recovered.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await (await fetch(thirdAddress+'/api/accounts',{headers:{cookie:recoveredCookie,'x-app-proof':(await recovered.json()).proof}})).json())[0].name,'Pilot account');
  assert.equal(readFileSync(join(data,'server.log'),'utf8').includes(recoveryCapability!),false);
  await third.quit();
});

test('launcher never logs capability URLs',{skip:!supported},async t=>{
 const {resource,data}=resources(t);
 const capability='f'.repeat(64);
 writeFileSync(join(resource,'app/apps/api/src/access-cli.ts'),`
   const origin=process.argv[process.argv.indexOf('--ui-origin')+1];
   process.stdout.write(origin+'/#capability=${capability}&purpose='+process.argv[2]+'\\n');
 `);
 const server=launch(t,resource,data,"auto",{},true);
 const origin=await server.ready();
 assert.equal(new URL(origin).hostname,'vault-in-time.localhost');
 for(const purpose of ['setup','recover']) {
   server.child.stdin.write(purpose+'\n');
   await until(()=>server.output().includes('ACCESS_URL:'+origin+'/#capability='+capability+'&purpose='+purpose),'The private command pipe did not return the selected origin');
 }
 assert.equal(readFileSync(join(data,'server.log'),'utf8').includes(capability),false);
 await server.quit();
});
