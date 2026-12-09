import { TemporarySyncError } from "@financial-life/sync/network";

type Provider = {
  configure(webClientId: string): void;
  signIn(): Promise<boolean>;
  requestAccess(): Promise<string | null>;
  accessToken(): Promise<string>;
  hasSession?(): boolean;
  signOut(): Promise<void>;
};
export function createMobileAuthorization({
  provider,
  verify,
  onAccessFailure,
}: {
  provider: Provider;
  onAccessFailure?: () => void;
  verify: (token: string) => Promise<void>;
}) {
  let token: string | null = null,
    busy = false,
    connected: boolean | undefined;
  const isSignedIn = () => connected ?? provider.hasSession?.() ?? false;
  function configure(id: string) {
    if (!/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id))
      throw new Error(
        "Configure EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID and rebuild the Android app.",
      );
    provider.configure(id);
  }
  async function signIn(webClientId: string) {
    if (busy) throw new Error("Wait for the current Google operation");
    configure(webClientId);
    busy = true;
    connected = false;
    try {
      if (!(await provider.signIn()))
        return { connected: false, cancelled: true };
      const granted = await provider.requestAccess();
      if (!granted) return { connected: false, cancelled: true };
      await verify(granted);
      connected = true;
      return { connected: true };
    } catch {
      throw new Error(
        "Google Drive sign-in failed or was cancelled. Local data and pending edits were retained.",
      );
    } finally {
      busy = false;
    }
  }
  async function accessToken() {
    if (!token) throw new Error("Google access requires a sync operation");
    return token;
  }
  async function withAccess<T>(
    webClientId: string,
    operation: () => Promise<T>,
    automatic = false,
    reportFailure = true,
  ): Promise<T> {
    if (busy) throw new Error("Wait for the current Google operation");
    busy = true;
    try {
      configure(webClientId);
      try {
        if (automatic && !isSignedIn()) throw new Error("Sign in to Google Drive");
        token = await provider.accessToken();
        await verify(token);
        connected = true;
      } catch (error) {
        if (error instanceof TemporarySyncError) throw error;
        connected = false;
        if (reportFailure) onAccessFailure?.();
        throw new Error(
          "Google Drive access is unavailable. Sign in again; local data and pending edits were retained.",
        );
      }
      return await operation();
    } finally {
      token = null;
      busy = false;
    }
  }
  async function signOut() {
    if (busy) throw new Error("Wait for the current Google operation");
    await provider.signOut();
    connected = false;
    return { connected: false };
  }
  return {
    signIn,
    signOut,
    accessToken,
    withAccess,
    isSignedIn,
  };
}
