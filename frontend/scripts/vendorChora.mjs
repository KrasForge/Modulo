/**
 * Copies Chora's browser module into src/vendor/chora and pins every file:
 *   node scripts/vendorChora.mjs ../../Chora
 * Build web/chora.wasm in the checkout first (web/build.sh there). The unit test compares the digests.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = resolve(process.argv[2] ?? '');
const to = fileURLToPath(new URL('../src/vendor/chora', import.meta.url));
const git = (...args) => execFileSync('git', ['-C', from, ...args], { encoding: 'utf8' }).trim();
if (git('status', '--porcelain', '--', 'web', 'src', 'include')) throw new Error('The Chora checkout has changes that are not committed.');
mkdirSync(to, { recursive: true });
const files = ['chora.wasm', 'client.js', 'field-view.js', 'gl.js', 'graph-view.js', 'index.d.ts', 'index.js', 'kernel.js', 'sources.js', 'timeline-view.js', 'worker.js'];
const sha256 = {};
for (const file of files) {
  copyFileSync(join(from, 'web', file), join(to, file));
  sha256[file] = createHash('sha256').update(readFileSync(join(to, file))).digest('hex');
}
writeFileSync(join(to, 'pin.json'), `${JSON.stringify({ repository: 'KrasForge/Chora', commit: git('rev-parse', 'HEAD'), sha256 }, null, 2)}\n`);
