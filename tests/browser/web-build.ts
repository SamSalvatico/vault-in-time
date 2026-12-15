import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function browserUiDirectory() {
  const directory = process.env.FINANCIAL_LIFE_TEST_UI;
  if (!directory) throw new Error("Playwright has not built the browser test UI");
  return directory;
}

export default function buildBrowserUi() {
  const directory = mkdtempSync(join(tmpdir(), "financial-life-browser-ui-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  try {
    execFileSync("pnpm", ["build", "--outDir", directory], {
      env: { ...process.env, VITE_STALE_AFTER_DAYS: "3" },
      stdio: "inherit",
    });
  } catch (error) {
    cleanup();
    throw error;
  }
  process.env.FINANCIAL_LIFE_TEST_UI = directory;
  return cleanup;
}
