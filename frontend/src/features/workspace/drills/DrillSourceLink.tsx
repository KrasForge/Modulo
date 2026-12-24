import { useNavigate } from 'react-router-dom';
import { Badge, Button } from '@/ui';
import type { LifeRecord } from '../lifeStore';
import { rebind, type DrillSource } from './drillSources';

/** The way back to the exact passage, and a mark when it says something else than when the card was made. */
export function DrillSourceLink({ card, source, onUpdate }: { card: LifeRecord; source: DrillSource | null; onUpdate: (card: LifeRecord) => void }) {
  const navigate = useNavigate();
  if (!source) return null;
  return <div className="w-full space-y-2 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      {source.path ? <Button variant="link" size="sm" className="h-auto max-w-full whitespace-normal text-left coarse:min-h-12" onClick={() => navigate(source.path!)}>Open source: {source.label}</Button>
        : <span className="text-xs text-muted-foreground">Source: {source.label}</span>}
      {source.state === 'changed' && <Badge variant="warning">Source changed</Badge>}
      {source.state === 'gone' && <Badge variant="warning">Source is gone</Badge>}
    </div>
    {source.state === 'changed' && source.now !== undefined && <details className="rounded border border-warning/50 bg-warning/10 px-3 py-2 text-xs">
      <summary className="cursor-pointer coarse:min-h-12">What it says now</summary>
      <p className="my-2 whitespace-pre-wrap">{source.now}</p>
      <Button size="sm" variant="outline" className="coarse:min-h-12" onClick={() => onUpdate(rebind(card, source))}>Learn this instead</Button>
    </details>}
  </div>;
}
