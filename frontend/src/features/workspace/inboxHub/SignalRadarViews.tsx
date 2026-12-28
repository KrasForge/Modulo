import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookMarked,
  Check,
  ExternalLink,
  Plus,
  Radar,
  Rss,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { Badge, Button, Checkbox, Input, Textarea, cn } from '@/ui';
import { newInboxId, type RadarSignalItem } from './inboxHubModel';

export type SignalRadarMode = 'feeds_forums' | 'bounty_cves';

export interface SignalRadarViewProps {
  mode: SignalRadarMode;
  items: RadarSignalItem[];
  onAddSignal: (signal: RadarSignalItem) => void;
  onArchiveSignals: (ids: string[]) => void;
  onClipToNoesis: (item: RadarSignalItem) => void | Promise<void>;
  onSpawnBasanos: (item: RadarSignalItem) => void | Promise<void>;
}

interface RadarModeConfig {
  title: string;
  subtitle: string;
  pluginTags: string;
  icon: typeof Rss;
  feedKinds: readonly RadarSignalItem['feedKind'][];
}

const FEED_KIND_LABELS: Record<RadarSignalItem['feedKind'], string> = {
  rss_arxiv: 'RSS / arXiv (#151)',
  forum_mailing: 'Forums / Mailing (#159)',
  bounty_scope: 'Bounty Scope (#071)',
  cve_exploit: 'CVE / Exploit (#072)',
};

const RADAR_MODE_CONFIGS: Record<SignalRadarMode, RadarModeConfig> = {
  feeds_forums: {
    title: 'Feeds & Forums',
    subtitle: 'RSS/arXiv preprints, LKML, oss-security, ethresear.ch, and EIP threads for intentional batch reading.',
    pluginTags: '#151 · #159',
    icon: Rss,
    feedKinds: ['rss_arxiv', 'forum_mailing'],
  },
  bounty_cves: {
    title: 'Bounty & CVE Radar',
    subtitle: 'Immunefi, Cantina, Code4rena scope updates alongside local NVD, RustSec, and DeFi exploit advisories.',
    pluginTags: '#071 · #072',
    icon: ShieldAlert,
    feedKinds: ['bounty_scope', 'cve_exploit'],
  },
};

type SeverityFilter = 'all' | NonNullable<RadarSignalItem['severity']>;

function severityBadgeClass(severity?: RadarSignalItem['severity']): string {
  if (severity === 'critical') return 'border-destructive/45 bg-destructive/10 text-destructive';
  if (severity === 'high') return 'border-warning/45 bg-warning/10 text-warning';
  if (severity === 'medium') return 'border-info/40 bg-info/10 text-info';
  return 'border-border bg-surface-2 text-muted-foreground';
}

function isSafeExternalUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Strictly pull-only Signal Radar (INBOX-INV-04 / SAB-INBOX-05):
 * Zero push toast emissions and zero primary badge inflation on ingest.
 */
