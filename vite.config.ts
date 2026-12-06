import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The dev server runs inside src/server/index.ts (Vite middleware mode),
// so the web app and the API share a single port and a single process.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  appType: "spa",
  server: {
    middlewareMode: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
