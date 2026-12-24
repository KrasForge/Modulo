import { mergeConfig, type Plugin } from 'vite';
import base from './vite.config';
import { signedInService } from './tests/fixtures/workspaceApi';

/** The app as it is shipped, but with somebody signed in. For tests that open hundreds of frames. */
const signedIn: Plugin = {
  name: 'modulo-signed-in', enforce: 'pre',
  load: (id) => (id.endsWith('/src/features/auth/authService.ts') ? signedInService('smoke-test-token') : undefined),
  // The Android app would ask the server it was connected to before. This build must never reach a real one.
  transform: (code, id) => {
    if (!id.endsWith('/src/main.tsx')) return undefined;
    const changed = code.replace(/\(await nativeStateCache\.server\(\)\)\.origin/, "'https://modulo.invalid'").replace('await serverSignIn(saved)', "{ issuer: 'https://modulo.invalid', clientId: 'test' }");
    if (changed.includes('serverSignIn(saved)') || !changed.includes('modulo.invalid')) throw new Error('src/main.tsx has changed: the test build would use a real server.');
    return changed;
  },
};
export default mergeConfig(base, { plugins: [signedIn], build: { outDir: 'dist-sweep', emptyOutDir: true } });
