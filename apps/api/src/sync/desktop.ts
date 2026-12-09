import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Database } from "@financial-life/data/database";
import { createPricingSettings } from "@financial-life/data/portable/pricing-settings";
import {
  createBackup,
  validateBackup,
} from "@financial-life/data/node/backups";
import { createCoordinator } from "@financial-life/sync/coordinator";
import { createPricingKeySync } from "@financial-life/sync/pricing-key";
import { createDrive } from "@financial-life/sync/drive";
import { nodeCrypto } from "@financial-life/sync/node-crypto";
import { createNodeDevicePairing } from "@financial-life/sync/node-device-pairing";
import type { DeviceApprovalCommand } from "@financial-life/sync/presentation";
import { createSecureKeys } from "@financial-life/sync/secure-keys";
import { TemporarySyncError } from "@financial-life/sync/network";
import { repositoryRoot } from "../paths.ts";
import { desktopKeychain } from "./keychain.ts";
import { createDesktopAuthorization } from "./authorization.ts";
import type { Configuration } from "./authorization.ts";
export function loadSyncConfiguration(): Configuration {
  let raw: Configuration;
  try {
    raw = JSON.parse(
      readFileSync(
        resolve(repositoryRoot, ".drive/desktop-client.json"),
        "utf8",
      ),
    );
  } catch {
    throw new Error(
      process.env.FINANCIAL_LIFE_LAUNCHER === "1"
        ? "Google Drive is not configured in this app. Ask the distributor for a copy with Google Drive enabled. You can keep using local records."
        : "Run bash scripts/setup-google-drive.sh before connecting Google Drive.",
    );
  }
  const client = (v: unknown) =>
    typeof v === "string" &&
    /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(v);
  if (
    !raw ||
    !client(raw.clientId) ||
    !client(raw.webClientId) ||
    typeof raw.clientSecret !== "string" ||
    !raw.clientSecret
  )
    throw new Error(
      process.env.FINANCIAL_LIFE_LAUNCHER === "1"
        ? "Google Drive configuration is invalid. Ask the distributor for a corrected copy of the app."
        : "Correct the private Google OAuth configuration with bash scripts/setup-google-drive.sh.",
    );
  return raw;
}
export function createDesktopSync(db: Database) {
  const pricing = createPricingSettings(db);
  const vault = desktopKeychain(),
    auth = createDesktopAuthorization({
      vault,
      configuration: loadSyncConfiguration,
      onAccessFailure: () => core.authorizationFailed(),
    });
  const drive = createDrive(auth.accessToken);
  const core = createCoordinator({
    db,
    crypto: nodeCrypto,
    keys: createSecureKeys(vault),
    backups: { createBackup, validateBackup },
    configuration: () => ({
      staleDays: 7,
      priceDateGapDays: pricing.gap(),
    }),
    drive,
    pricingKeys: process.platform === "darwin" ? createPricingKeySync(drive, nodeCrypto) : undefined,
    approval: { drive, createPairing: createNodeDevicePairing },
    get webClientId() {
      return loadSyncConfiguration().webClientId;
    },
  });
  return {
    ...core,
    async googleAccount() {
      const email = await drive.accountEmail().catch(() => null);
      const connected = email !== null || await auth.isSignedIn().catch(() => false);
      return { connected, email };
    },
    signIn: async () => {
      core.clearPricingShare();
      const result = await auth.signIn();
      if (result.connected) {
        core.resetDeviceApproval();
        core.resumeAutomaticSync();
      }
      return result;
    },
    signOut: async () => {
      const result = await auth.signOut();
      core.clearPricingShare();
      core.resetDeviceApproval();
      if (!core.status().enrolled) await core.cancelSetup();
      else core.pauseAutomaticSync("Sign in to Google Drive to resume automatic sync.");
      return result;
    },
    startSync: (beforeCreate?:()=>Promise<void>) => auth.withAccess(()=>core.startSync(beforeCreate)),
    async changePricingShare(...args: Parameters<typeof core.changePricingShare>) {
      let authorized = false;
      try {
        await auth.withAccess(() => {
          authorized = true;
          return core.changePricingShare(...args);
        }, false);
      } catch (error) {
        if (!authorized && !(error instanceof TemporarySyncError)) core.clearPricingShare();
        throw error;
      }
    },
    discoverSync: () => auth.withAccess(core.discoverSync),
    setupSync: () => auth.withAccess(core.setupSync),
    rotateSyncCode: () => auth.withAccess(core.rotateSyncCode),
    trashSyncHistory: (folderId: string) => auth.withAccess(() => core.trashSyncHistory(folderId)),
    joinWithCode: (code: string) => auth.withAccess(() => core.joinWithCode(code)),
    deviceApproval: (command: DeviceApprovalCommand) =>
      auth.withAccess(() => core.deviceApproval(command), command.type !== "list"),
    previewDiscoveredJoin: (secret: string) =>
      auth.withAccess(() => core.previewDiscoveredJoin(secret)),
    prepareEnrollment: () => auth.withAccess(core.prepareEnrollment),
    confirmEnrollment: (token: string, confirmed: boolean) =>
      auth.withAccess(() => core.confirmEnrollment(token, confirmed)),
    previewJoin: (connection: unknown, secret: string) =>
      auth.withAccess(() => core.previewJoin(connection, secret)),
    confirmJoin: (token: string, confirmed: boolean) =>
      auth.withAccess(() => core.confirmJoin(token, confirmed)),
    syncNow: () => auth.withAccess(core.syncNow),
    syncAutomatically: (onOpen = false) => core.syncAutomatically(auth.withAccess, onOpen),
    prepareReplacement: (source: string) =>
      auth.withAccess(() => core.prepareReplacement(source)),
    publishReplacement: (token: string, confirmed: boolean) =>
      auth.withAccess(() => core.publishReplacement(token, confirmed)),
  };
}
export type DesktopSync = ReturnType<typeof createDesktopSync>;
