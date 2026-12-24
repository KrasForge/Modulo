import { useEffect, useState } from 'react';
import { dossiersApi, newestOf } from '../dossiers/dossiersApi';
import { passageText, sectionsOf } from '../dossiers/passages';
import type { LifeRecord } from '../lifeStore';
import type { DrillSource } from './drillSources';

const SOURCE = /^dossier:([0-9a-f]{64}):([\s\S]+)$/;
export const dossierPath = (sha256: string, passage: string): string => `/app/dossiers?dossier=${sha256}&passage=${encodeURIComponent(passage)}`;

/** The passage of a dossier in its newest version. The document itself never changes; a newer one may say something else. */
export async function dossierSource(card: LifeRecord): Promise<DrillSource | null> {
  const [, sha256, id] = SOURCE.exec(card.values.source ?? '') ?? [];
  if (!sha256) return null;
  const { items } = await dossiersApi.list();
  const { dossierKind: kind = '', dossierSeries: series = '', dossierTitle: label = 'Dossier', passageText: kept } = card.values;
  const own = items.find((one) => one.sha256 === sha256), newest = newestOf(items, kind, series);
  if (!newest) return { label, path: null, state: 'gone' };
  const found = sectionsOf(newest.kind, await dossiersApi.body(newest.sha256)).flatMap((section) => section.passages).find((one) => one.id === id);
  if (!found) return { label, path: own ? dossierPath(sha256, id) : null, state: 'changed' };
  const now = passageText(found);
  return { label: newest.title, path: dossierPath(newest.sha256, id), state: now === kept ? 'same' : 'changed', ...(now === kept ? {} : { now }) };
}

export function useDossierSource(card: LifeRecord | undefined): DrillSource | null {
  const [found, setFound] = useState<{ card: LifeRecord; source: DrillSource | null } | null>(null);
  useEffect(() => {
    if (!card || !SOURCE.test(card.values.source ?? '')) return;
    let current = true;
    const show = (source: DrillSource | null) => { if (current) setFound({ card, source }); };
    dossierSource(card).then(show, () => show({ label: card.values.dossierTitle || 'Dossier', path: null, state: 'unknown' }));
    return () => { current = false; };
  }, [card]);
  return card && found?.card === card ? found.source : null;
}
