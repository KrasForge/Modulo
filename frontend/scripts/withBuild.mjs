/**
 * Runs a phone check against the app as it is shipped, with somebody signed in (vite.sweep.config.ts):
 *   node scripts/withBuild.mjs scripts/phonePerf.mjs
 * The script receives the server's base URL as its first argument. With SWEEP_BUILT=1 the build in dist-sweep is
 * used as it is. Plugins run in frames, and loading hundreds of single modules for each of them would take the dev
 * server several seconds.
 */
import { spawn } from 'node:child_process';

const PORT = Number(process.env.PHONE_PORT || 5189);
const BASE = `http://127.0.0.1:${PORT}`;
const [script, ...args] = process.argv.slice(2);
const run = (command, ...words) => new Promise(resolve => spawn(command, words, { stdio: 'inherit' }).on('exit', status => resolve(status ?? 1)));

if (process.env.SWEEP_BUILT !== '1' && await run('npx', 'vite', 'build', '-c', 'vite.sweep.config.ts', '--logLevel', 'error') !== 0) process.exit(1);
const server = spawn('npx', ['vite', 'preview', '-c', 'vite.sweep.config.ts', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
process.on('exit', () => { if (!server.killed) server.kill(); });

let up = false;
for (let attempt = 0; attempt < 120 && !up; attempt += 1) {
  try { up = (await fetch(BASE)).ok; } catch { /* not up yet */ }
  if (!up) await new Promise(resolve => setTimeout(resolve, 500));
}
if (!up) { console.error('The server did not start.'); process.exit(1); }
const code = await run('node', script, BASE, ...args);
server.kill();
process.exit(code);
