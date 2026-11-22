// Pure helpers behind CollectionPresentationView.
import type { CollectionPresentation, LifePluginConfig } from './lifeConfigs';
import type { LifeRecord } from './lifeStore';

export function matchesQuery(record: LifeRecord, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return [record.title, record.category, ...record.tags, ...Object.values(record.values)]
    .some((value) => value.toLocaleLowerCase().includes(needle));
}

/** The byline fields joined by " · "; date fields show only their year. */
export function bylineOf(record: LifeRecord, config: LifePluginConfig & { presentation: CollectionPresentation }): string {
  return (config.presentation.byline ?? [])
    .map((key) => {
      const value = record.values[key]?.trim() ?? '';
      const field = config.fields.find((item) => item.key === key);
      return field?.type === 'date' ? value.slice(0, 4) : value.split('\n').join(', ');
    })
    .filter(Boolean)
    .join(' · ');
}

/** Completion of the `progress` pair in percent, or null when the target is missing. */
export function progressOf(record: LifeRecord, presentation: CollectionPresentation): { value: number; label: string } | null {
  if (!presentation.progress) return null;
  const [currentKey, targetKey] = presentation.progress;
  const current = Number(record.values[currentKey]); const target = Number(record.values[targetKey]);
  if (!Number.isFinite(target) || target <= 0) return null;
  const done = Number.isFinite(current) ? current : 0;
  return { value: Math.min(100, (done / target) * 100), label: `${done.toLocaleString()} / ${target.toLocaleString()}` };
}
