import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import path from 'path';

const proxyTarget = process.env.VITE_PROXY_TARGET || 'http://localhost:3001';

export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    nodePolyfills({
      globals: {
        process: true,
        Buffer: true,
        global: true,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      webtorrent: path.resolve(__dirname, 'node_modules/webtorrent/dist/webtorrent.min.js'),
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
      '/cover-art': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  },
  optimizeDeps: {
    exclude: ['webtorrent'],
    // @music-p2p/shared is CommonJS (dist/index.js). Pre-bundle it so the
    // browser receives ESM with real named exports (findFileIndex) instead of
    // the raw CJS file, which the native ESM loader cannot resolve.
    include: ['@music-p2p/shared'],
  },
});
