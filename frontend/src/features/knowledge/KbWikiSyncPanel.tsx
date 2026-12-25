import { useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, ChevronDown, ChevronRight, FolderTree, Lock, ShieldCheck } from 'lucide-react';
import { Badge, Button, cn } from '@/ui';
import {
  buildWikiSyncInboxCard,
  groupNotesIntoKbWikiFolders,
  type ExistingWikiNote,
  type KbWikiFolder,
  type WikiPageArchetype,
  type WikiSyncInboxProposalCard,
  type WikiSyncPageSummary,
  type WikiSyncPlan,
} from './kbWikiSync';

const ARCHETYPE_LABELS: Record<WikiPageArchetype, string> = {
  index: 'Index',
  entity: 'Entity',
  cluster: 'Cluster',
  contradictions: 'Contradictions',
};

const ACTION_BADGE_VARIANT = {
  create: 'success',
  update: 'secondary',
  unchanged: 'outline',
  conflict: 'destructive',
} as const;

export interface KbWikiFolderTreeProps {
  notes: readonly ExistingWikiNote[];
  selectedNoteId?: number;
  onSelectNote?: (noteId: number) => void;
  className?: string;
}

/**
 * KB-scoped Wiki folder tree for `Knowledge` (`Alt+4`).
 * Groups `noesis.wiki-page.v1` compiled notes by `kb_id`, surfaces custody badges
 * (`engagement_airgap`, `owner_private`, `topical_corpus`, `public_reference`), and
 * flags pages gated off from Public Garden (`site.zip`) export.
 */
