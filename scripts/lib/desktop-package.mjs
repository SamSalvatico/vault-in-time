import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const workspaces = ["apps/api", "packages/domain", "packages/data", "packages/sync"];
const json = path => JSON.parse(readFileSync(path, "utf8"));
const inside = (root, path) => {
  const value = relative(root, path);
  return value !== ".." && !value.startsWith(".." + sep) && !isAbsolute(value);
};

export function desktopOAuthOptions(path, required) {
  const oauthConfigurationJson = path ? undefined : process.env.VAULT_IN_TIME_RELEASE_OAUTH_JSON || undefined;
  if (required && !path && !oauthConfigurationJson) {
    throw new Error("Public releases require desktop OAuth configuration. Set VAULT_IN_TIME_RELEASE_OAUTH_JSON or pass --oauth-config.");
  }
  return { oauthConfigurationPath: path, oauthConfigurationJson };
}

function oauthConfiguration(path, raw) {
  let value;
  try { value = path ? json(path) : JSON.parse(raw); }
  catch { throw new Error("Invalid Google OAuth configuration. Select the distributor's desktop client JSON file."); }
  const client = v => typeof v === "string" && /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(v);
  if (!value || !client(value.clientId) || !client(value.webClientId) || typeof value.clientSecret !== "string" || !value.clientSecret.trim()) {
    throw new Error("Invalid Google OAuth configuration. Desktop client ID, web client ID, and desktop client secret are required.");
  }
  return { clientId: value.clientId, webClientId: value.webClientId, clientSecret: value.clientSecret };
}

function dependencyDirectory(parent, name) {
  const require = createRequire(join(parent, "package.json"));
  for (const directory of require.resolve.paths(name) ?? []) {
    const candidate = join(directory, name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
  }
  return null;
}

function validateLinks(directory, root = directory) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name), stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      if (!inside(root, realpathSync(path))) throw new Error("A packaged dependency link points outside the application.");
    } else if (stat.isDirectory()) validateLinks(path, root);
  }
}

function productionGraph(sourceRoot) {
  const workspaceByName = new Map(workspaces.map(path => [json(join(sourceRoot, path, "package.json")).name, path]));
  const packages = new Map();
  function visit(source) {
    source = realpathSync(source);
    if (packages.has(source)) return packages.get(source);
    const manifest = json(join(source, "package.json"));
    const workspace = workspaceByName.get(manifest.name);
    const entry = {
      source, manifest,
      workspace: workspace && source === realpathSync(join(sourceRoot, workspace)) ? workspace : undefined,
      dependencies: new Map(),
    };
    packages.set(source, entry);
    const names = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]);
    for (const name of [...names].sort()) {
      const local = workspaceByName.get(name);
      const target = local ? join(sourceRoot, local) : dependencyDirectory(source, name);
      if (!target) {
        if (name in (manifest.optionalDependencies ?? {}) || !(name in (manifest.dependencies ?? {}))) continue;
        throw new Error(`Missing production dependency: ${name}. Run pnpm install before packaging.`);
      }
      entry.dependencies.set(name, visit(target));
    }
    return entry;
  }
  for (const path of workspaces) visit(join(sourceRoot, path));
  return [...packages.values()];
}

function copyPackage(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  const name = basename(from);
  const sqlitePrebuilds = ["better-sqlite3", "better-sqlite3-multiple-ciphers"].includes(name) ? join(from, "prebuilds") : null;
  const nativeBinary = `${process.platform}-${process.arch}.node`;
  if (sqlitePrebuilds) {
    const prebuild = join(sqlitePrebuilds, nativeBinary);
    if (!existsSync(prebuild) || !lstatSync(prebuild).isFile()) throw new Error(`Missing ${name} prebuild for ${process.platform}-${process.arch}.`);
    const license = join(from, "LICENSE");
    if (!existsSync(license) || !lstatSync(license).isFile()) throw new Error(`Missing ${name} license.`);
  }
  cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter(path) {
      const file = basename(path);
      if (path === join(from, "node_modules") || [".env", ".drive", ".android-signing.json"].includes(file)) return false;
      return dirname(path) !== sqlitePrebuilds || file === nativeBinary;
    },
  });
}

function linkPackages(packages, destination) {
  const locations = new Map(packages.map((entry, index) => [entry, entry.workspace
    ? join(destination, entry.workspace)
    : join(destination, "vendor", `${String(index).padStart(3, "0")}-${entry.manifest.name.replaceAll("/", "-")}`)]));
  for (const [entry, target] of locations) {
    if (!entry.workspace) copyPackage(entry.source, target);
    for (const [name, dependency] of entry.dependencies) {
      const link = join(target, "node_modules", name);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(relative(dirname(link), locations.get(dependency)), link, "dir");
    }
  }
}

