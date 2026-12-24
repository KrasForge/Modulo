import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// The dev server injects an inline React refresh preamble; allow inline scripts there only.
const devInlineScripts: Plugin = {
  name: 'modulo-dev-inline-scripts',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("script-src 'self';", "script-src 'self' 'unsafe-inline';"),
};

const allowScripts: Connect.NextHandleFunction = (request, response, next) => {
  if (!request.url?.startsWith('/api')) response.setHeader('Access-Control-Allow-Origin', '*');
  if (request.url?.startsWith('/plugin-frame.html')) response.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-downloads allow-modals');
  next();
};

// Frames of plugins have no origin (docs/architecture/decisions.md, 0014), and a browser loads modules for them only
// with this header. It stands on the files of the app alone, never on answers of the server.
const framesMayLoadScripts: Plugin = {
  name: 'modulo-plugin-frames',
  configureServer: (server) => { server.middlewares.use(allowScripts); },
  configurePreviewServer: (server) => { server.middlewares.use(allowScripts); },
};

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), devInlineScripts, framesMayLoadScripts],
  build: { rollupOptions: { input: { main: resolve(__dirname, 'index.html'), pluginFrame: resolve(__dirname, 'plugin-frame.html') } } },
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
    cors: false,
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
