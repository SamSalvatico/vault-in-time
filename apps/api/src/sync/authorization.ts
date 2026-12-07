import {
  authorizeDesktop,
  refreshAccessToken,
} from "../../../../scripts/lib/drive-oauth.mjs";
import type {
  OAuthConfig,
  Tokens,
} from "../../../../scripts/lib/drive-oauth.mjs";
import { verifyDriveToken } from "@financial-life/sync/scopes";
import { TemporarySyncError } from "@financial-life/sync/network";
export type SecureStorage = {
  get(id: string): Promise<string | null>;
  set(id: string, value: string): Promise<void>;
  delete(id: string): Promise<void>;
};
export type Configuration = OAuthConfig & { webClientId: string };
export function createDesktopAuthorization({
  vault,
  configuration,
  authorize = authorizeDesktop,
  refresh = refreshAccessToken,
  verify = verifyDriveToken,
  onAccessFailure,
}: {
  vault: SecureStorage;
  onAccessFailure?: () => void;
  configuration: () => Configuration;
  authorize?: (config: OAuthConfig) => Promise<Tokens>;
  refresh?: (config: OAuthConfig, token: string) => Promise<string>;
  verify?: (token: string) => Promise<void>;
}) {
  let exchangeToken: string | null = null,
    busy = false;
  const tokenId = (c: Configuration) => "google-refresh:" + c.clientId;
  async function isSignedIn() {
    return Boolean(await vault.get(tokenId(configuration())));
  }
  async function signIn() {
    if (busy)
      throw new Error("A Google authorization operation is already running");
    busy = true;
    try {
      const c = configuration(),
        tokens = await authorize(c);
      if (!tokens.refreshToken)
        throw new Error(
          "Google did not provide offline access. Sign in and grant access again.",
        );
      await verify(tokens.accessToken);
      await vault.set(tokenId(c), tokens.refreshToken);
      return { connected: true };
    } finally {
      busy = false;
    }
  }
  async function accessToken() {
    if (exchangeToken) return exchangeToken;
    const c = configuration(),
      retained = await vault.get(tokenId(c));
    if (!retained)
      throw new Error("Sign in to Google Drive before synchronizing");
    const token = await refresh(c, retained);
    await verify(token);
    return token;
  }
  async function withAccess<T>(operation: () => Promise<T>, reportFailure = true): Promise<T> {
    if (busy)
      throw new Error("A Google authorization operation is already running");
    busy = true;
    try {
      try {
        exchangeToken = await accessToken();
      } catch (error) {
        if (reportFailure && !(error instanceof TemporarySyncError)) onAccessFailure?.();
        throw error;
      }
      return await operation();
    } finally {
      exchangeToken = null;
      busy = false;
    }
  }
  async function signOut() {
    if (busy)
      throw new Error("Wait for the current exchange before signing out");
    await vault.delete(tokenId(configuration()));
    return { connected: false };
  }
  return { signIn, signOut, isSignedIn, accessToken, withAccess };
}
