import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs, promisify } from "node:util";

const windows = process.platform === "win32";
const execute = promisify(execFile);

function userDataDirectory() {
  if (windows) {
    if (!isAbsolute(process.env.LOCALAPPDATA ?? "")) throw new Error("Windows Local AppData is unavailable.");
    return join(process.env.LOCALAPPDATA, "Vault In Time");
  }
  const xdg = process.env.XDG_DATA_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local/share"), "vault-in-time");
}

function secureDirectory(directory) {
  if (!isAbsolute(directory)) throw new Error("Use an absolute user data directory.");
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const stat = lstatSync(directory);
  if (!stat.isDirectory()) throw new Error("The Vault In Time data directory must be a regular directory.");
  if (!windows) {
    if (stat.uid !== process.getuid()) throw new Error("The current user must own the Vault In Time data directory.");
    chmodSync(directory, 0o700);
    return;
  }
  execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `
    $ErrorActionPreference = 'Stop'
    $owner = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $acl = [System.Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($owner)
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @($owner, $system)) {
      $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')
      $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $env:VAULT_IN_TIME_DATA -AclObject $acl
  `], { env: { ...process.env, VAULT_IN_TIME_DATA: directory }, windowsHide: true });
}

function loopbackOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.origin !== value) {
    throw new Error("The server did not report a valid loopback address.");
  }
  return url.origin;
}

async function launchBrowser(target) {
  const browser = windows
    ? spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "Start-Process -FilePath $env:VAULT_IN_TIME_BROWSER"], {
      env: { ...process.env, VAULT_IN_TIME_BROWSER: target }, stdio: "ignore", windowsHide: true,
    })
    : spawn("xdg-open", [target], { stdio: "ignore" });
  await once(browser, "spawn");
  browser.unref();
}

