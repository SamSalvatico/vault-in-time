import { fetch as nativeFetch } from "expo/fetch";
import * as SecureStore from "expo-secure-store";
import {
  GoogleOneTapSignIn,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from "react-native-nitro-google-signin";
import type { Database } from "@financial-life/data/database";
import { createCoordinator } from "@financial-life/sync/coordinator";
import { createPricingKeySync } from "@financial-life/sync/pricing-key";
import { createDrive } from "@financial-life/sync/drive";
import { createSecureKeys } from "@financial-life/sync/secure-keys";
import { verifyDriveToken } from "@financial-life/sync/scopes";
import { withSyncExchange } from "@financial-life/sync/access";
import { TemporarySyncError } from "@financial-life/sync/network";
import { nativeUnlockPorts } from "../app-unlock-native";
import { nativeCrypto } from "../drive-crypto";
import { assertNoGuideDraft, bindGuideDraftToSharedDataset, initializeGuideDraft } from "../guide-draft";
import { backups, readConfiguration, openLocalDatabase } from "../storage";
import { createMobileAuthorization } from "./authorization";
const scope = "https://www.googleapis.com/auth/drive.file";
const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "";
const instances = new WeakMap<Database, ReturnType<typeof buildMobileSync>>();
function buildMobileSync(db: Database) {
  const secureOptions = {
    keychainService: "app.vaultintime.companion.sync",
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  };
  const vault = {
    async get(id: string) {
      try {
        return await SecureStore.getItemAsync(id, secureOptions);
      } catch {
        throw new Error(
          "Could not read Android secure storage. Restore the recovery secret or retry.",
        );
      }
    },
    async set(id: string, value: string) {
      try {
        await SecureStore.setItemAsync(id, value, secureOptions);
      } catch {
        throw new Error(
          "Android secure storage could not retain the recovery secret.",
        );
      }
    },
    async delete(id: string) {
      try {
        await SecureStore.deleteItemAsync(id, secureOptions);
      } catch {
        throw new Error(
          "Could not remove the unused key from Android secure storage.",
        );
      }
    },
  };
  const auth = createMobileAuthorization({
    provider: {
      configure: (webClientId) =>
        GoogleOneTapSignIn.configure({
          webClientId,
          scopes: [scope],
          offlineAccess: false,
        }),
      signIn: async () => {
        await GoogleOneTapSignIn.checkPlayServices();
        return isSuccessResponse(
          await GoogleOneTapSignIn.presentExplicitSignIn(),
        );
      },
      requestAccess: async () =>
        (await GoogleOneTapSignIn.requestScopes([scope])).accessToken ?? null,
      hasSession: () => GoogleOneTapSignIn.getCurrentUser()?.scopes.includes(scope) ?? false,
      accessToken: async () => {
        try {
          return (await GoogleOneTapSignIn.getTokens()).accessToken;
        } catch (error) {
          if (isErrorWithCode(error) && error.code === statusCodes.NETWORK_ERROR)
            throw new TemporarySyncError("Could not reach Google. Pending changes were retained.");
          throw error;
        }
      },
      signOut: async () => {
        await GoogleOneTapSignIn.signOut();
      },
    },
    verify: (token) => verifyDriveToken(token, nativeFetch),
    onAccessFailure: () => core.authorizationFailed(),
  });
  const drive = createDrive(auth.accessToken, nativeFetch);
  const core = createCoordinator({
    db,
    crypto: nativeCrypto,
    keys: createSecureKeys(vault),
    backups,
    configuration: () => readConfiguration(db),
    drive,
    pricingKeys: createPricingKeySync(drive, nativeCrypto),
    webClientId,
  });
  const lockedExchange = <T>(operation: () => Promise<T>) => withSyncExchange(db, () => {
    bindGuideDraftToSharedDataset(db);
    return operation();
  });
  const exchange = <T>(operation: () => Promise<T>) =>
    lockedExchange(() => auth.withAccess(webClientId, operation));
  const replace = <T>(operation: () => Promise<T>) => exchange(() => {
    assertNoGuideDraft(db);
    return operation();
  });
  return {
    ...core,
    signIn: async () => {
      core.clearPricingShare();
      const result = await auth.signIn(webClientId);
      if (result.connected) {
        core.resumeAutomaticSync();
      }
      return result;
    },
    signOut: async () => {
      const result = await auth.signOut();
      core.clearPricingShare();
      if (!core.status().enrolled) await core.cancelSetup();
      else core.pauseAutomaticSync("Sign in to Google Drive to resume automatic sync.");
      return result;
    },
    isSignedIn: auth.isSignedIn,
    accountEmail: () => GoogleOneTapSignIn.getCurrentUser()?.user.email ?? null,
    discoverSync: () => exchange(core.discoverSync),
    changePricingShare: (...args: Parameters<typeof core.changePricingShare>) => withSyncExchange(db, async () => {
      let authorized = false;
      try {
        await auth.withAccess(webClientId, () => {
          authorized = true;
          return core.changePricingShare(...args);
        }, false, false);
      } catch (error) {
        if (!authorized && !(error instanceof TemporarySyncError)) core.clearPricingShare();
        throw error;
      }
    }),
    setupSync: () => exchange(core.setupSync),
    joinWithCode: (code: string) => replace(() => core.joinWithCode(code)),
    revealSyncCode: async (promptMessage: string, canRead: () => Promise<boolean>) => {
      const verified = await nativeUnlockPorts.authenticate(promptMessage);
      if (!verified.success) return { needsDeviceSecurity: verified.needsDeviceSecurity };
      if (!await canRead()) return null;
      return core.revealSyncCode();
    },
    startSync: () => exchange(core.startSync),
    prepareEnrollment: () => exchange(core.prepareEnrollment),
    confirmEnrollment: (token: string, confirmed: boolean) =>
      exchange(() => core.confirmEnrollment(token, confirmed)),
    previewDiscoveredJoin: (secret: string) =>
      exchange(() => core.previewDiscoveredJoin(secret)),
    previewJoin: (connection: unknown, secret: string) =>
      exchange(() => core.previewJoin(connection, secret)),
    confirmJoin: (token: string, confirmed: boolean) =>
      replace(() => core.confirmJoin(token, confirmed)),
    syncNow: () => exchange(core.syncNow),
    syncAutomatically: (onOpen = false) => lockedExchange(() =>
      core.syncAutomatically((operation) => auth.withAccess(webClientId, operation, true), onOpen)
    ),
    prepareReplacement: (source: string) =>
      exchange(() => core.prepareReplacement(source)),
    publishReplacement: (token: string, confirmed: boolean) =>
      replace(() => core.publishReplacement(token, confirmed)),
    resolve: (token: string, changes: unknown) =>
      lockedExchange(() => core.resolve(token, changes)),
  };
}
export function mobileSync(db: Database) {
  let sync = instances.get(db);
  if (!sync) {
    sync = buildMobileSync(db);
    instances.set(db, sync);
  }
  return sync;
}
export function openCompanionDatabase() {
  const db = openLocalDatabase("financial-life.sqlite");
  try {
    initializeGuideDraft(db);
    mobileSync(db);
    bindGuideDraftToSharedDataset(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
export type MobileSync = ReturnType<typeof mobileSync>;
