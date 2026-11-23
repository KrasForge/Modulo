// Trips decision tripwires whose condition is met (date, claim, feed item) and saves them.
import { useEffect } from 'react';
import type { LifeRecord } from '../lifeStore';
import { useLifeCollection } from '../useLifeCollection';
import { evaluateTripwires, parseTripwires } from '../decisionSupport';

type Values = Record<string, string>;
/** Trips tripwires whose condition is met and saves them, so tripped decisions come up for review. */
export function useTripwireSync(records: LifeRecord[], ready: boolean, save: (updates: Map<string, Values>) => void) {
  const [claims] = useLifeCollection('evidence-claims');
  const [sources] = useLifeCollection('evidence-library');
  const [feeds] = useLifeCollection('feeds-reading-inbox');
  const watching = records.filter((record) => record.status === 'Pending review' && parseTripwires(record).some((wire) => wire.state === 'watching'));
  const key = `${watching.map((record) => `${record.id}:${record.values.tripwires}`).join('|')}#${claims.records.length}:${feeds.records.length}:${sources.records.length}`;
  useEffect(() => {
    if (!ready || !watching.length) return;
    const updates = new Map<string, Values>();
    for (const record of watching) {
      const result = evaluateTripwires(record, { claims: claims.records, sources: sources.records, feeds: feeds.records });
      if (result.changed) updates.set(record.id, { tripwires: JSON.stringify(result.tripwires), tripped: 'yes' });
    }
    if (updates.size) save(updates);
    // Re-evaluate when tripwires, claims, sources or feeds change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key]);
}