export async function openPrivateBrowserPage(url, access, launch, home = homedir()) {
  const mailbox = join(access, "capability.json");
  const issued = readFileSync(mailbox, "utf8");
  // A non-hidden home path lets sandboxed browsers open the file. Other users
  // can see the path in process arguments, but cannot read its directory or file.
  const directory = mkdtempSync(join(home, "Vault In Time access "));
  const page = join(directory, "Open Vault In Time.html");
  const target = url.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const remove = () => {
    clearTimeout(expires);
    unwatchFile(mailbox, changed);
    process.off("exit", remove);
    rmSync(directory, { recursive: true, force: true });
  };
  function changed() {
    try { if (readFileSync(mailbox, "utf8") === issued) return; }
    catch (error) { if (error.code !== "ENOENT") return; }
    remove();
  }
  const expires = setTimeout(remove, 5 * 60_000);
  process.on("exit", remove);
  try {
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url=${target}"><title>Vault In Time</title>
<a href="${target}">Open Vault In Time</a>
`, { mode: 0o600, flag: "wx" });
    watchFile(mailbox, { persistent: false, interval: 200 }, changed);
    await launch(page);
    changed();
    return remove;
  } catch (error) {
    remove();
    throw error;
  }
}

function openBrowser(url, access) {
  return !windows && new URL(url).hash ? openPrivateBrowserPage(url, access, launchBrowser) : launchBrowser(url);
}

function apiEnvironment(database) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:NODE_OPTIONS|NODE_PATH|PORT|FINANCIAL_LIFE_DB|FINANCIAL_LIFE_LAUNCHER|FINANCIAL_LIFE_DEV|FINANCIAL_LIFE_BRANDED_HOST|EODHD_API_KEY)$/i.test(key)) delete env[key];
  }
  return { ...env, PORT: "auto", FINANCIAL_LIFE_LAUNCHER: "1", FINANCIAL_LIFE_DB: database };
}

export async function runPortableLauncher({ node, api, directory, recover = false, open = openBrowser }) {
  secureDirectory(directory);
  const database = join(directory, "financial-life.sqlite");
  const access = database + ".access";
  const state = join(access, "state.json");
  const runtime = join(access, "runtime.json");
  const env = apiEnvironment(database);
  const commandOptions = { cwd: api, env, windowsHide: true };
  for (const path of [database, access]) {
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("The local database and access directory must not be links.");
  }

  async function accessLink(purpose, origin) {
    const { stdout } = await execute(node, ["src/access-cli.ts", purpose, "--database", database, "--ui-origin", origin], commandOptions);
    const url = new URL(stdout.trim());
    const parameters = new URLSearchParams(url.hash.slice(1));
    if (loopbackOrigin(url.origin) !== origin || url.username || url.password || url.pathname !== "/" || url.search
      || parameters.get("purpose") !== purpose || !/^[a-f0-9]{64}$/.test(parameters.get("capability") ?? "")) {
      throw new Error("The app access command did not return a valid local link.");
    }
    return url.href;
  }

  if (recover && existsSync(runtime)) {
    let link;
    try {
      const current = JSON.parse(readFileSync(runtime, "utf8"));
      link = await accessLink("recover", loopbackOrigin(current.origin));
    } catch {
      // A stale runtime file can remain after a forced stop. The new API checks ownership.
    }
    if (link) {
      await open(link, access);
      return;
    }
  }

  const child = spawn(node, ["src/index.ts"], { ...commandOptions, stdio: ["pipe", "pipe", "pipe"] });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", data => { errors = (errors + data).slice(-4096); });
  child.stdin.on("error", () => {}); // The child can exit before the launcher closes the pipe.
  const exited = once(child, "close").then(([code, signal]) => {
    if (code !== 0) throw new Error(errors.trim() || `The local server stopped (${code ?? signal}).`);
  });
  const stop = () => {
    child.stdin.end();
    return exited;
  };
  const lines = createInterface({ input: child.stdout });
  let timeout;
  try {
    const origin = await Promise.race([
      new Promise((resolve, reject) => {
        let preparingDatabase = false;
        function startupTimeout(milliseconds) {
          clearTimeout(timeout);
          timeout = setTimeout(() => reject(new Error("The local server did not become ready.")), milliseconds);
        }
        startupTimeout(30_000);
        lines.on("line", line => {
          if (line === "Vault In Time: preparing database" && !preparingDatabase) {
            preparingDatabase = true;
            startupTimeout(180_000);
          }
          if (!line.startsWith("Financial Life: ")) return;
          try { resolve(loopbackOrigin(line.slice("Financial Life: ".length))); }
          catch (error) { reject(error); }
        });
      }),
      exited.then(() => { throw new Error("The local server stopped before it became ready."); }),
    ]);
    const url = recover ? await accessLink("recover", origin) : existsSync(state) ? origin : await accessLink("setup", origin);
    const removeAccessPage = await open(url, access);
    if (removeAccessPage) void exited.then(removeAccessPage, removeAccessPage);
    return { origin, stop, exited };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timeout);
    lines.close();
    child.stdout.resume();
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { recover: { type: "boolean" } } });
    const instance = await runPortableLauncher({
      node: join(import.meta.dirname, "bin", windows ? "node.exe" : "node"),
      api: join(import.meta.dirname, "app/apps/api"),
      directory: userDataDirectory(),
      recover: values.recover,
    });
    if (instance) {
      console.log("Vault In Time is running. Press Enter to stop it.");
      const stop = () => { void instance.stop().catch(() => {}); };
      process.stdin.once("data", stop).once("end", stop).resume();
      process.once("SIGINT", stop).once("SIGTERM", stop).once("SIGHUP", stop);
      try {
        await instance.exited;
      } finally {
        process.stdin.pause().off("data", stop).off("end", stop);
        process.off("SIGINT", stop).off("SIGTERM", stop).off("SIGHUP", stop);
      }
    }
  } catch (error) {
    // The browser is the only destination for setup and recovery links.
    console.error(error.message.replace(/https?:\/\/[^\s]*#\S+/g, "[private local link]"));
    process.exitCode = 1;
  }
}