export function SignalRadarView({
  mode,
  items,
  onAddSignal,
  onArchiveSignals,
  onClipToNoesis,
  onSpawnBasanos,
}: SignalRadarViewProps) {
  const config = RADAR_MODE_CONFIGS[mode];
  const ModeIcon = config.icon;

  const [showIngest, setShowIngest] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [feedKindFilter, setFeedKindFilter] = useState<'all' | RadarSignalItem['feedKind']>('all');
  const [minScore, setMinScore] = useState<number>(0);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Inline + Ingest Signal form state
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [feedKind, setFeedKind] = useState<RadarSignalItem['feedKind']>(config.feedKinds[0]);
  const [score, setScore] = useState('78');
  const [severity, setSeverity] = useState<NonNullable<RadarSignalItem['severity']>>(
    mode === 'bounty_cves' ? 'high' : 'info',
  );
  const [url, setUrl] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [summary, setSummary] = useState('');

  useEffect(() => {
    setFeedKind(config.feedKinds[0]);
    setFeedKindFilter('all');
    setSeverity(mode === 'bounty_cves' ? 'high' : 'info');
    setSelectedIds([]);
  }, [mode, config.feedKinds]);

  const modeItems = useMemo(() => {
    return items
      .filter((item) => !item.archived && config.feedKinds.includes(item.feedKind))
      .sort((a, b) => b.score - a.score || new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  }, [items, config.feedKinds]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return modeItems.filter((item) => {
      if (feedKindFilter !== 'all' && item.feedKind !== feedKindFilter) return false;
      if (item.score < minScore) return false;
      if (severityFilter !== 'all' && (item.severity ?? 'info') !== severityFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [modeItems, feedKindFilter, minScore, severityFilter, searchQuery]);

  const visibleSelectedIds = useMemo(() => {
    const visibleSet = new Set(filteredItems.map((i) => i.id));
    return selectedIds.filter((id) => visibleSet.has(id));
  }, [filteredItems, selectedIds]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleIngest = () => {
    if (!title.trim() || !source.trim()) return;
    const clampedScore = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
    const tags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    // Strictly silent pull-only ingest (INBOX-INV-04): zero toast notifications!
    onAddSignal({
      id: newInboxId('sig'),
      feedKind,
      source: source.trim(),
      title: title.trim(),
      summary: summary.trim(),
      url: url.trim() || undefined,
      score: clampedScore,
      severity,
      publishedAt: new Date().toISOString(),
      tags,
    });

    setTitle('');
    setSource('');
    setUrl('');
    setTagsRaw('');
    setSummary('');
    setShowIngest(false);
  };

  const handleBatchArchive = () => {
    if (visibleSelectedIds.length === 0) return;
    onArchiveSignals(visibleSelectedIds);
    setSelectedIds([]);
  };

  return (
    <div
      data-testid={`inbox-signal-radar-${mode}`}
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Calm Header with Explicit Pull-Only Guarantee */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <ModeIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">{config.title}</h2>
            <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {config.pluginTags}
            </span>
            <span
              data-testid="signal-radar-pull-only-badge"
              className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-medium text-primary"
            >
              <Radar className="size-3" aria-hidden="true" />
              Pull-only · 0 push interruptions
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{config.subtitle}</p>
        </div>

        <Button
          size="sm"
          variant={showIngest ? 'primary' : 'outline'}
          className="h-7 gap-1 px-2.5 text-xs"
          onClick={() => setShowIngest((prev) => !prev)}
        >
          <Plus className="size-3.5" />
          Ingest Signal
        </Button>
      </div>

      {/* Inline + Ingest Signal Bar */}
      {showIngest && (
        <div className="border-b border-border bg-surface/60 px-4 py-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Signal title…"
              className="h-8 bg-background text-xs lg:col-span-2"
            />
            <Input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={mode === 'bounty_cves' ? 'Source (Immunefi, RustSec…)' : 'Source (arXiv, LKML…)'}
              className="h-8 bg-background text-xs"
            />
            <select
              value={feedKind}
              onChange={(e) => setFeedKind(e.target.value as RadarSignalItem['feedKind'])}
              aria-label="Feed kind"
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              {config.feedKinds.map((fk) => (
                <option key={fk} value={fk}>
                  {FEED_KIND_LABELS[fk]}
                </option>
              ))}
            </select>
            <Input
              type="number"
              min={0}
              max={100}
              value={score}
              onChange={(e) => setScore(e.target.value)}
              placeholder="Score 0–100"
              aria-label="Signal relevance score 0 to 100"
              className="h-8 bg-background font-mono text-xs"
            />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as NonNullable<RadarSignalItem['severity']>)}
              aria-label="Signal severity"
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="info">Info</option>
            </select>
          </div>

          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Reference URL (https://…)"
              className="h-8 bg-background font-mono text-xs"
            />
            <Input
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="Tags (comma-separated, e.g. zk, evm, kernel)"
              className="h-8 bg-background text-xs"
            />
          </div>

          <Textarea
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Concise summary, scope notes, or PoC impact…"
            rows={2}
            className="mt-2 min-h-[56px] bg-background text-xs"
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-muted-foreground">
              Silent ingest: adds directly to radar buffer without toast notifications.
            </span>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setShowIngest(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-7 text-xs"
                disabled={!title.trim() || !source.trim()}
                onClick={handleIngest}
              >
                Save Signal
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Filter Pills + Batch Archive Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface/20 px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFeedKindFilter('all')}
            className={cn(
              'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
              feedKindFilter === 'all'
                ? 'bg-primary/15 text-primary'
                : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
            )}
          >
            All ({modeItems.length})
          </button>
          {config.feedKinds.map((fk) => (
            <button
              key={fk}
              type="button"
              onClick={() => setFeedKindFilter(fk)}
              className={cn(
                'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                feedKindFilter === fk
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              {FEED_KIND_LABELS[fk]}
            </button>
          ))}

          <span className="mx-1 h-3.5 w-px bg-border" />

          {[0, 70, 85].map((threshold) => (
            <button
              key={threshold}
              type="button"
              onClick={() => setMinScore(threshold)}
              className={cn(
                'rounded px-2 py-0.5 font-mono text-[10px] transition-colors',
                minScore === threshold
                  ? 'bg-info/15 text-info'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              {threshold === 0 ? 'Any score' : `Score >= ${threshold}`}
            </button>
          ))}

          <span className="mx-1 h-3.5 w-px bg-border" />

          {(['all', 'critical', 'high', 'medium', 'info'] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={cn(
                'rounded px-2 py-0.5 text-[10px] font-medium capitalize transition-colors',
                severityFilter === sev
                  ? 'bg-warning/15 text-warning'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              {sev}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-48">
            <Search className="pointer-events-none absolute top-1.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter signals…"
              aria-label="Filter signals"
              className="h-7 bg-background pl-8 text-xs"
            />
          </div>

          {filteredItems.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground"
              onClick={() => {
                if (visibleSelectedIds.length === filteredItems.length) {
                  setSelectedIds([]);
                } else {
                  setSelectedIds(filteredItems.map((i) => i.id));
                }
              }}
            >
              {visibleSelectedIds.length === filteredItems.length ? 'Clear' : 'Select all'}
            </Button>
          )}

          {visibleSelectedIds.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2.5 text-xs"
              onClick={handleBatchArchive}
            >
              <Archive className="size-3.5" />
              Archive ({visibleSelectedIds.length})
            </Button>
          )}
        </div>
      </div>

      {/* Signal Feed List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {filteredItems.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface/25 px-6 py-12 text-center">
            <ModeIcon className="mb-2 size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">Radar buffer is clear</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {modeItems.length === 0
                ? 'Ingest scored feeds, forums, bounty scopes, or CVE advisories above for calm batch skimming.'
                : 'No signals match the active score, severity, or search filters.'}
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl space-y-2.5">
            {filteredItems.map((item) => {
              const checked = visibleSelectedIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  className={cn(
                    'rounded-lg border bg-surface/40 p-3.5 transition-colors',
                    checked ? 'border-primary/45 bg-primary/5' : 'border-border hover:bg-surface/60',
                  )}
                >
                  <div className="flex items-start gap-3">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleSelect(item.id)}
                      aria-label={`Select ${item.title}`}
                      className="mt-0.5"
                    />

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                            item.score >= 85
                              ? 'bg-primary/15 text-primary'
                              : item.score >= 70
                                ? 'bg-info/15 text-info'
                                : 'bg-surface-2 text-muted-foreground',
                          )}
                        >
                          Score {item.score}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn('font-mono text-[10px] uppercase', severityBadgeClass(item.severity))}
                        >
                          {item.severity ?? 'info'}
                        </Badge>
                        <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-subtle-foreground">
                          {item.source}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {FEED_KIND_LABELS[item.feedKind]}
                        </span>
                        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                          {item.publishedAt.slice(0, 10)}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground">{item.title}</h3>
                        {isSafeExternalUrl(item.url) && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex shrink-0 items-center gap-0.5 text-xs text-primary hover:underline"
                          >
                            Source
                            <ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>

                      {item.summary && (
                        <p className="text-xs leading-relaxed text-muted-foreground">{item.summary}</p>
                      )}

                      {item.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                        <Button
                          size="sm"
                          variant={item.clippedToNoesis ? 'secondary' : 'outline'}
                          className="h-7 gap-1.5 px-2.5 text-xs"
                          onClick={() => void onClipToNoesis(item)}
                        >
                          {item.clippedToNoesis ? (
                            <>
                              <Check className="size-3.5 text-primary" />
                              Clipped to Noesis (#019)
                            </>
                          ) : (
                            <>
                              <BookMarked className="size-3.5" />
                              Clip to Noesis (#019)
                            </>
                          )}
                        </Button>

                        <Button
                          size="sm"
                          variant={item.spawnedBasanos ? 'secondary' : 'outline'}
                          className="h-7 gap-1.5 px-2.5 text-xs"
                          onClick={() => void onSpawnBasanos(item)}
                        >
                          {item.spawnedBasanos ? (
                            <>
                              <Check className="size-3.5 text-primary" />
                              Basanos p0 Spawned
                            </>
                          ) : (
                            <>
                              <Sparkles className="size-3.5" />
                              Spawn Basanos p0 Intake
                            </>
                          )}
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => onArchiveSignals([item.id])}
                        >
                          <Archive className="size-3.5" />
                          Archive
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