export function KbWikiFolderTree({
  notes,
  selectedNoteId,
  onSelectNote,
  className,
}: KbWikiFolderTreeProps) {
  const folders: KbWikiFolder[] = useMemo(() => groupNotesIntoKbWikiFolders(notes), [notes]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  if (folders.length === 0) {
    return (
      <section aria-label="KB Wiki folders" className={cn('rounded-md border border-border bg-surface/40 p-3 text-xs text-muted-foreground', className)}>
        No KB-compiled wiki notes yet. Run <code>/kb-wiki &lt;kb_id&gt;</code> to materialize a Noesis KB into Modulo.
      </section>
    );
  }

  return (
    <section aria-label="KB Wiki folders" data-testid="kb-wiki-folder-tree" className={cn('space-y-2', className)}>
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <FolderTree className="size-3.5 text-primary" aria-hidden="true" />
        <span>KB Wiki Folders ({folders.length})</span>
      </div>
      <ul className="space-y-2">
        {folders.map((folder) => {
          const isOpen = !collapsed[folder.kbId];
          return (
            <li
              key={folder.kbId}
              data-testid={`kb-folder-${folder.kbId}`}
              className="rounded-md border border-border bg-surface/50 p-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setCollapsed((prev) => ({ ...prev, [folder.kbId]: isOpen }))}
                  className="inline-flex items-center gap-1 font-semibold text-foreground hover:text-primary"
                >
                  {isOpen ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
                  <span>{folder.kbTitle}</span>
                </button>
                <code className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">{folder.kbId}</code>
                <Badge
                  variant={folder.custodyBlockedFromGarden ? 'destructive' : 'secondary'}
                  data-testid={`kb-custody-${folder.kbId}`}
                  className="gap-1 text-[10px] font-normal"
                >
                  {folder.custodyBlockedFromGarden ? <Lock className="size-2.5" aria-hidden="true" /> : <ShieldCheck className="size-2.5" aria-hidden="true" />}
                  {folder.custodyClass}
                </Badge>
                {folder.custodyBlockedFromGarden && (
                  <Badge variant="outline" data-testid={`kb-garden-blocked-${folder.kbId}`} className="border-destructive/50 text-[10px] text-destructive">
                    Public Garden blocked
                  </Badge>
                )}
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {folder.notes.length} {folder.notes.length === 1 ? 'page' : 'pages'}
                </span>
              </div>

              {isOpen && (
                <ul className="mt-2 space-y-1 border-l border-border pl-3">
                  {folder.notes.map((entry) => {
                    const active = selectedNoteId === entry.noteId;
                    return (
                      <li key={entry.noteId} className="flex flex-wrap items-center gap-1.5">
                        <BookOpen className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => onSelectNote?.(entry.noteId)}
                          className={cn(
                            'text-left hover:underline',
                            active ? 'font-semibold text-primary' : 'text-foreground',
                          )}
                        >
                          {entry.title}
                        </button>
                        <Badge variant="outline" className="text-[10px] font-normal">
                          {ARCHETYPE_LABELS[entry.archetype]}
                        </Badge>
                        {entry.decimalDivision && (
                          <span className="font-mono text-[10px] text-muted-foreground">d{entry.decimalDivision}</span>
                        )}
                        <span className="ml-auto font-mono text-[10px] text-muted-foreground">v{entry.version}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export interface WikiSyncInboxCardProps {
  card: WikiSyncInboxProposalCard;
  onApprove?: (card: WikiSyncInboxProposalCard, rationale: string) => void | Promise<void>;
  onReject?: (card: WikiSyncInboxProposalCard, rationale: string) => void | Promise<void>;
  className?: string;
}

/**
 * Batch `wiki_sync` Inbox proposal card displaying KB custody gate status, per-page diff summaries,
 * managed-block conflict alerts, human-section preservation confirmation, and Approve / Reject actions.
 */
export function WikiSyncInboxCard({ card, onApprove, onReject, className }: WikiSyncInboxCardProps) {
  const { payload } = card;
  const [rationale, setRationale] = useState('');
  const [expandedSlug, setExpandedSlug] = useState<string | null>(
    payload.pages.find((p) => p.action === 'conflict' || p.action === 'update')?.slug ?? null,
  );
  const [statusMessage, setStatusMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const handleDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (busy || !rationale.trim()) return;
    setBusy(true);
    try {
      if (decision === 'APPROVED') {
        await onApprove?.(card, rationale.trim());
        setStatusMessage(`Approved batch wiki sync (${payload.revisionsToCreate} note ${payload.revisionsToCreate === 1 ? 'revision' : 'revisions'}).`);
      } else {
        await onReject?.(card, rationale.trim());
        setStatusMessage('Rejected batch wiki sync proposal.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={card.title}
      data-testid="wiki-sync-inbox-card"
      className={cn('space-y-3 rounded-lg border border-border-strong bg-surface p-4 text-xs', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Wiki sync · {card.source}
          </p>
          <h3 className="text-sm font-semibold text-foreground">{card.title}</h3>
          <p className="text-muted-foreground">{card.summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={payload.custodyBlockedFromGarden ? 'destructive' : 'secondary'}
            data-testid="wiki-sync-custody-badge"
            className="gap-1"
          >
            {payload.custodyBlockedFromGarden ? <Lock className="size-3" aria-hidden="true" /> : <ShieldCheck className="size-3" aria-hidden="true" />}
            {payload.custodyClass}
          </Badge>
          <Badge variant="outline" data-testid="wiki-sync-revisions-badge">
            {payload.revisionsToCreate} {payload.revisionsToCreate === 1 ? 'revision' : 'revisions'}
          </Badge>
        </div>
      </div>

      {payload.custodyBlockedFromGarden && (
        <p role="note" className="rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive">
          Custody gate active: all pages carry <code>visibility: private_vault</code> and are blocked from Public Garden (<code>site.zip</code>).
        </p>
      )}

      <ul aria-label="Wiki sync page diffs" className="divide-y divide-border rounded border border-border bg-background/60">
        {payload.pages.map((page: WikiSyncPageSummary) => {
          const isExpanded = expandedSlug === page.slug;
          return (
            <li key={page.slug} data-testid={`wiki-sync-page-${page.slug}`} className="p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{page.title}</span>
                <Badge variant={ACTION_BADGE_VARIANT[page.action]} className="text-[10px]">
                  {page.action}
                </Badge>
                <Badge variant="outline" className="text-[10px] font-normal">
                  {ARCHETYPE_LABELS[page.archetype]}
                </Badge>
                {page.humanSectionsPreserved && page.action !== 'create' && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-success">
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    Human notes preserved
                  </span>
                )}
                {page.diffLines.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedSlug(isExpanded ? null : page.slug)}
                    className="ml-auto text-primary hover:underline"
                  >
                    {isExpanded ? 'Hide diff' : `Show diff (${page.diffLines.length})`}
                  </button>
                )}
              </div>

              {page.conflictReasons.length > 0 && (
                <div role="alert" className="mt-1.5 flex items-start gap-1.5 rounded bg-destructive/10 px-2 py-1 text-destructive">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>{page.conflictReasons.join(' ')}</span>
                </div>
              )}

              {isExpanded && page.diffLines.length > 0 && (
                <pre
                  data-testid={`wiki-sync-diff-${page.slug}`}
                  className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded border border-border bg-surface p-2 font-mono text-[11px]"
                >
                  {page.diffLines.map((line, idx) => (
                    <div
                      key={idx}
                      className={line.startsWith('+') ? 'text-success' : line.startsWith('-') ? 'text-destructive' : 'text-muted-foreground'}
                    >
                      {line}
                    </div>
                  ))}
                </pre>
              )}
            </li>
          );
        })}
      </ul>

      <div className="space-y-2">
        <label htmlFor={`wiki-sync-rationale-${card.id}`} className="block font-medium text-foreground">
          Decision rationale (signed with SHA-256 <code>{card.artifactSha256.slice(0, 12)}</code>)
        </label>
        <textarea
          id={`wiki-sync-rationale-${card.id}`}
          rows={2}
          value={rationale}
          disabled={busy}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="Confirm managed-region diffs and custody headers…"
          className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy || !rationale.trim() || payload.conflicts > 0}
            title={payload.conflicts > 0 ? 'Resolve managed-block conflicts before approving batch sync.' : undefined}
            onClick={() => void handleDecision('APPROVED')}
          >
            Approve batch sync
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !rationale.trim()}
            onClick={() => void handleDecision('REJECTED')}
          >
            Reject batch sync
          </Button>
          {statusMessage && (
            <span role="status" className="text-xs text-success">
              {statusMessage}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

export interface KbWikiSyncPanelProps {
  notes: readonly ExistingWikiNote[];
  selectedNoteId?: number;
  onSelectNote?: (noteId: number) => void;
  pendingPlan?: WikiSyncPlan | null;
  onApproveSync?: (card: WikiSyncInboxProposalCard, rationale: string) => void | Promise<void>;
  onRejectSync?: (card: WikiSyncInboxProposalCard, rationale: string) => void | Promise<void>;
  className?: string;
}

/** Combined KB-scoped Wiki folder tree + pending batch `wiki_sync` Inbox card for `Knowledge` (`Alt+4`). */
export function KbWikiSyncPanel({
  notes,
  selectedNoteId,
  onSelectNote,
  pendingPlan,
  onApproveSync,
  onRejectSync,
  className,
}: KbWikiSyncPanelProps) {
  const card = useMemo(() => (pendingPlan ? buildWikiSyncInboxCard(pendingPlan) : null), [pendingPlan]);

  return (
    <div className={cn('space-y-3', className)}>
      <KbWikiFolderTree notes={notes} selectedNoteId={selectedNoteId} onSelectNote={onSelectNote} />
      {card && <WikiSyncInboxCard card={card} onApprove={onApproveSync} onReject={onRejectSync} />}
    </div>
  );
}
