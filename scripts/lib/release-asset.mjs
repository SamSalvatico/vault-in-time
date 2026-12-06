import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function releaseVersion(tag) {
  const match = /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(tag ?? "");
  if (!match) throw new Error("Supply a release tag, such as v0.1.0 or v0.1.0-rc.1.");
  return match[1];
}

export function fileSha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function exportAsset(input, directory, name) {
  mkdirSync(directory, { recursive: true });
  const staging = mkdtempSync(join(directory, ".release-"));
  const file = join(staging, name);
  try {
    copyFileSync(input, file);
    writeFileSync(file + ".sha256", `${fileSha256(file)}  ${name}\n`);
    const output = join(directory, name);
    renameSync(file, output);
    renameSync(file + ".sha256", output + ".sha256");
    return output;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
