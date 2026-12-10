import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { headersFileContent } from "./src/shared/security-headers";

/** Emits dist/client/_headers so Workers Static Assets serves the SPA with the security headers. */
function securityHeadersFile(): Plugin {
  return {
    name: "radar-ticos-security-headers",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "_headers", source: headersFileContent() });
    },
  };
}

// Frontend (SPA). The Worker (src/worker) serves /api/* and these static assets.
// During development, run `npm run dev:worker` (wrangler dev on :8787) and
// `npm run dev` (Vite on :5173); Vite proxies /api to the Worker.
export default defineConfig({
  plugins: [react(), tailwindcss(), securityHeadersFile()],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    // Never inline fonts as data: URIs — the CSP allows fonts only from 'self'.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
});
