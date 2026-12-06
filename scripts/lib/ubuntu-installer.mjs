import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { exportAsset } from "./release-asset.mjs";

export function debianVersion(version) {
  return version.replace("-", "~");
}

export function buildUbuntuInstaller({ root, payload, temporary, output, version }) {
  const packageRoot = join(temporary, "deb");
  const metadata = join(root, "apps/desktop/linux");
  mkdirSync(join(packageRoot, "opt"), { recursive: true });
  renameSync(payload, join(packageRoot, "opt/vault-in-time"));
  const control = join(packageRoot, "DEBIAN/control");
  mkdirSync(dirname(control));
  writeFileSync(control, readFileSync(join(metadata, "control"), "utf8").replace("@VERSION@", debianVersion(version)));
  const desktop = join(packageRoot, "usr/share/applications/vault-in-time.desktop");
  const icon = join(packageRoot, "usr/share/icons/hicolor/192x192/apps/vault-in-time.png");
  mkdirSync(dirname(desktop), { recursive: true });
  mkdirSync(dirname(icon), { recursive: true });
  copyFileSync(join(metadata, "vault-in-time.desktop"), desktop);
  copyFileSync(join(root, "docs/brand/vault-in-time/icons/web/icon-192.png"), icon);

  const name = `vault-in-time-${version}-ubuntu-amd64.deb`;
  const archive = join(temporary, name);
  execFileSync("dpkg-deb", ["--root-owner-group", "--build", packageRoot, archive], { stdio: "inherit" });
  return exportAsset(archive, output, name);
}
