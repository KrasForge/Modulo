---
type: feature
title: "Mobile and desktop"
description: "The Android and Electron apps: sign-in, offline data, device features, builds and signed releases."
tags: ["android", "electron", "offline", "release"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-7e2feff63ac717cadd6c55fa
    resource: repo://.github/workflows/android-release.yml
  - id: openwiki-source-355d7b0497574ff2c6fad53f
    resource: repo://desktop/main.js
  - id: openwiki-source-b95080a737917f97f83deb19
    resource: repo://mobile/app/android/app/src/main/AndroidManifest.xml
  - id: openwiki-source-02c70fb061ca87d814a75ad7
    resource: repo://mobile/app/android/variables.gradle
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Mobile and desktop

Both apps contain the same frontend and all plugins as the browser.

## Android

`mobile/app` is a Capacitor project. It needs Android 8 (API 26) and a WebView of version 120 or newer.

- At the first start it asks for the address of your server. Only `https://` works.
- Sign-in opens in the browser and returns through `com.modulo:/oauth2redirect`. The sign-in provider must allow this address and the
  origin `https://localhost`.
- Edits are stored in SQLite before the app says "saved". Android's own backup is off for this data.
- **Uninstalling deletes edits that were not sent.** Synchronize first.

| Feature | Good to know |
| --- | --- |
| Share to Modulo | Up to 10 files of 25 MB each. The file is copied at once, and a failed upload can be repeated |
| Reminders | The next 45 days are planned on the phone, also after a restart. Without the right for exact alarms they can be minutes late |
| Files | Saved through the dialog of the system |

`mobile/android` is an older app that could never be built. It goes when a signed release has passed the upgrade test.

### Building and checking

```sh
npm --prefix mobile/app run build:debug       # needs JDK 21 and Android SDK 36
npm --prefix mobile/app run smoke:android     # on an emulator
```

| Command in `frontend/` | Checks |
| --- | --- |
| `npm run inventory:android:check` | The list of plugins in `evidence/android/` is current |
| `npm run phone:audit` | Layout at phone size |
| `npm run phone:parity` | Every view works, also with `phone:parity:no-storage` |
| `npm run phone:a11y` | Accessibility, WCAG 2.1 A and AA |
| `npm run phone:perf` | Time and memory limits. Does not fail CI yet |

### Signed release

The key exists once. Without it no update can be installed over the app. To set it up:

1. In GitHub, create the environment `android-release` with yourself as required reviewer and `main` as its only branch.
2. On a trusted machine, never in CI, run `mobile/app/scripts/create-signing-key.sh ~/modulo-signing --github OWNER/REPO`. It makes the
   key and fills the four `MODULO_ANDROID_*` secrets of the environment. It needs `keytool`, `openssl` and `gh`, and never replaces a key.
3. Keep two encrypted copies of that directory offline, then delete it.

For each release:

1. Run **Android release** with a `version_name` and a `version_code` that is higher than every earlier one. The environment
   `android-release` needs an approval and holds the key.
2. The workflow builds, signs, and tests the upgrade from the previous release with a waiting edit.
3. It makes a **draft** release. Check on a real phone: a fresh installation, an upgrade with a waiting edit, TalkBack, the largest font,
   sharing, a reminder after a restart, and the start time.
4. Publish the draft by hand.

To install, check the file first with `sha256sum -c SHA256SUMS` and `gh attestation verify modulo-<version>.apk --repo KrasForge/Modulo`. An update keeps all data. An older version
cannot be installed over a newer one.

The server must keep routes that an app uses for at least one more app release.

## Desktop

`desktop/` starts a small server on `127.0.0.1` that serves the frontend and passes `/api` and `/ws` to the backend.

```sh
npm run deploy:desktop       # builds, starts the backend and opens the app
npm test --prefix desktop
```

| Variable | Default |
| --- | --- |
| `MODULO_BACKEND_URL` | `http://localhost:8080` |
| `MODULO_APP_URL` | Not set. Opens a server directly |
| `MODULO_OIDC_ORIGIN` | `http://localhost:8180` |
| `MODULO_DESKTOP_PORT` | `3000`. Another port must be allowed at the sign-in provider and in CORS |

The page has no access to Node. What it needs from the system goes through `preload.cjs`. Add new functions there and never switch on
`nodeIntegration`.

## Conflicts and backup

If two devices change the same field, both values are kept and you choose. **Recovery → Full workspace backup** saves the data of all
plugins as one file, which can be restored on any device. Notes and attachments are in the backup of the server.
