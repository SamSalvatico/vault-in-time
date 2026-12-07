import { test } from "node:test";
import assert from "node:assert/strict";
import { createDesktopAuthorization } from "../apps/api/src/sync/authorization.ts";
test("desktop authorization is lazy, retains only the refresh token, and preserves it after cancellation or revoked access", async () => {
  let configurationReads = 0,
    cancelled = false,
    revoked = false;
  const retained = new Map<string, string>();
  const vault = {
    get: async (id: string) => retained.get(id) ?? null,
    set: async (id: string, value: string) => {
      retained.set(id, value);
    },
    delete: async (id: string) => {
      retained.delete(id);
    },
  };
  const auth = createDesktopAuthorization({
    verify: async () => {},
    vault,
    configuration: () => {
      configurationReads++;
      return {
        clientId: "desktop",
        clientSecret: "fictional-client",
        webClientId: "web",
      };
    },
    authorize: async () => {
      if (cancelled) throw new Error("Google authorization was cancelled");
      return {
        accessToken: "fictional-access",
        refreshToken: "fictional-refresh",
      };
    },
    refresh: async () => {
      if (revoked) throw new Error("invalid_grant");
      return "fictional-renewed";
    },
  });
  assert.equal(configurationReads, 0);
  assert.equal(await auth.isSignedIn(), false);
  await assert.rejects(() => auth.accessToken(), /Sign in/);
  await auth.signIn();
  assert.equal(await auth.isSignedIn(), true);
  assert.equal(retained.size, 1);
  assert.ok([...retained.values()][0] === "fictional-refresh");
  assert.ok((await auth.accessToken()) === "fictional-renewed");
  cancelled = true;
  await assert.rejects(() => auth.signIn(), /cancelled/);
  revoked = true;
  await assert.rejects(() => auth.accessToken(), /invalid_grant/);
  assert.equal(retained.size, 1);
  await auth.signOut();
  assert.equal(await auth.isSignedIn(), false);
});
test("secure storage failure cannot claim a connected account", async () => {
  const auth = createDesktopAuthorization({
    verify: async () => {},
    configuration: () => ({ clientId: "desktop", webClientId: "web" }),
    vault: {
      get: async () => null,
      set: async () => {
        throw new Error("Secure storage unavailable");
      },
      delete: async () => {},
    },
    authorize: async () => ({
      accessToken: "fictional-access",
      refreshToken: "fictional-refresh",
    }),
  });
  await assert.rejects(() => auth.signIn(), /Secure storage/);
  await assert.rejects(() => auth.accessToken(), /Sign in/);
});
