import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HeartPulse, Loader2, Unlink } from 'lucide-react';
import { Button } from '@/ui';
import { checkWatchesOnServer } from '@/platform';
import type { WorkspaceViewProps } from '../plugins/types';
import { useLifeCollections } from '../useLifeCollection';
import { linkTargets, workspaceHealth } from '../workspaceHealth';
import { ToolPage } from './ToolPage';

const SHOWN = 15;

/** Maintenance: what is quietly rotting in the workspace, each item one click from its fix. */
export default function HealthView({ data, onOpenNote }: WorkspaceViewProps) {
  const collections = useLifeCollections(['evidence-library', 'evidence-claims', 'bookmark-read-later']);
  const sources = useMemo(() => collections['evidence-library']?.records ?? [], [collections]);
  const claims = useMemo(() => collections['evidence-claims']?.records ?? [], [collections]);
  const bookmarks = collections['bookmark-read-later']?.records ?? [];
  const report = useMemo(() => workspaceHealth(data.notes, data.links, data.tags, sources, claims), [data.notes, data.links, data.tags, sources, claims]);
  const [dead, setDead] = useState<{ title: string; url: string; collection: string; reason: string }[]>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const targets = linkTargets(bookmarks, sources);

  const checkLinks = async () => {
    setChecking(true); setError('');
    try {
      const results = await checkWatchesOnServer(targets.map((item) => ({ id: item.id, url: item.url })));
      setDead(results.filter((result) => result.status === 'Failed').map((result) => {
        const target = targets.find((item) => item.id === result.id)!;
        return { title: target.title, url: target.url, collection: target.collection, reason: result.error || 'Unreachable' };
      }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setChecking(false); }
  };
  const noteButton = (id: number, label: ReactNode) => <button type="button" className="text-left text-sm hover:text-primary hover:underline" onClick={() => onOpenNote(id)}>{label}</button>;
  const issues = report.brokenLinks.length + report.orphans.length + report.empty.length + report.duplicates.length + report.unusedTags.length + report.uncitableSources.length + report.unsupportedClaims.length + (dead?.length ?? 0);

  return <ToolPage title="Workspace Health" icon={HeartPulse} wide
    description={data.loading ? 'Reading the workspace…' : issues ? `${issues} things to tidy · ${data.notes.length} notes checked` : `All clear · ${data.notes.length} notes checked`}
    actions={<Button size="sm" variant="outline" disabled={checking || !targets.length} onClick={() => void checkLinks()}>{checking ? <Loader2 className="animate-spin" /> : <Unlink />}Check {targets.length} links</Button>}>
    <div className="grid gap-4 lg:grid-cols-2">
      <Check title="Broken [[links]]" hint="Links to note titles that do not exist. Fix the title or create the note." count={report.brokenLinks.length}>
        {report.brokenLinks.slice(0, SHOWN).map((item, index) => <li key={`${item.note.id}:${index}`}>{noteButton(item.note.id, <><span className="font-medium">{item.note.title}</span> <span className="text-muted-foreground">→ [[{item.target}]]</span></>)}</li>)}
      </Check>
      <Check title="Orphan notes" hint="No links in or out and no tags, so nothing leads back to them." count={report.orphans.length}>
        {report.orphans.slice(0, SHOWN).map((note) => <li key={note.id}>{noteButton(note.id, note.title || 'Untitled')}</li>)}
      </Check>
      <Check title="Empty notes" hint="No text at all. Delete them or write something." count={report.empty.length}>
        {report.empty.slice(0, SHOWN).map((note) => <li key={note.id} className="flex items-center gap-2">{noteButton(note.id, note.title || 'Untitled')}
          <button type="button" className="ml-auto text-xs text-destructive hover:underline" onClick={() => { if (window.confirm(`Move “${note.title || 'Untitled'}” to the trash?`)) void data.deleteNote(note.id); }}>Trash</button></li>)}
      </Check>
      <Check title="Duplicate titles" hint="Same title, so [[links]] resolve to only the first one." count={report.duplicates.length}>
        {report.duplicates.slice(0, SHOWN).map((group) => <li key={group[0].id} className="flex flex-wrap gap-x-3">{group.map((note) => <span key={note.id}>{noteButton(note.id, `${note.title} #${note.id}`)}</span>)}</li>)}
      </Check>
      <Check title="Sources you cannot cite" hint="No DOI, ISBN or URL. Look them up in Sources & Citations." count={report.uncitableSources.length}>
        {report.uncitableSources.slice(0, SHOWN).map((item) => <li key={item.id}><Link className="text-sm hover:text-primary hover:underline" to={`/app/evidence-library?record=${item.id}`}>{item.title}</Link></li>)}
      </Check>
      <Check title="Claims without sources" hint="Open claims that no source supports yet." count={report.unsupportedClaims.length}>
        {report.unsupportedClaims.slice(0, SHOWN).map((item) => <li key={item.id}><Link className="text-sm hover:text-primary hover:underline" to={`/app/evidence-claims?record=${item.id}`}>{item.title}</Link></li>)}
      </Check>
      <Check title="Unused tags" hint="Tags no note carries any more." count={report.unusedTags.length}>
        {report.unusedTags.length > 0 && <li className="flex flex-wrap gap-1.5">{report.unusedTags.slice(0, 40).map((tag) => <span key={tag.id} className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">#{tag.name}</span>)}</li>}
      </Check>
      <Check title="Dead links" hint={dead ? 'Bookmark and source URLs that did not answer.' : `Run “Check ${targets.length} links” to test bookmark and source URLs.`} count={dead?.length ?? 0} pending={!dead}>
        {error && <li role="alert" className="text-sm text-destructive">{error}</li>}
        {dead?.map((item) => <li key={item.url} className="text-sm"><Link className="hover:text-primary hover:underline" to={`/app/${item.collection}`}>{item.title}</Link> <span className="text-xs text-muted-foreground">· {item.reason}</span></li>)}
      </Check>
    </div>
  </ToolPage>;
}

function Check({ title, hint, count, pending, children }: { title: string; hint: string; count: number; pending?: boolean; children?: ReactNode }) {
  return <section aria-label={title} className="rounded-lg border border-border bg-card">
    <h2 className="flex items-center justify-between border-b border-border px-4 py-2 text-sm font-semibold">{title}
      <span className={count ? 'rounded-full bg-warning/15 px-2 text-xs tabular-nums text-warning' : 'text-xs tabular-nums text-muted-foreground'}>{pending ? '–' : count || '✓'}</span></h2>
    <ul className="space-y-1.5 px-4 py-3">{children}{!pending && count === 0 && <li className="text-sm text-muted-foreground">Nothing to fix.</li>}</ul>
    <p className="border-t border-border px-4 py-2 text-xxs text-muted-foreground">{hint}{count > SHOWN ? ` Showing ${SHOWN} of ${count}.` : ''}</p>
  </section>;
}
