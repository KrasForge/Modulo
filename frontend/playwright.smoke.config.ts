import { defineConfig, devices } from '@playwright/test';

const chrome = devices['Desktop Chrome'];
/** The app as it is shipped, with somebody signed in (vite.sweep.config.ts), and the dev server for tests of single modules. */
const BUILD = 'http://127.0.0.1:5188', MODULES = 'http://127.0.0.1:5187';
const ofModules = /offline-note-cache\.spec\.ts/;

export default defineConfig({
  testDir: './tests',
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { trace: 'retain-on-failure', launchOptions: { args: ['--enable-unsafe-swiftshader'], executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } },
  projects: [
    { name: 'smoke', testMatch: 'smoke/*.spec.ts', testIgnore: ofModules, use: { ...chrome, baseURL: BUILD } },
    { name: 'modules', testMatch: ofModules, use: { ...chrome, baseURL: MODULES } },
    // Every view of every plugin in its frame, and what a frame cannot do. A trace would wait for frames that hang on purpose.
    { name: 'plugins', testMatch: 'sweep/*.spec.ts', use: { ...chrome, baseURL: BUILD, trace: 'off' } },
  ],
  webServer: [
    { command: `${process.env.SWEEP_BUILT === '1' ? '' : 'npx vite build -c vite.sweep.config.ts --logLevel error && '}npx vite preview -c vite.sweep.config.ts --host 127.0.0.1 --port 5188 --strictPort`, url: BUILD, timeout: 300_000, reuseExistingServer: false },
    { command: 'npm run dev -- --host 127.0.0.1 --port 5187 --strictPort', url: MODULES, reuseExistingServer: false, env: { VITE_DEV_BYPASS_AUTH: 'true' } },
  ],
});
