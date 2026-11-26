import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "build/chrome/dist",
    emptyOutDir: true,
    lib: {
      entry: "local-engine.js",
      formats: ["es"],
      fileName: () => "local-engine.js",
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
