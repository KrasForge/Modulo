import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// The dev server injects an inline React refresh preamble; allow inline scripts there only.
const devInlineScripts: Plugin = {
  name: 'modulo-dev-inline-scripts',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("script-src 'self' ", "script-src 'self' 'unsafe-inline' "),
};

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), devInlineScripts],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      '@components': resolve(__dirname, './src/components'),
      '@features': resolve(__dirname, './src/features'),
      '@store': resolve(__dirname, './src/store'),
      '@modulo/core': resolve(__dirname, './src/core/index.ts'),
      'node-fetch': resolve(__dirname, './src/vendor/nodeFetchBrowser.ts'),
    },
  },
  server: {
    port: 3000,
    proxy: {
      // Point at a deployed backend (e.g. the Oracle host) with
      // VITE_API_PROXY_TARGET=https://… npm run dev
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
        secure: false,
      }
    }
  }
});
