import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  envDir: fileURLToPath(new URL('../../', import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../../dist/client/', import.meta.url)),
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: "react-runtime", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    fs: {
      allow: [
        './',
        '../../packages/data/src',
        '../../packages/domain/src',
        '../../packages/sync/src',
        '../../node_modules/.pnpm',
      ],
      deny: [
        // Vite replaces its default deny list when this option is set.
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc', '.yarnrc.yml', '**/.git/**',
        '*.{db,sqlite,sqlite3}{,-journal,-wal,-shm}', '**/*.access/**',
        '*.{jks,keystore}',
      ],
    },
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.PORT || 3000}`,
        // Keep the UI host so the API binds the session to the Vite origin.
        changeOrigin: false,
      },
    },
  },
});
