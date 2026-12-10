import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Frontend (SPA). The Worker (src/worker) serves /api/* and these static assets.
// During development, run `npm run dev:worker` (wrangler dev on :8787) and
// `npm run dev` (Vite on :5173); Vite proxies /api to the Worker.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
});
