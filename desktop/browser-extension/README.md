# Modulo capture (browser extension)

A small Manifest V3 extension for Firefox and Chromium that feeds Modulo's **Knowledge flow**. It is the
browser's way into Awareness and Exploration:

| Action | Knowledge flow | What happens in Modulo |
| --- | --- | --- |
| Flag for Exploration | Awareness → Exploration | Queued for your next Exploration session; nothing opens now |
| Add to trail | Awareness → Exploration | Added to the running Exploration session's trail (flagged when none runs) |
| Research this (+ question) | Awareness → Deep Research | Incoming for Deep Research and filed in Sources; Verify the claim, Find the original, Find related work, Find counterarguments and Explain it travel as the research question |
| This is a problem | Awareness → Problem-Solving | Incoming for Problem-Solving |
| Read later | — | Filed in Bookmarks & Read Later |
| Save source | — | Filed in Sources & Citations |

The context menu (**Modulo ▸ …**) works on pages, selections and links; the popup can also send several
selected tabs at once. The badge shows how many items are flagged for Exploration, or the minutes left
while an Exploration session runs.

## Connect

1. In Modulo open **Knowledge → Awareness → Browser extension** and download the extension (or use this
   folder).
2. Firefox: `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → `manifest.json`.
   Chromium: extensions page → developer mode → *Load unpacked* → this folder.
   Firefox removes a temporary add-on when it closes. Fedora's Firefox also accepts the unsigned extension
   permanently from its system folder (repeat after each update, then restart Firefox):

   ```sh
   sudo install -m 644 modulo-capture.zip \
     "/usr/lib64/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/modulo-capture@ikey168.github.io.xpi"
   ```

3. In Modulo choose **Create pairing code** and paste it into the extension popup.

The pairing code holds Modulo's address, a **workload token** limited to the `knowledge-flow` state
namespace (read and write, 90 days) and a one-hour **grant** the extension renews itself; after sleep it can
still renew a grant that expired within 30 days. Revoke a browser in Modulo at any time; the extension then
stops working until paired again. Plain HTTP is accepted only for `localhost`, `*.localhost` and the
ZeroTier `*.zt` network; anything else needs HTTPS.

## Privacy

- Nothing is read until you act; the `activeTab` permission avoids a permanent read-all-sites permission.
- Only the **title, address and the text you selected** are sent, never the page itself. Noesis fetches a
  page on its own when research needs it.
- Private windows, browser-internal pages, `file:` URLs and URLs with credentials are refused; the extension
  is disabled in private windows.
- Requests omit cookies and referrers. The tokens stay in extension storage and are never exposed to pages.
- Offline, up to 50 captures wait in a local queue and retry with back-off; nothing is sent twice.

## Develop

`npm test` in `desktop/` runs `flow-capture.test.mjs`. `npm run package:browser-extension` writes
`frontend/public/downloads/modulo-capture.zip`, which Modulo serves from the Browser extension page.

## Branching the Exploration trail

While an Exploration runs in Modulo, the popup shows its trail. Choose the page that new pages branch from (“Add to trail” in the popup and the context menu both use it); Modulo records the link in Noesis so the trail map shows which page led to which. “A new starting point” adds pages without a parent.
