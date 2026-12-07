import { readFileSync, writeFileSync } from "node:fs";

const tokenFile = new URL("../packages/design/tokens.json", import.meta.url);
const cssFile = new URL("../packages/design/signal.css", import.meta.url);
const tokens = JSON.parse(readFileSync(tokenFile, "utf8"));

function properties(prefix, values) {
  return Object.entries(values).flatMap(([key, value]) => {
    const property = `${prefix}-${key}`;
    return typeof value === "object" ? properties(property, value) : [`  ${property}: ${value};`];
  });
}

const css = `/* Generated from tokens.json. Run node scripts/generate-signal-css.mjs to update. */\n:root {\n${properties("--signal", tokens).join("\n")}\n}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(cssFile, "utf8") !== css) {
    process.stderr.write("Signal CSS is out of sync. Run node scripts/generate-signal-css.mjs.\n");
    process.exitCode = 1;
  }
} else {
  writeFileSync(cssFile, css);
}
