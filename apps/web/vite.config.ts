import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@hybrid/sim-core': fileURLToPath(new URL('../../packages/sim-core/src/index.ts', import.meta.url)) } },
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } } },
  build: { chunkSizeWarningLimit: 1500 },
});
