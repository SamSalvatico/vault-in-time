import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("the web and guide stylesheet matches the shared Signal tokens", () => {
  execFileSync(process.execPath, ["scripts/generate-signal-css.mjs", "--check"]);
});
