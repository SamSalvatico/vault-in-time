import { test as base, expect } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@financial-life/data/node/db";
import { buildApp } from "../../apps/api/src/app.ts";
import { createAppAccess } from "../../apps/api/src/access.ts";
import { listenerHosts } from "../../apps/api/src/access-http.ts";
import { accessDirectory } from "../../apps/api/src/paths.ts";
import { browserUiDirectory } from "./web-build.ts";

export { expect };
export type { Page, APIRequestContext } from "@playwright/test";

type TestVault = {
  origin: string;
  databasePath: string;
  developmentOrigins: string[];
};

export const test = base.extend<{ vault: TestVault }>({
  vault: async ({}, use) => {
    const directory = mkdtempSync(join(tmpdir(), "financial-life-browser-"));
    const databasePath = join(directory, "test.sqlite");
    const db = openDatabase(databasePath);
    const access = createAppAccess({ statePath: join(accessDirectory(databasePath), "state.json") });
    const allowedHosts: string[] = [];
    const developmentOrigins: string[] = [];
    const app = buildApp({ db, access, uiDirectory: browserUiDirectory(), allowedHosts, developmentOrigins });
    try {
      await access.replaceCredential("123456", "123456");
      const origin = await app.listen({ host: "127.0.0.1", port: 0 });
      allowedHosts.push(...listenerHosts(origin));
      access.startLocalControl(origin, []);
      await use({ origin, databasePath, developmentOrigins });
    } finally {
      try {
        await app.close();
      } finally {
        access.close();
        db.close();
        rmSync(directory, { recursive: true, force: true });
      }
    }
  },
  baseURL: async ({ vault }, use) => {
    await use(vault.origin);
  },
 request:async({playwright,baseURL},use)=>{
  const login=await playwright.request.newContext({baseURL});
  let api:Awaited<ReturnType<typeof playwright.request.newContext>>|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  try {
   const response=await login.post('/api/access/unlock',{headers:{origin:baseURL!},data:{pin:'123456'}});
   expect(response.status()).toBe(200);
   const {csrf,proof}=await response.json();
   api=await playwright.request.newContext({baseURL,storageState:await login.storageState(),extraHTTPHeaders:{origin:baseURL!,'x-app-csrf':csrf,'x-app-proof':proof}});
   const presence=()=>api!.post('/api/access/presence',{data:{tabId:'test-seeding',visible:true,activity:false}}).catch(()=>{});
   await presence();timer=setInterval(()=>void presence(),5000);
   await use(api);
  }finally{clearInterval(timer);await api?.dispose();await login.dispose();}
 },
});
