import { fileURLToPath } from "node:url";
import { build } from "vite";

const outDir = process.argv[2];
if (!outDir) throw new Error("An Android asset output directory is required");

await build({
  root: fileURLToPath(new URL("../src/sync/pairing-webview/", import.meta.url)),
  base: "./",
  configFile: false,
  define: { PAIRING_CHECKS: JSON.stringify(process.env.FL_NATIVE_CHECKS === "1") },
  build: {
    outDir,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    rolldownOptions: {
      output: { entryFileNames: "pairing.js", assetFileNames: "[name][extname]" },
    },
  },
});
