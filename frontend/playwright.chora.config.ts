import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', testMatch: 'chora-canvas.spec.ts', workers: 2, fullyParallel: true, reporter: 'list', timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:5191', browserName: 'chromium',
    // Machines without a graphics card draw with SwiftShader. CHROMIUM names another browser.
    launchOptions: { args: ['--enable-unsafe-swiftshader'], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) },
  },
  webServer: { command: 'npx vite --host 127.0.0.1 --port 5191 --strictPort', url: 'http://127.0.0.1:5191', reuseExistingServer: false },
});
