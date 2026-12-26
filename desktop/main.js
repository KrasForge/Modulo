'use strict';

/**
 * Electron main process for the Modulo desktop shell.
 *
 * Two modes:
 *  - dev  (`electron . --dev` or ELECTRON_START_URL set): loads the Vite dev
 *    server, which already proxies /api and /ws to the backend.
 *  - prod (default): starts the embedded static+proxy server from serve.js
 *    over the built frontend and loads it at http://localhost:3000 — the
 *    same origin as the Vite dev server, which the local sign-in
 *    provider (dev/dex/config.yaml) and the backend CORS allowlist already
 *    trust, so OIDC login and API mutations work with no server-side
 *    configuration. Overriding MODULO_DESKTOP_PORT changes the origin and
 *    then requires registering it in both places.
 *
 * Environment variables:
 *  - ELECTRON_START_URL    dev-server URL (implies dev mode)
 *  - MODULO_BACKEND_URL    backend origin, default http://localhost:8080
 *  - MODULO_OIDC_ORIGIN    sign-in provider allowed for in-window
 *                          navigation, default http://localhost:8180
 *  - MODULO_DESKTOP_PORT   port of the embedded server, default 3000
 *  - MODULO_DIST_DIR       another frontend build, only from a checkout
 *  - MODULO_SMOKE_TEST     path to write a screenshot to, then exit
 *                          (used by automated verification)
 */

const path = require('path');
const { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, shell } = require('electron');
const { createAppServer } = require('./serve');
const { registerNativeServices } = require('./native-services');

const DEV_MODE = process.argv.includes('--dev') || !!process.env.ELECTRON_START_URL;
const DEV_URL = process.env.ELECTRON_START_URL || 'http://localhost:3000';
// Remote mode: a deployed Modulo origin that serves the frontend and /api,
// /auth, /ws same-origin behind one HTTPS host (e.g. the Oracle deployment).
// When set, the shell loads it directly and needs no local server/proxy.
const APP_URL = process.env.MODULO_APP_URL || '';
const BACKEND_URL = process.env.MODULO_BACKEND_URL || 'http://localhost:8080';
const OIDC_ORIGIN = process.env.MODULO_OIDC_ORIGIN || 'http://localhost:8180';
const DESKTOP_PORT = Number(process.env.MODULO_DESKTOP_PORT || 3000);
const SMOKE_TEST_PATH = process.env.MODULO_SMOKE_TEST || '';

// A process for every frame of a plugin (docs/architecture/decisions.md, 0014): one that hangs, crashes or fills its
// memory takes neither Modulo nor another plugin with it.
app.commandLine.appendSwitch('enable-features', 'IsolateSandboxedIframes:grouping/per-document');
app.commandLine.appendSwitch('site-per-process');

let mainWindow = null;
let appServer = null;
let tray = null;
let quitting = false;

// When packaged, electron-builder copies the frontend build into
// resources/app-dist (see "extraResources" in package.json). In a repo
// checkout we use frontend/dist directly.
function distDir() {
  // For tests, as in serve.js.
  if (!app.isPackaged && process.env.MODULO_DIST_DIR) return process.env.MODULO_DIST_DIR;
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app-dist')
    : path.join(__dirname, '..', 'frontend', 'dist');
}

