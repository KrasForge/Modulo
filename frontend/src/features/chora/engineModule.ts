/**
 * Chora's worker fetches its module. The frames of plugins have no network, so the page sends the module in the first
 * message, and the worker gets it when it asks for it. This stands before the pinned worker, which stays as it was issued.
 */
self.addEventListener('message', (event: MessageEvent<{ module?: ArrayBuffer }>) => {
  const { module } = event.data;
  if (!module) return;
  event.stopImmediatePropagation();
  self.fetch = () => Promise.resolve(new Response(module, { headers: { 'Content-Type': 'application/wasm' } }));
});
export {};
