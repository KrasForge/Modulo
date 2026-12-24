/**
 * Phone layout gate (#490): runs the phone harness in strict mode at the
 * default text size and at Android's largest system font scale. Fails on
 * horizontal overflow, a target under 48 px or a page error on any audited screen.
 *   npm run phone:audit
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [BASE = 'http://127.0.0.1:5188'] = process.argv.slice(2);
const ROUTES = [
  '/app/dashboard:dashboard', '/app/notes:notes', '/app/notes!Reading list:note', '/app/notes?show=canvas:graph',
  '/app/canvas:canvas', '/app/tags:tags', '/app/calendar:calendar', '/app/marketplace:marketplace',
  '/app/recovery:recovery', '/app/triage:triage', '/app/dashboard!@Capture:capture', '/app/approvals:decisions',
  '/app/contexts:contexts', '/app/dashboard!@Work & Missions:work', '/app/life:life', '/app/media:media',
];

/** A small phone, the most common width, and a Pixel. */
const SIZES = ['320x640', '360x740', '412x883'];

function run(scale, size) {
  const out = mkdtempSync(join(tmpdir(), `phone-audit-${scale}-`));
  return new Promise(resolve => {
    spawn('node', ['scripts/phoneShots.mjs', BASE, out, ...ROUTES], {
      stdio: 'inherit', env: { ...process.env, PHONE_STRICT: '1', PHONE_FONT_SCALE: String(scale), PHONE_SIZE: size },
    }).on('exit', code => resolve(code ?? 1));
  });
}

let failed = false;
for (const size of SIZES) for (const scale of [1, 2]) {
  console.log(`\n== ${size}, font scale ${scale} ==`);
  if (await run(scale, size) !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
