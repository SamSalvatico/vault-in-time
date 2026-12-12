import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { exportAsset, fileSha256, releaseVersion } from "./lib/release-asset.mjs";

export function verifyPlayManifest(manifest, expo) {
  const packageId = "app.vaultintime.companion";
  if (expo.android.package !== packageId || manifest.packageId !== packageId ||
      manifest.versionName !== expo.version || !Number.isSafeInteger(manifest.versionCode) ||
      manifest.versionCode < 1 || manifest.versionCode !== expo.android.versionCode) {
    throw new Error("The Play bundle package ID or version differs from the release configuration.");
  }
  if (!Number.isSafeInteger(manifest.targetSdk) || manifest.targetSdk < 36) {
    throw new Error("The Play bundle must target SDK 36 or higher.");
  }
}

export function verifyPlayPermissions(manifestXml) {
  const expected = new Set([
    "android.permission.INTERNET",
    "android.permission.USE_BIOMETRIC",
    "android.permission.USE_FINGERPRINT",
    "app.vaultintime.companion.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
  ]);
  const declared = new Set(
    Array.from(manifestXml.matchAll(/<uses-permission(?:-sdk-\w+)?\s+[^>]*\bandroid:name="([^"]+)"/g), match => match[1]),
  );
  const missing = expected.difference(declared);
  const unexpected = declared.difference(expected);
  if (missing.size || unexpected.size) {
    throw new Error(`Play bundle permissions differ from the release policy (missing: ${[...missing].join(", ") || "none"}; unexpected: ${[...unexpected].join(", ") || "none"}).`);
  }
}

export function verifyElfAlignment(headers, library) {
  const segments = headers.split("\n")
    .filter(line => /^\s*(?:LOAD|GNU_RELRO)\s/.test(line))
    .map(line => {
      const [type, offset, address, , , memorySize, ...tail] = line.trim().split(/\s+/);
      const start = BigInt(address);
      return {
        type, start, end: start + BigInt(memorySize), offset: BigInt(offset),
        alignment: BigInt(tail.at(-1)), writable: tail.slice(0, -1).join("").includes("W"),
      };
    });
  const loadSegments = segments.filter(segment => segment.type === "LOAD");
  const pageSize = 16384n;
  const aligned = loadSegments.every(({ alignment, offset, start }) =>
    alignment >= pageSize && offset % pageSize === start % pageSize);
  if (!loadSegments.length || !aligned) throw new Error(`${library} lacks 16 KB ELF alignment.`);

  for (const relro of segments.filter(segment => segment.type === "GNU_RELRO")) {
    if (relro.end % pageSize !== 0n && loadSegments.some(load =>
      load.writable && load.start <= relro.start && relro.end < load.end)) {
      throw new Error(`${library} lacks 16 KB RELRO alignment.`);
    }
  }
}

if (import.meta.main) {
  const [tag, bundle, output] = process.argv.slice(2);
  const version = releaseVersion(tag);
  const { BUNDLETOOL_JAR, LLVM_READELF, ANDROID_PLAY_WEB_CLIENT_ID } = process.env;
  const read = (command, args) => execFileSync(command, args, { encoding: "utf8" }).trim();
  const bundletool = (command, ...args) =>
    read("java", ["-jar", BUNDLETOOL_JAR, ...command, `--bundle=${bundle}`, ...args]);

  bundletool(["validate"]);
  const field = xpath => bundletool(["dump", "manifest"], "--module=base", `--xpath=${xpath}`);
  const manifest = {
    packageId: field("/manifest/@package"),
    versionName: field("/manifest/@android:versionName"),
    versionCode: Number(field("/manifest/@android:versionCode")),
    targetSdk: Number(field("/manifest/uses-sdk/@android:targetSdkVersion")),
  };
  const { expo } = JSON.parse(readFileSync(new URL("../apps/mobile/app.json", import.meta.url), "utf8"));
  verifyPlayManifest(manifest, expo);
  verifyPlayPermissions(bundletool(["dump", "manifest"], "--module=base"));
  if (!bundletool(["dump", "config"]).includes("PAGE_ALIGNMENT_16K")) {
    throw new Error("The Play bundle must request 16 KB APK ZIP alignment.");
  }

  const entries = read("unzip", ["-Z1", bundle]).split("\n");
  const libraries = entries.filter(entry => /^[^/]+\/lib\/[^/]+\/[^/]+\.so$/.test(entry));
  if (!libraries.length || libraries.some(entry => entry.split("/")[2] !== "arm64-v8a")) {
    throw new Error("The Play bundle must contain only ARM64 native code.");
  }
  const extract = entry => execFileSync("unzip", ["-p", bundle, entry], { maxBuffer: 64 * 1024 * 1024 });
  const temporary = mkdtempSync(join(tmpdir(), "vault-play-elf-"));
  try {
    const file = join(temporary, "library.so");
    for (const library of libraries) {
      writeFileSync(file, extract(library));
      verifyElfAlignment(read(LLVM_READELF, ["--program-headers", "--wide", file]), library);
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  if (!ANDROID_PLAY_WEB_CLIENT_ID || !extract("base/assets/index.android.bundle").includes(ANDROID_PLAY_WEB_CLIENT_ID)) {
    throw new Error("The Play bundle is missing the configured Production Web OAuth client ID.");
  }
  console.log(`Validated the Play bundle and 16 KB alignment for ${libraries.length} ARM64 libraries.`);

  const asset = exportAsset(bundle, output, `vault-in-time-${version}-android.aab`);
  const metadata = {
    tag,
    commit: read("git", ["rev-parse", "HEAD"]),
    ...manifest,
    bundle: basename(asset),
    sha256: fileSha256(asset),
  };
  writeFileSync(join(output, "release-candidate.json"), JSON.stringify(metadata, null, 2) + "\n");
  console.log(metadata);
}
