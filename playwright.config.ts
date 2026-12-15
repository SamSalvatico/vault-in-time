import { defineConfig } from "@playwright/test";

export default defineConfig({
  globalSetup: "./tests/browser/web-build.ts",
  testDir: "tests/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
});
