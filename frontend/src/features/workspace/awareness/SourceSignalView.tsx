// Source signal: per feed and newsletter, how many items arrived and how many you acted on. Sources you
// never act on are candidates to unsubscribe; high-signal ones deserve a watchlist.
import { Activity } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Progress, cn } from '@/ui';
import { ToolEmpty, ToolPage } from '../workspaceTools/ToolPage';
import { useLifeCollections } from '../useLifeCollection';
import { useHandoffs } from '../useHandoffs';
import { useNewsletterStore } from './useNewsletterStore';
import { sourceScores } from '../batchFourInsights';

export function SourceSignalView() {
  const collections = useLifeCollections(['feeds-reading-inbox', 'bookmark-read-later']);
  const newsletters = useNewsletterStore();
  const { handoffs } = useHandoffs();
  const scores = sourceScores({ feeds: collections['feeds-reading-inbox']?.records ?? [], bookmarks: collections['bookmark-read-later']?.records ?? [], newsletters: newsletters.value.items, handoffs });
  const quiet = scores.filter((score) => score.hint?.startsWith('Nothing')).length;
  return <ToolPage title="Source signal" icon={Activity}
    description={scores.length ? `${scores.length} sources · ${quiet} you never act on` : 'How much of each feed and newsletter you act on'}>
    {!scores.length ? <ToolEmpty icon={Activity} title="No sources yet">Subscribe to feeds or forward newsletters; their signal shows here once items arrive.</ToolEmpty> :
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Source</th><th className="px-3 py-2 font-medium">Items</th><th className="px-3 py-2 font-medium">Acted on</th><th className="w-48 px-3 py-2 font-medium">Signal</th><th className="px-3 py-2 font-medium" /></tr></thead>
          <tbody className="divide-y divide-border">{scores.map((score) => <tr key={score.key}>
            <td className="px-3 py-2"><p className="font-medium">{score.label}</p><p className="text-xxs text-muted-foreground">{score.kind}{score.lastAt ? ` · last ${new Date(score.lastAt).toLocaleDateString()}` : ''}</p></td>
            <td className="px-3 py-2 tabular-nums">{score.seen}</td>
            <td className="px-3 py-2 tabular-nums">{score.acted}</td>
            <td className="px-3 py-2"><div className="flex items-center gap-2"><Progress value={score.rate * 100} className="h-1.5" aria-label={`${Math.round(score.rate * 100)}% acted on`} /><span className="w-9 text-right text-xs tabular-nums">{Math.round(score.rate * 100)}%</span></div></td>
            <td className={cn('px-3 py-2 text-xs', score.hint?.startsWith('Nothing') ? 'text-warning' : 'text-success')}>{score.hint && <Link className="hover:underline" to={score.hint.startsWith('Nothing') ? `/app/${score.kind === 'Feed' ? 'feeds-reading-inbox' : 'newsletter-inbox'}` : '/app/topic-watchlists'}>{score.hint}</Link>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    <p className="mt-3 text-xs text-muted-foreground">Acted on: saved, bookmarked, or handed to Exploration, Deep Research or Problem-Solving (and not dropped later).</p>
  </ToolPage>;
}
