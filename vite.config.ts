import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
    // Rapier compat inlines its WASM as base64, which inflates the JS chunk.
    // Review the warning budget in docs/PERFORMANCE.md when assets grow.
    chunkSizeWarningLimit: 2500,
  },
  server: {
    port: 5173,
  },
});
