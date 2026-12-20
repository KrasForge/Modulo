// sockjs-client references the Node global `global`, which Vite does not define in the browser.
// Loaded before any module so the WebSocket/collab clients work; a file, so the CSP needs no inline script.
window.global = window;