function exposeWorkspace(entry, destination, facade) {
  // Node loads the original TypeScript outside node_modules through these ESM entry points.
  const workspace = join(destination, entry.workspace);
  mkdirSync(facade, { recursive: true });
  const exports = Object.fromEntries(Object.entries(entry.manifest.exports).map(([name, path]) => [name, path.replace(/\.ts$/, ".mjs")]));
  writeFileSync(join(facade, "package.json"), JSON.stringify({ ...entry.manifest, exports }));
  const files = readdirSync(join(workspace, "src"), { recursive: true, withFileTypes: true });
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".ts")) continue;
    const source = join(file.parentPath, file.name);
    const proxy = join(facade, relative(workspace, source).replace(/\.ts$/, ".mjs"));
    mkdirSync(dirname(proxy), { recursive: true });
    const target = relative(dirname(proxy), source).split(sep).join("/");
    writeFileSync(proxy, `export * from ${JSON.stringify(target)};\n`);
  }
  if (existsSync(join(workspace, "migrations"))) copyPackage(join(workspace, "migrations"), join(facade, "migrations"));
}

function materializePackages(packages, destination) {
  const placements = new Map();
  const unique = new Map();
  for (const entry of packages) unique.set(entry.manifest.name, unique.has(entry.manifest.name) ? null : entry);
  for (const [name, entry] of unique) {
    if (entry && entry.workspace !== "apps/api") placements.set(join(destination, "node_modules", name), entry);
  }
  const expanded = new Set();
  function place(target, entry) {
    if (expanded.has(target)) return;
    expanded.add(target);
    if (!entry.workspace) copyPackage(entry.source, target);
    const require = createRequire(join(target, "package.json"));
    for (const [name, dependency] of entry.dependencies) {
      const search = require.resolve.paths(name).filter(path => inside(destination, path));
      const resolved = search.map(path => join(path, name)).find(path => placements.has(path));
      if (resolved && placements.get(resolved) === dependency) {
        place(resolved, dependency);
      } else {
        const nested = join(target, "node_modules", name);
        placements.set(nested, dependency);
        place(nested, dependency);
      }
    }
  }
  for (const [target, entry] of placements) {
    if (entry.workspace) exposeWorkspace(entry, destination, target);
    else place(target, entry);
  }
  for (const entry of packages) {
    if (entry.workspace) place(join(destination, entry.workspace), entry);
  }
  for (const entry of readdirSync(destination, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error("The Windows payload must not contain links.");
  }
}

/** Copy only runtime resources. Never copy a checkout's data, environment, or .drive directory. */
export async function copyApplication(sourceRoot, destinationRoot, { oauthConfigurationPath, oauthConfigurationJson, linkDependencies = true } = {}) {
  sourceRoot = realpathSync(sourceRoot);
  destinationRoot = resolve(destinationRoot);
  const parent = realpathSync(dirname(destinationRoot));
  const destination = join(parent, relative(dirname(destinationRoot), destinationRoot));
  if (inside(destination, sourceRoot) || ["apps", "packages", "scripts", "node_modules"].some(path => inside(join(sourceRoot, path), destination))) {
    throw new Error("The package destination must not replace application sources.");
  }
  const configuration = oauthConfigurationPath || oauthConfigurationJson !== undefined
    ? oauthConfiguration(oauthConfigurationPath, oauthConfigurationJson)
    : null;
  // A fresh directory avoids stale resources and makes failures harmless to an existing app.
  mkdirSync(destination);
  for (const path of ["package.json", "scripts/lib/drive-oauth.mjs", "dist/client"]) copyPackage(join(sourceRoot, path), join(destination, path));
  for (const workspace of workspaces) {
    for (const path of ["package.json", "src"]) copyPackage(join(sourceRoot, workspace, path), join(destination, workspace, path));
  }
  // SQL source assets are exported by the data package; runtime migrations are embedded in src.
  if (existsSync(join(sourceRoot, "packages/data/migrations"))) copyPackage(join(sourceRoot, "packages/data/migrations"), join(destination, "packages/data/migrations"));

  const packages = productionGraph(sourceRoot);
  if (linkDependencies) linkPackages(packages, destination);
  else materializePackages(packages, destination);
  if (configuration) {
    const path = join(destination, ".drive/desktop-client.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(configuration, null, 2) + "\n");
    // Installed desktop OAuth clients are public, and root-owned packages run as the user.
    chmodSync(dirname(path), 0o755);
    chmodSync(path, 0o644);
  }
  validateLinks(destination);
  return destination;
}
