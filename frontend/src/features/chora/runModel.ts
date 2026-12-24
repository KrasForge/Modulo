import { fromRun, type Outcome, type RunAbout, type Timeline } from '@/vendor/chora';
import { simulator } from './simulator';

const MOST_TICKS = 200_000;
const MOST_LINES = 6;

export interface FinishedRun { about: RunAbout; outcome: Outcome; digest: string; timeline: Timeline }

/** Runs a model in the browser. The engine is the one that made the receipts, so the digests can be compared. */
export async function runModel(model: object, options: { seed?: number; parameters?: Record<string, number>; until?: number }): Promise<FinishedRun> {
  const { client } = await simulator();
  const run = await client.openRun(model, { seed: options.seed, parameters: options.parameters });
  try {
    const about = await client.about(run);
    const outcome = await client.go(run, Math.min(options.until ?? about.ticks, MOST_TICKS));
    const digest = await client.digest(run);
    const first = await client.oldest(run);
    const values: Record<string, Float64Array> = {};
    for (const quantity of about.quantities.filter((q) => q.count === 1 && q.what !== 'shock').slice(0, MOST_LINES)) values[quantity.name] = await client.past(run, quantity.name);
    // Models with many actors: the first of them, by name and number.
    if (!Object.keys(values).length && about.quantities.length) {
      const { name, count } = about.quantities[0];
      for (let i = 0; i < Math.min(count, MOST_LINES); i += 1) values[`${name}[${i}]`] = await client.past(run, name, i);
    }
    return { about, outcome, digest, timeline: fromRun(about, values, { first, outcome }) };
  } finally {
    void client.closeRun(run);
  }
}
