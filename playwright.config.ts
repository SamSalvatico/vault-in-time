import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const database=process.env.FINANCIAL_LIFE_TEST_DB??=join(mkdtempSync(join(tmpdir(), "financial-life-browser-")),"test.sqlite");
const vitePort = Number(process.env.FINANCIAL_LIFE_TEST_VITE_PORT ?? 5173);
if (!Number.isInteger(vitePort) || vitePort < 1 || vitePort > 65535) throw new Error("Invalid browser test Vite port");
const viteOrigin = `http://127.0.0.1:${vitePort}`;
export default defineConfig({
  globalSetup: "./tests/browser/access-global-setup.ts",
  testDir: "tests/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:3100",
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
  webServer: [{
    command: `pnpm build && node tests/helpers/start-test-api.ts ${viteOrigin}`,
    url: "http://127.0.0.1:3100/api/health",
    reuseExistingServer: false,
    env: { PORT: "3100", FINANCIAL_LIFE_DB: database, FINANCIAL_LIFE_DEV: "1", VITE_STALE_AFTER_DAYS: "3" },
    timeout: 30000,
  }, {
    command: `pnpm --filter @financial-life/web dev --port ${vitePort}`,
    url: viteOrigin,
    reuseExistingServer: false,
    env: { PORT: "3100" },
  }],
});
