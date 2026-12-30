import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  History,
  Inbox,
  Link2,
  Mail,
  Mic,
  Newspaper,
  Paperclip,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Undo2,
  X,
} from 'lucide-react';
import { Button, Input, cn } from '@/ui';
import type { Lens, ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';
import { usePhoneScreen } from '../mobile/phoneScreen';
import { useCaptures, type Capture } from '../inbox/useCaptures';
import {
  newParaId,
  type InboxKind,
  type ParaInboxItem,
  type ParaProject,
  type ParaResource,
  type ParaTask,
} from '../para';
import { useParaStore } from '../useParaStore';
import { dayKey } from '../noteDates';
import { extractDocument } from '../documentExtraction';
import { uploadFile } from '../workspaceTools/attachments';
import { bodyOf } from '../workspaceTools/shared';
import { ApprovalInbox } from '../../approvals/ApprovalInbox';
import { InboxCaptureBar, type CaptureSubmitPayload } from './InboxCaptureBar';
import { CaptureInlinePanel, type RouteCapturePayload } from './CaptureInlinePanel';
import { InboxRightRail } from './InboxRightRail';
import { WaitingDueSection } from './WaitingDueSection';
import { useSystemDecisions, type SystemDecisionItem } from './useSystemDecisions';
import { SystemDecisionDetail } from './SystemDecisionDetail';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';

const DailyBriefingView = lazy(() => import('../awareness/DailyBriefingView'));
const NewsletterInboxView = lazy(() => import('../awareness/NewsletterInboxView'));
const TopicWatchlistsView = lazy(() => import('../awareness/TopicWatchlistsView'));
const BriefingsView = lazy(() => import('../workspaceTools/BriefingsView'));

export interface InboxCommandPerspectiveProps {
  mode: ModeInfo;
  tabs: ViewContribution[];
  activeTab: ViewContribution;
  viewProps: WorkspaceViewProps;
  lens?: Lens;
  onSelectTab: (viewId: string) => void;
}

type InboxSection =
  | 'inbox'
  | 'approvals'
  | 'waiting'
  | 'briefing'
  | 'newsletters'
  | 'watchlists'
  | 'changes'
  | 'done';

type StreamFilter = 'all' | 'approvals' | 'captures' | 'tasks';

interface DoneEntry {
  id: string;
  title: string;
  subtitle: string;
  at: string;
  restore?: () => void;
}

interface UndoAction {
  label: string;
  run: () => void;
}

interface SidebarNavItem {
  id: InboxSection;
  label: string;
  icon: typeof Inbox;
  count?: number;
}

function initialSectionForTab(tabId: string): InboxSection {
  if (tabId === 'approvals') return 'approvals';
  if (tabId === 'daily-briefing') return 'briefing';
  if (tabId === 'newsletter-inbox') return 'newsletters';
  if (tabId === 'topic-watchlists') return 'watchlists';
  if (tabId === 'workspace-briefings') return 'changes';
  return 'inbox';
}

function noteIdOf(sourceId?: string): number | undefined {
  if (!sourceId?.startsWith('note:')) return undefined;
  const parsed = Number(sourceId.slice(5));
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function inferCaptureKind(title: string, detail?: string, file?: File): InboxKind {
  if (file) {
    if (file.type.startsWith('audio/')) return 'Voice';
    if (file.type === 'application/pdf' || file.type.startsWith('image/')) return 'Receipt';
    return 'Thought';
  }
  const combined = `${title} ${detail ?? ''}`.trim();
  if (/^https?:\/\//i.test(combined) || /\bhttps?:\/\/\S+/i.test(detail ?? '')) {
    return 'Link';
  }
  return 'Thought';
}

function isEmbeddedFullPage(section: InboxSection): boolean {
  return (
    section === 'briefing' ||
    section === 'newsletters' ||
    section === 'watchlists' ||
    section === 'changes'
  );
}

export function InboxCommandPerspective({
  activeTab,
  viewProps,
  lens = 'standard',
}: InboxCommandPerspectiveProps) {
  const phone = usePhoneScreen();
  const [section, setSection] = useState<InboxSection>(() => initialSectionForTab(activeTab.id));
  const [filter, setFilter] = useState<StreamFilter>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showApprovalHistory, setShowApprovalHistory] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoAction | null>(null);
  const [doneEntries, setDoneEntries] = useState<DoneEntry[]>([]);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (activeTab.id === 'approvals') setSection('approvals');
    else if (activeTab.id === 'daily-briefing') setSection('briefing');
    else if (activeTab.id === 'newsletter-inbox') setSection('newsletters');
    else if (activeTab.id === 'topic-watchlists') setSection('watchlists');
    else if (activeTab.id === 'workspace-briefings') setSection('changes');
  }, [activeTab.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && expandedId) {
        setExpandedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedId]);

  const { captures, add: addCapture, file: fileCapture, ready: capturesReady } = useCaptures();
  const [para, setPara] = useParaStore();
  const decisions = useSystemDecisions(lens !== 'off-hours');
  const today = dayKey(new Date());

  const flash = useCallback((msg: string, undoAction?: UndoAction) => {
    setNotice(msg);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndo(undoAction ?? null);
    undoTimerRef.current = setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
      setUndo((cur) => (cur === undoAction ? null : cur));
    }, 8000);
  }, []);

  // Resolve real titles & previews for captures (including Universal Inbox note-backed captures)
  const resolvedCaptures = useMemo(() => {
    const notesById = new Map(viewProps.data.notes.map((n) => [n.id, n]));
    return captures.map((cap) => {
      const nId = noteIdOf(cap.sourceId);
      const linkedNote = nId !== undefined ? notesById.get(nId) : undefined;
      const title =
        cap.title.trim() ||
        linkedNote?.title?.trim() ||
        (cap.noteOnly ? `Note #${nId ?? ''}` : 'Untitled capture');
      const detail = cap.detail?.trim() || (linkedNote ? bodyOf(linkedNote).slice(0, 600) : '');
      return {
        capture: cap,
        id: `cap-${cap.id}`,
        title,
        detail,
        noteId: nId,
      };
    });
  }, [captures, viewProps.data.notes]);

  const inboxTasks = useMemo(
    () => para.tasks.filter((t) => !t.archivedAt && t.status === 'Inbox'),
    [para.tasks],
  );

  const waitingDueCount = useMemo(
    () =>
      para.tasks.filter(
        (t) =>
          !t.archivedAt &&
          t.status !== 'Done' &&
          (t.status === 'Waiting' ||
            (t.deadline && t.deadline <= today) ||
            (t.doDate && t.doDate <= today)),
      ).length,
    [para.tasks, today],
  );

  const liveDecisions = useMemo(
    () => (lens === 'off-hours' ? [] : decisions.items),
    [decisions.items, lens],
  );

  // Search filtering
  const query = search.trim().toLowerCase();

  const visibleDecisions = useMemo(() => {
    if (!query) return liveDecisions;
    return liveDecisions.filter(
      (d) =>
        d.title.toLowerCase().includes(query) ||
        d.summary.toLowerCase().includes(query) ||
        d.sourceLabel.toLowerCase().includes(query) ||
        d.kindLabel.toLowerCase().includes(query),
    );
  }, [liveDecisions, query]);

  const visibleCaptures = useMemo(() => {
    if (!query) return resolvedCaptures;
    return resolvedCaptures.filter(
      (c) =>
        c.title.toLowerCase().includes(query) ||
        c.detail.toLowerCase().includes(query) ||
        c.capture.kind.toLowerCase().includes(query),
    );
  }, [resolvedCaptures, query]);

  const visibleInboxTasks = useMemo(() => {
    if (!query) return inboxTasks;
    return inboxTasks.filter(
      (t) =>
        t.title.toLowerCase().includes(query) ||
        (t.context ?? '').toLowerCase().includes(query),
    );
  }, [inboxTasks, query]);

  const allDoneEntries = useMemo<DoneEntry[]>(() => {
    const fromDecisions: DoneEntry[] = decisions.recentDecisions.map((d) => ({
      id: d.id,
      title: d.text,
      subtitle: d.conflict ? 'Conflict' : 'Decision recorded',
      at: d.at,
    }));
    const merged = [...doneEntries, ...fromDecisions].sort(
      (a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0),
    );
    if (!query) return merged;
    return merged.filter(
      (entry) =>
        entry.title.toLowerCase().includes(query) ||
        entry.subtitle.toLowerCase().includes(query),
    );
  }, [decisions.recentDecisions, doneEntries, query]);

  // --- Capture, Task & Routing Handlers ---

  const handleCaptureSubmit = useCallback(
    async ({ title, detail, file }: CaptureSubmitPayload) => {
      let sourceId: string | undefined;
      let resolvedDetail = detail ?? '';

      if (file) {
        const isText = /\.(md|txt|eml)$/i.test(file.name) || file.type.startsWith('text/');
        const isAudio = file.type.startsWith('audio/');
        const isScanned =
          !isText &&
          !isAudio &&
          (file.type === 'application/pdf' ||
            file.type.startsWith('image/') ||
            /\.pdf$/i.test(file.name));

        let extracted = '';
        if (isText) {
          extracted = (await file.text()).slice(0, 180_000);
        } else if (isScanned) {
          try {
            extracted = (await extractDocument(file, file.name)).text.trim();
          } catch (err) {
            extracted = `Text extraction unavailable: ${err instanceof Error ? err.message : String(err)}`;
          }
        }

        resolvedDetail = [detail, extracted].filter(Boolean).join('\n\n');
        const created = await viewProps.data.createNote(
          title,
          resolvedDetail || `Attached file: ${file.name}`,
        );
        if (created) {
          sourceId = `note:${created.id}`;
          try {
            await uploadFile(created.id, file);
          } catch (err) {
            flash(
              err instanceof Error
                ? `Saved note, but attachment upload failed: ${err.message}`
                : 'Saved note, but attachment upload failed.',
            );
          }
        }
      }

      const item: ParaInboxItem = {
        id: newParaId('in'),
        title,
        kind: inferCaptureKind(title, resolvedDetail, file),
        detail: resolvedDetail || undefined,
        capturedAt: new Date().toISOString(),
        sourceId,
      };
      addCapture(item);
      flash(`Captured "${title}"`);
    },
    [addCapture, flash, viewProps.data],
  );

  const handleSaveCaptureEdit = useCallback(
    (capture: Capture, nextTitle: string, nextDetail: string) => {
      if (capture.noteOnly) {
        const nId = noteIdOf(capture.sourceId);
        if (nId !== undefined) {
          void viewProps.data.updateNote(nId, { title: nextTitle, content: nextDetail });
        }
      } else {
        setPara((prev) => ({
          ...prev,
          inbox: prev.inbox.map((entry) =>
            entry.id === capture.id
              ? { ...entry, title: nextTitle, detail: nextDetail || undefined }
              : entry,
          ),
        }));
      }
      flash('Saved changes');
    },
    [flash, setPara, viewProps.data],
  );

  const handleDoneCapture = useCallback(
    (capture: Capture, displayTitle: string) => {
      const undoFn = fileCapture(capture);
      setExpandedId((cur) => (cur === `cap-${capture.id}` ? null : cur));
      const entryId = `done-${Date.now().toString(36)}-${capture.id}`;
      const restore = undoFn
        ? () => {
            undoFn();
            setDoneEntries((prev) => prev.filter((e) => e.id !== entryId));
          }
        : undefined;
      setDoneEntries((prev) => [
        {
          id: entryId,
          title: displayTitle,
          subtitle: 'Marked done',
          at: new Date().toISOString(),
          restore,
        },
        ...prev.slice(0, 99),
      ]);
      flash(`Done: "${displayTitle}"`, restore ? { label: 'Undo', run: restore } : undefined);
    },
    [fileCapture, flash],
  );

  const handleRouteCapture = useCallback(
    async (capture: Capture, payload: RouteCapturePayload) => {
      const { destination, title, detail, projectId, areaId, priority, dueDate, tags } = payload;

      if (destination === 'note') {
        const existingNoteId = noteIdOf(capture.sourceId);
        let targetNoteId = existingNoteId;
        if (targetNoteId === undefined) {
          const md = [
            `# ${title}`,
            '',
            detail,
            tags.length > 0 ? `\nTags: ${tags.map((t) => `#${t}`).join(' ')}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          const created = await viewProps.data.createNote(title, md);
          if (created) {
            targetNoteId = created.id;
            if (typeof viewProps.data.addTag === 'function') {
              for (const tag of tags) {
                await viewProps.data.addTag(created.id, tag);
              }
            }
          }
        }
        const resource: ParaResource = {
          id: newParaId('res'),
          title,
          type: 'Note',
          status: 'In Progress',
          content: detail || undefined,
          noteId: targetNoteId,
          projectIds: projectId ? [projectId] : [],
          areaIds: areaId ? [areaId] : [],
          sourceId: capture.sourceId ?? `inbox:${capture.id}`,
        };
        const undoFn = fileCapture(capture, (current) => ({
          ...current,
          resources: [resource, ...current.resources],
        }));
        setExpandedId((cur) => (cur === `cap-${capture.id}` ? null : cur));
        const entryId = `done-${Date.now().toString(36)}-${capture.id}`;
        const restore = undoFn
          ? () => {
              undoFn();
              setDoneEntries((prev) => prev.filter((e) => e.id !== entryId));
            }
          : undefined;
        setDoneEntries((prev) => [
          { id: entryId, title, subtitle: 'Saved as Note', at: new Date().toISOString(), restore },
          ...prev.slice(0, 99),
        ]);
        flash(`Saved "${title}" as Note`, restore ? { label: 'Undo', run: restore } : undefined);
        return;
      }

      if (destination === 'project') {
        const project: ParaProject = {
          id: newParaId('proj'),
          name: title,
          outcome: detail || '',
          status: 'Active',
          areaIds: areaId ? [areaId] : [],
          deadline: dueDate,
          priority,
          inWorkHub: true,
          sourceId: `inbox:${capture.id}`,
        };
        const undoFn = fileCapture(capture, (current) => ({
          ...current,
          projects: [project, ...current.projects],
        }));
        setExpandedId((cur) => (cur === `cap-${capture.id}` ? null : cur));
        const entryId = `done-${Date.now().toString(36)}-${capture.id}`;
        const restore = undoFn
          ? () => {
              undoFn();
              setDoneEntries((prev) => prev.filter((e) => e.id !== entryId));
            }
          : undefined;
        setDoneEntries((prev) => [
          { id: entryId, title, subtitle: 'Created Project', at: new Date().toISOString(), restore },
          ...prev.slice(0, 99),
        ]);
        flash(`Created project "${title}"`, restore ? { label: 'Undo', run: restore } : undefined);
        return;
      }

      const task: ParaTask = {
        id: newParaId('task'),
        title,
        status: 'Next',
        priority,
        energy: 'Medium',
        deadline: dueDate,
        projectId,
        areaId,
        tags: tags.length > 0 ? tags : undefined,
        context: detail || undefined,
        sourceId: `inbox:${capture.id}`,
      };
      const undoFn = fileCapture(capture, (current) => ({
        ...current,
        tasks: [task, ...current.tasks],
      }));
      setExpandedId((cur) => (cur === `cap-${capture.id}` ? null : cur));
      const entryId = `done-${Date.now().toString(36)}-${capture.id}`;
      const restore = undoFn
        ? () => {
            undoFn();
            setDoneEntries((prev) => prev.filter((e) => e.id !== entryId));
          }
        : undefined;
      setDoneEntries((prev) => [
        { id: entryId, title, subtitle: 'Moved to Task', at: new Date().toISOString(), restore },
        ...prev.slice(0, 99),
      ]);
      flash(`Moved "${title}" to Tasks`, restore ? { label: 'Undo', run: restore } : undefined);
    },
    [fileCapture, flash, viewProps.data],
  );

  const handleTaskStatusChange = useCallback(
    (taskId: string, nextStatus: ParaTask['status']) => {
      const target = para.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const prevStatus = target.status;
      setPara((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, status: nextStatus } : t)),
      }));
      const undoAction: UndoAction = {
        label: 'Undo',
        run: () => {
          setPara((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, status: prevStatus } : t)),
          }));
        },
      };
      flash(
        nextStatus === 'Done'
          ? `Completed "${target.title}"`
          : `Moved "${target.title}" to ${nextStatus}`,
        undoAction,
      );
    },
    [flash, para.tasks, setPara],
  );

  const handleAddWaitingTask = useCallback(
    (title: string, dueDate?: string) => {
      const task: ParaTask = {
        id: newParaId('task'),
        title,
        status: 'Waiting',
        priority: 'P2',
        energy: 'Low',
        deadline: dueDate,
      };
      setPara((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
      flash(`Added waiting item "${title}"`);
    },
    [flash, setPara],
  );

  const handleDecisionResolved = useCallback(
    (itemId: string, text: string, conflict?: boolean) => {
      decisions.recordDecisionOutcome(text, conflict);
      flash(text);
      if (!conflict) {
        setExpandedId((cur) => (cur === itemId ? null : cur));
      }
    },
    [decisions, flash],
  );

  const inboxCount = liveDecisions.length + resolvedCaptures.length + inboxTasks.length;
  const approvalsCount = liveDecisions.length;

  const triageNav: readonly SidebarNavItem[] = [
    { id: 'inbox', label: 'Inbox', icon: Inbox, count: inboxCount },
    { id: 'approvals', label: 'Approvals', icon: ShieldCheck, count: approvalsCount },
    { id: 'waiting', label: 'Waiting & Due', icon: Clock, count: waitingDueCount },
  ];

  const briefingsNav: readonly SidebarNavItem[] = [
    { id: 'briefing', label: 'Daily Briefing', icon: Newspaper },
    { id: 'newsletters', label: 'Newsletters', icon: Mail },
    { id: 'watchlists', label: 'Watchlists', icon: Radar },
    { id: 'changes', label: 'What Changed?', icon: History },
  ];

  const archiveNav: readonly SidebarNavItem[] = [
    { id: 'done', label: 'Done', icon: CheckCircle2 },
  ];

  const renderDecisionRow = (decision: SystemDecisionItem) => {
    const isExpanded = expandedId === decision.id;
    const Icon = decision.sourceKind === 'agent_proposal' ? Bot : ShieldCheck;
    return (
      <div key={decision.id} data-testid={`decision-row-${decision.id}`}>
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setExpandedId(isExpanded ? null : decision.id)}
          className={cn(
            'flex w-full items-start gap-3 px-4 py-3 text-left transition-colors',
            isExpanded ? 'bg-surface/60' : 'hover:bg-muted/40',
          )}
        >
          <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">
              {decision.title}
            </span>
            {decision.summary && !isExpanded && (
              <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                {decision.summary}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2.5 pt-0.5 text-xs text-muted-foreground">
            <span className="hidden sm:inline">{decision.sourceLabel}</span>
            <span className="tabular-nums">{formatRelativeTime(decision.at)}</span>
            {isExpanded ? (
              <ChevronDown className="size-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-4" aria-hidden="true" />
            )}
          </div>
        </button>

        {isExpanded && (
          <div
            data-testid="expanded-decision-panel"
            className="border-t border-border bg-surface/40 px-4 py-4"
          >
            <SystemDecisionDetail
              item={decision}
              onDecided={(text, conflict) => handleDecisionResolved(decision.id, text, conflict)}
            />
          </div>
        )}
      </div>
    );
  };

  const renderCaptureRow = (entry: (typeof resolvedCaptures)[number]) => {
    const isExpanded = expandedId === entry.id;
    const kind = entry.capture.kind;
    const Icon =
      kind === 'Voice'
        ? Mic
        : kind === 'Link'
          ? Link2
          : kind === 'Receipt' || entry.noteId !== undefined
            ? Paperclip
            : FileText;

    return (
      <div key={entry.id} data-testid={`capture-row-${entry.capture.id}`}>
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isExpanded}
          onClick={() => setExpandedId(isExpanded ? null : entry.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setExpandedId(isExpanded ? null : entry.id);
            }
          }}
          className={cn(
            'group flex cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors',
            isExpanded ? 'bg-surface/60' : 'hover:bg-muted/40',
          )}
        >
          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">
              {entry.title}
            </span>
            {entry.detail && !isExpanded && (
              <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{entry.detail}</p>
            )}
          </div>

          {!isExpanded && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="hidden shrink-0 items-center gap-1 group-hover:flex"
            >
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() =>
                  void handleRouteCapture(entry.capture, {
                    destination: 'task',
                    title: entry.title,
                    detail: entry.detail,
                    priority: 'P2',
                    tags: [],
                  })
                }
              >
                <CheckSquare className="size-3.5" />
                Task
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() =>
                  void handleRouteCapture(entry.capture, {
                    destination: 'note',
                    title: entry.title,
                    detail: entry.detail,
                    priority: 'P2',
                    tags: [],
                  })
                }
              >
                <BookOpen className="size-3.5" />
                Note
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                title="Mark done"
                aria-label={`Mark ${entry.title} done`}
                onClick={() => handleDoneCapture(entry.capture, entry.title)}
              >
                <Check className="size-3.5 text-muted-foreground hover:text-foreground" />
              </Button>
            </div>
          )}

          <div
            className={cn(
              'flex shrink-0 items-center gap-2 pt-0.5 text-xs text-muted-foreground',
              !isExpanded && 'group-hover:hidden',
            )}
          >
            <span className="tabular-nums">{formatRelativeTime(entry.capture.capturedAt)}</span>
            {isExpanded ? (
              <ChevronDown className="size-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-4" aria-hidden="true" />
            )}
          </div>
        </div>

        {isExpanded && (
          <CaptureInlinePanel
            title={entry.title}
            detail={entry.detail}
            noteId={entry.noteId}
            projects={para.projects}
            areas={para.areas}
            onSaveEdit={(nextTitle, nextDetail) =>
              handleSaveCaptureEdit(entry.capture, nextTitle, nextDetail)
            }
            onRoute={(payload) => handleRouteCapture(entry.capture, payload)}
            onDone={() => handleDoneCapture(entry.capture, entry.title)}
            onOpenNote={viewProps.onOpenNote}
          />
        )}
      </div>
    );
  };

  const showApprovalsInInbox = filter === 'all' || filter === 'approvals';
  const showCapturesInInbox = filter === 'all' || filter === 'captures';
  const showTasksInInbox = filter === 'all' || filter === 'tasks';
  const inboxStreamEmpty =
    (!showApprovalsInInbox || visibleDecisions.length === 0) &&
    (!showCapturesInInbox || visibleCaptures.length === 0) &&
    (!showTasksInInbox || visibleInboxTasks.length === 0);

  const sectionHeading =
    section === 'inbox'
      ? 'Inbox'
      : section === 'approvals'
        ? 'Approvals'
        : section === 'waiting'
          ? 'Waiting & Due'
          : 'Done';

  const renderSidebarGroup = (heading: string, items: readonly SidebarNavItem[]) => (
    <div key={heading} className="space-y-0.5">
      <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
        {heading}
      </div>
      {items.map((item) => {
        const Icon = item.icon;
        const active = section === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            data-testid={`inbox-nav-${item.id}`}
            onClick={() => {
              setSection(item.id);
              setExpandedId(null);
            }}
            className={cn(
              'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors',
              active
                ? 'bg-primary/10 font-medium text-foreground [&>svg]:text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.count !== undefined && item.count > 0 && (
              <span
                data-testid={`inbox-count-${item.id}`}
                className={cn(
                  'shrink-0 text-xs font-medium tabular-nums',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  const mainBody = isEmbeddedFullPage(section) ? (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <Suspense
        fallback={
          <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>
        }
      >
        {section === 'briefing' && <DailyBriefingView {...viewProps} />}
        {section === 'newsletters' && <NewsletterInboxView />}
        {section === 'watchlists' && <TopicWatchlistsView {...viewProps} />}
        {section === 'changes' && <BriefingsView {...viewProps} />}
      </Suspense>
    </div>
  ) : (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {/* Clean 48px Header */}
      <header
        data-testid="inbox-header"
        className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/40 px-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="text-sm font-semibold text-foreground">{sectionHeading}</h1>
          {notice && (
            <span role="status" className="hidden truncate text-xs text-muted-foreground sm:inline">
              {notice}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {undo && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="inbox-undo-btn"
              onClick={() => {
                undo.run();
                setUndo(null);
                setNotice(null);
              }}
              className="h-7 gap-1 px-2 text-xs"
            >
              <Undo2 className="size-3" />
              {undo.label}
            </Button>
          )}

          <div className="relative w-44 sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1.5 size-3.5 text-muted-foreground" />
            <Input
              aria-label="Search inbox"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search…"
              className="h-7 bg-background pl-8 pr-6 text-xs"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          {section === 'approvals' && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={decisions.refresh}
              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={cn('size-3.5', decisions.loading && 'animate-spin')} />
              Refresh
            </Button>
          )}
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {section === 'inbox' && (
          <div className="mx-auto grid w-full max-w-6xl gap-6 px-5 py-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
            {/* Primary incoming column */}
            <div className="min-w-0 space-y-5">
              <InboxCaptureBar onCapture={handleCaptureSubmit} disabled={!capturesReady} />

              <div
                role="tablist"
                aria-label="Filter inbox stream"
                className="flex items-center gap-5 border-b border-border"
              >
                {(
                  [
                    { id: 'all', label: `All (${inboxCount})` },
                    { id: 'approvals', label: `Approvals (${approvalsCount})` },
                    { id: 'captures', label: `Captures (${resolvedCaptures.length})` },
                    { id: 'tasks', label: `Inbox Tasks (${inboxTasks.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === tab.id}
                    data-testid={`inbox-filter-${tab.id}`}
                    onClick={() => setFilter(tab.id)}
                    className={cn(
                      'border-b-2 pb-2 text-xs font-medium transition-colors',
                      filter === tab.id
                        ? 'border-primary text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {inboxStreamEmpty ? (
                <div
                  data-testid="inbox-zero-state"
                  className="rounded-lg border border-dashed border-border px-6 py-10 text-center"
                >
                  <p className="text-sm font-medium text-foreground">
                    {query ? 'No matching items' : 'All caught up'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {query
                      ? 'Try a different search term.'
                      : 'Capture a thought, link, file, or voice memo above—or review your Daily Briefing and Waiting items on the right.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {showApprovalsInInbox && visibleDecisions.length > 0 && (
                    <section aria-label="Needs decision" className="space-y-2">
                      <h2 className="px-1 text-xs font-medium text-muted-foreground">
                        Needs decision ({visibleDecisions.length})
                      </h2>
                      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                        {visibleDecisions.map(renderDecisionRow)}
                      </div>
                    </section>
                  )}

                  {showCapturesInInbox && visibleCaptures.length > 0 && (
                    <section aria-label="Captures" className="space-y-2">
                      <h2 className="px-1 text-xs font-medium text-muted-foreground">
                        Captures ({visibleCaptures.length})
                      </h2>
                      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                        {visibleCaptures.map(renderCaptureRow)}
                      </div>
                    </section>
                  )}

                  {showTasksInInbox && visibleInboxTasks.length > 0 && (
                    <section aria-label="Inbox tasks" className="space-y-2">
                      <h2 className="px-1 text-xs font-medium text-muted-foreground">
                        Unprocessed tasks ({visibleInboxTasks.length})
                      </h2>
                      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                        {visibleInboxTasks.map((task) => (
                          <div
                            key={task.id}
                            className="group flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/40"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                              <CheckSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-foreground">{task.title}</p>
                                {(task.context || task.deadline) && (
                                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                    {[task.deadline ? `Due ${task.deadline}` : null, task.context]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} />
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => handleTaskStatusChange(task.id, 'Next')}
                                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <Play className="size-3" />
                                Next
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => handleTaskStatusChange(task.id, 'Waiting')}
                                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <Clock className="size-3" />
                                Wait
                              </Button>
                              <Button
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Complete ${task.title}`}
                                onClick={() => handleTaskStatusChange(task.id, 'Done')}
                              >
                                <Check className="size-3.5 text-muted-foreground hover:text-foreground" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>

            {/* Live Right Column (Daily Briefing, Due & Waiting, Recent Notes) */}
            <InboxRightRail
              tasks={para.tasks}
              notes={viewProps.data.notes}
              onCompleteTask={(taskId) => handleTaskStatusChange(taskId, 'Done')}
              onOpenNote={viewProps.onOpenNote}
              onNavigateSection={(target) => {
                setSection(target);
                setExpandedId(null);
              }}
            />
          </div>
        )}

        {section === 'approvals' && (
          <div className="mx-auto w-full max-w-4xl space-y-5 px-6 py-6">
            <div className="flex items-center gap-5 border-b border-border">
              <button
                type="button"
                onClick={() => setShowApprovalHistory(false)}
                className={cn(
                  'border-b-2 pb-2 text-xs font-medium transition-colors',
                  !showApprovalHistory
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                Pending ({visibleDecisions.length})
              </button>
              <button
                type="button"
                onClick={() => setShowApprovalHistory(true)}
                className={cn(
                  'border-b-2 pb-2 text-xs font-medium transition-colors',
                  showApprovalHistory
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                All server history
              </button>
            </div>

            {showApprovalHistory ? (
              <ApprovalInbox />
            ) : (
              <>
                {decisions.notices.map((n) => (
                  <p
                    key={n}
                    role="status"
                    className="rounded-md border border-border bg-surface px-3 py-2 text-xs text-muted-foreground"
                  >
                    {n}
                  </p>
                ))}
                {visibleDecisions.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border py-12 text-center">
                    <p className="text-sm font-medium text-foreground">No pending approvals</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Agent proposals, Praxis effects, and system review cards appear here.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                    {visibleDecisions.map(renderDecisionRow)}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {section === 'waiting' && (
          <WaitingDueSection
            tasks={para.tasks}
            searchQuery={search}
            onAddWaitingTask={handleAddWaitingTask}
            onMoveTaskToNext={(id) => handleTaskStatusChange(id, 'Next')}
            onCompleteTask={(id) => handleTaskStatusChange(id, 'Done')}
            onNavigateReminders={() => viewProps.navigateView('reminders-notifications')}
          />
        )}

        {section === 'done' && (
          <div className="mx-auto w-full max-w-4xl space-y-4 px-6 py-6">
            {allDoneEntries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-12 text-center">
                <p className="text-sm font-medium text-foreground">Nothing completed yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Processed captures and resolved approvals from this session appear here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {allDoneEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{entry.title}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{entry.subtitle}</p>
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatRelativeTime(entry.at)}
                    </span>
                    {entry.restore && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={entry.restore}
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="size-3" />
                        Restore
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  // Mobile layout
  if (phone) {
    const mobileTabs: readonly SidebarNavItem[] = [
      { id: 'inbox', label: 'Inbox', icon: Inbox },
      { id: 'approvals', label: 'Approvals', icon: ShieldCheck },
      { id: 'briefing', label: 'Briefing', icon: Newspaper },
      { id: 'waiting', label: 'Waiting', icon: Clock },
    ];
    return (
      <div
        data-testid="inbox-mobile-view"
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{mainBody}</div>
        <nav
          aria-label="Inbox navigation"
          className="grid shrink-0 grid-cols-4 border-t border-border bg-surface/60 text-xs"
        >
          {mobileTabs.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setExpandedId(null);
                }}
                className={cn(
                  'flex h-12 flex-col items-center justify-center gap-0.5 transition-colors',
                  active ? 'font-medium text-primary' : 'text-muted-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                <span className="truncate text-[11px]">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    );
  }

  // Desktop layout: Substantive, honest sidebar + balanced 2-column content
  return (
    <div
      data-testid="inbox-command-perspective"
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      <aside
        aria-label="Inbox navigation"
        data-testid="inbox-sidebar"
        className="hidden w-52 shrink-0 flex-col border-r border-border bg-surface/40 sm:flex"
      >
        <button
          type="button"
          onClick={() => {
            setSection('inbox');
            setExpandedId(null);
          }}
          className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/50"
        >
          <Inbox className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">Inbox</span>
        </button>

        <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
          {renderSidebarGroup('Triage', triageNav)}
          <div className="border-t border-border pt-1">
            {renderSidebarGroup('Briefings & Feeds', briefingsNav)}
          </div>
          <div className="border-t border-border pt-1">
            {renderSidebarGroup('Archive', archiveNav)}
          </div>
        </nav>
      </aside>

      {mainBody}
    </div>
  );
}
