/**
 * The server's daily finance check. Reads the stored finance record on stdin and
 * prints the current alerts as JSON, using the same rules as Money → Review.
 * Only ids, severity and the text without amounts leave this program.
 *
 * Bundle: npx esbuild frontend/scripts/financeAlerts.ts --bundle --platform=node --format=cjs
 */
import { readFileSync } from 'node:fs';
import { financeAlerts } from '../src/features/workspace/financeAlerts';
import { isVaulted, parseFinanceStored } from '../src/features/workspace/financeVault';

const today = process.argv[2] ?? '';
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('usage: financeAlerts <today as YYYY-MM-DD>');
const stored = parseFinanceStored(JSON.parse(readFileSync(0, 'utf8')));
// An encrypted record can only be read in the browser, so there is nothing to check here.
const alerts = isVaulted(stored) ? [] : financeAlerts(stored, today, () => '').map(({ id, severity, push }) => ({ id, severity, push }));
process.stdout.write(`${JSON.stringify({ encrypted: isVaulted(stored), alerts })}\n`);
