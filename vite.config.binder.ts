import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const ROOT = import.meta.dirname;

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "~": path.resolve(ROOT, "node_modules"),
      "@": path.resolve(ROOT, "src"),
    },
  },
  build: {
    outDir: path.resolve(ROOT, "dist"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
  },
});
