import { boot, connect } from './connect';

async function start() {
  await connect();
  if (!boot.images) {
    // A second policy can only make the first one stricter. It must stand before any code of the plugin is loaded.
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "img-src 'self' data: blob:; media-src 'self' data: blob:";
    document.head.append(policy);
  }
  // Capacitor asks for this name when it is loaded. The native side itself cannot be reached from a frame.
  if (boot.platform === 'android') Object.assign(window, { CapacitorCustomPlatform: { name: 'android', plugins: {} } });
  (await import('./services')).installServices();
  // Everything else is loaded afterwards, so that it finds the services of the frame.
  await (await import('./app')).run();
}

void start().catch((error: unknown) => {
  console.error('[plugins] A frame could not start:', error);
  document.getElementById('root')!.textContent = `This plugin could not start: ${error instanceof Error ? error.message : String(error)}`;
});