// Memoized so re-creating the window (macOS dock activate) doesn't try to
// start a second server on the same port.
let startUrlPromise = null;
function resolveStartUrl() {
  if (!startUrlPromise) {
    startUrlPromise = (async () => {
      if (DEV_MODE) return DEV_URL;
      // Remote mode: load the deployed origin directly. Its sign-in provider
      // and backend CORS already trust this origin,
      // so OIDC login and API calls work with no local proxy.
      if (APP_URL) {
        console.log(`Modulo desktop loading remote deployment at ${APP_URL}`);
        return APP_URL;
      }
      appServer = await createAppServer({
        distDir: distDir(),
        backendUrl: BACKEND_URL,
        port: DESKTOP_PORT,
      });
      // Load via the `localhost` hostname, not 127.0.0.1: the origin string
      // must match what the sign-in provider and the backend CORS allowlist
      // contain (http://localhost:3000). The server binds 127.0.0.1;
      // Chromium resolves localhost to the loopback itself.
      const url = `http://localhost:${appServer.port}`;
      console.log(`Modulo desktop ready at ${url} (backend: ${BACKEND_URL})`);
      return url;
    })();
  }
  return startUrlPromise;
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

async function createWindow() {
  const startUrl = await resolveStartUrl();

  // Origins the window itself may navigate to: the app and the sign-in provider (the
  // OIDC login flow leaves the SPA and comes back via /auth/callback).
  const trustedOrigins = new Set(
    [startUrl, OIDC_ORIGIN].map(originOf).filter(Boolean)
  );

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Modulo',
    backgroundColor: '#151414', // matches the pre-React splash in index.html
    frame: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const emitWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('desktop:window:state', {
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen(),
    });
  };
  mainWindow.on('maximize', emitWindowState);
  mainWindow.on('unmaximize', emitWindowState);
  mainWindow.on('enter-full-screen', emitWindowState);
  mainWindow.on('leave-full-screen', emitWindowState);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.on('close', (event) => {
    if (quitting || SMOKE_TEST_PATH) return;
    if (!tray) { quitting = true; app.quit(); return; }
    event.preventDefault();
    mainWindow.hide();
  });

  // Everything outside the app and the provider opens in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (trustedOrigins.has(originOf(url))) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!trustedOrigins.has(originOf(url))) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  if (SMOKE_TEST_PATH) {
    wireSmokeTest(mainWindow, SMOKE_TEST_PATH);
  }

  await mainWindow.loadURL(startUrl);
}

// Automated-verification hook: render the app, screenshot it, exit. Exits
// non-zero if the page fails to load so scripts can assert on it.
function wireSmokeTest(win, screenshotPath) {
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`Smoke test: failed to load ${url}: ${desc} (${code})`);
    app.exit(1);
  });
  win.webContents.on('did-finish-load', () => {
    // Give React a moment to replace the splash screen before capturing.
    setTimeout(async () => {
      try {
        const image = await win.webContents.capturePage();
        require('fs').writeFileSync(screenshotPath, image.toPNG());
        console.log(`Smoke test: screenshot written to ${screenshotPath}`);
        app.exit(0);
      } catch (err) {
        console.error(`Smoke test: ${err.message}`);
        app.exit(1);
      }
    }, 3000);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerNativeServices({ app, getWindow: () => mainWindow });
    ipcMain.handle('desktop:window:minimize', () => {
      mainWindow?.minimize();
    });
    ipcMain.handle('desktop:window:toggle-maximize', () => {
      if (!mainWindow) return false;
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
      return mainWindow.isMaximized();
    });
    ipcMain.handle('desktop:window:close', () => {
      mainWindow?.close();
    });
    ipcMain.handle('desktop:window:is-maximized', () => mainWindow?.isMaximized() ?? false);
    const icon = nativeImage.createFromPath(path.join(distDir(), 'favicon.svg'));
    if (!icon.isEmpty()) {
      tray = new Tray(icon.resize({ width: 18, height: 18 }));
      tray.setToolTip('Modulo');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Open Modulo', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } else void createWindow(); } },
        { type: 'separator' },
        { label: 'Quit', click: () => { quitting = true; app.quit(); } },
      ]));
      tray.on('double-click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
    }
    return createWindow().catch((err) => {
      console.error(err.message);
      app.exit(1);
    });
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch((err) => console.error(err.message));
    }
  });

  // Keep the main process alive for scheduled reminders and file watching.
  // The tray menu provides an explicit Quit action on every platform.
  app.on('window-all-closed', () => { if (!tray) app.quit(); });

  app.on('quit', () => {
    quitting = true;
    if (tray) tray.destroy();
    if (appServer) appServer.close();
  });
}
