import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Keep Vite's dynamic-import preload helper in the core vendor chunk so
          // Rollup never hoists it into the lazy-only `pdf` chunk.
          if (id.includes("vite/preload-helper")) {
            return "react-vendor";
          }

          if (!id.includes("node_modules")) return undefined;

          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/react-router-dom/") ||
            id.includes("/node_modules/react-router/") ||
            id.includes("/node_modules/@remix-run/") ||
            id.includes("/node_modules/scheduler/")
          ) {
            return "react-vendor";
          }

          if (id.includes("/node_modules/lucide-react/")) {
            return "icons";
          }

          if (id.includes("/node_modules/jspdf/")) {
            return "pdf";
          }

          if (id.includes("/node_modules/html2canvas/")) {
            return "pdf-canvas";
          }

          return undefined;
        },
      },
    },
  },
});
