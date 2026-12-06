import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { exportAsset } from "./release-asset.mjs";

export function windowsVersionMetadata(version) {
  const values = version.split("-")[0].split(".");
  if (values.length !== 3 || values.some(value => !/^\d+$/.test(value) || Number(value) > 65535)) {
    throw new Error("Windows version components must be in the range 0 to 65535.");
  }
  return [...values, "0"].join(".");
}

export function buildWindowsInstaller({ root, payload, temporary, output, version, candidate }) {
  const thumbprint = process.env.WINDOWS_SIGN_CERT_THUMBPRINT;
  if (!candidate && !/^[0-9a-f]{40}$/i.test(thumbprint ?? "")) {
    throw new Error("Set WINDOWS_SIGN_CERT_THUMBPRINT to the trusted Authenticode certificate in your Windows certificate store.");
  }
  const name = `vault-in-time-${version}-windows-x64${candidate ? "-unsigned" : ""}`;
  execFileSync(process.env.INNO_SETUP_COMPILER ?? "ISCC.exe", [
    `/DReleaseVersion=${version}`,
    `/DWindowsVersion=${windowsVersionMetadata(version)}`,
    `/DPayload=${payload}`,
    `/DSetupIcon=${join(root, "docs/brand/vault-in-time/icons/web/favicon.ico")}`,
    `/DOutputDirectory=${temporary}`,
    `/DOutputName=${name}`,
    join(root, "apps/desktop/windows/vault-in-time.iss"),
  ], { stdio: "inherit" });
  const installer = join(temporary, name + ".exe");
  if (candidate) {
    mkdirSync(output, { recursive: true });
    const asset = join(output, name + ".exe");
    copyFileSync(installer, asset);
    return asset;
  }
  const signtool = process.env.WINDOWS_SIGNTOOL ?? "signtool.exe";
  execFileSync(signtool, ["sign", "/sha1", thumbprint, "/fd", "SHA256",
    "/tr", "http://timestamp.digicert.com", "/td", "SHA256", installer], { stdio: "inherit" });
  execFileSync(signtool, ["verify", "/pa", "/all", "/tw", installer], { stdio: "inherit" });
  return exportAsset(installer, output, name + ".exe");
}
