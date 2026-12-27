import { PropertyQueryResults } from '../knowledge/PropertyQueryView';
import { NotePropertyPanel } from '../knowledge/NotePropertyPanel';
import { lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Anchor,
  ArrowLeft,
  ArrowRight,
  Bold,
  BookMarked,
  Brain,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code,
  Compass,
  Eye,
  FileDown,
  FilePlus2,
  FileText,
  Hash,
  Heading2,
  Info,
  Italic,
  Link2,
  ListChecks,
  ListTree,
  PanelRight,
  Paperclip,
  Pencil,
  Plus,
  Quote,
  Search,
  ShieldAlert,
  Sparkles,
  Stamp,
  Tag,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { CoreLink, CoreNote } from '@modulo/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  buttonVariants,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Spinner,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/ui';
import type { Range } from './drills/passage';
import { Markdown } from './Markdown';
import { ViewSwitch, type Shown } from '../chora/ViewSwitch';
import { notesGraph } from './notesGraph';
import { NoteTree } from './NoteTree';
import { parseHeadings } from './outline';
import { noteExcerpt, searchNotes, type NoteSearchResult } from './noteSearch';
import { getNoteDraft, noteText } from './noteDrafts';
import { useNoteTree, type NoteTreeApi } from './noteTree';
import { anchorRef, isAnchored, relativeTime } from './workspaceUtils';
import type { WorkspaceData } from './useCoreWorkspace';
import { usePhoneImmersive } from './mobile/phoneScreen';
import { usePhoneLayout } from './mobile/usePhoneLayout';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type {
  EditorActionContribution,
  NoteFenceContribution,
  NotePanelContribution,
} from './plugins/types';

const LinkCanvas = lazy(() => import('../chora/LinkCanvas'));

interface NotesViewProps {
  /** The links between notes, for the canvas; without them there is only the list. */
  graphLinks?: CoreLink[];
  /** Selects without opening. */
  onPick?: (id: number | null) => void;
  start?: Shown;
  data: WorkspaceData;
  selectedId: number | null;
  onSelect: (id: number) => void;
  editMode: boolean;
  onToggleEdit: (v: boolean) => void;
  searchQuery: string;
  onSearch: (q: string) => void;
  onNewNote: () => void;
  onClearSelection?: () => void;
  /** A stretch of the selected note to show, from `?passage=`. */
  passage?: Range;
  /** Detail-panel sections contributed by plugins (e.g. the Outline). */
  notePanels?: NotePanelContribution[];
  /** ```fence renderers contributed by plugins (e.g. Databases). */
  noteFences?: NoteFenceContribution[];
  /** Editor toolbar actions contributed by plugins (e.g. Insert database). */
  editorActions?: EditorActionContribution[];
}

interface NoteRelation {
  link: CoreLink;
  note: CoreNote;
}

function noteStats(markdown: string): { words: number; chars: number; minutes: number } {
  const cleaned = markdown.replace(/^---[\s\S]*?---\s*/, '').trim();
  const words = cleaned ? cleaned.split(/\s+/).length : 0;
  return { words, chars: cleaned.length, minutes: Math.max(1, Math.round(words / 220)) };
}

export function NotesView({
  data,
  selectedId,
  onSelect,
  editMode,
  onToggleEdit,
  searchQuery,
  onSearch,
  onNewNote,
  onClearSelection,
  passage,
  notePanels = [],
  noteFences = [],
  editorActions = [],
  graphLinks,
  onPick,
  start,
}: NotesViewProps) {
  const partial = data.firstNotes !== undefined;
  const notes = data.firstNotes ?? data.notes;
  const {
    links,
    updateNote,
    deleteNote,
    anchorNote,
    addTag,
    removeTag,
    createLink,
    removeLink,
  } = data;

  const [mobileDetailOpen, setMobileDetailOpen] = useState(selectedId !== null);
  useEffect(() => {
    if (selectedId !== null) setMobileDetailOpen(true);
  }, [selectedId]);
  const [infoOpen, setInfoOpen] = useState(false);
  const [desktopInspectorOpen, setDesktopInspectorOpen] = useState(() => {
    try {
      return localStorage.getItem('modulo-notes-inspector-open') !== 'false';
    } catch {
      return true;
    }
  });
  const toggleDesktopInspector = () => {
    setDesktopInspectorOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('modulo-notes-inspector-open', String(next));
      } catch {
        /* ignore storage errors */
      }
      return next;
    });
  };
  const [trashTarget, setTrashTarget] = useState<CoreNote | null>(null);
  const [contextMenu, setContextMenu] = useState<{ note: CoreNote; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const openNoteContextMenu = (e: React.MouseEvent, target: CoreNote) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 192;
    const menuH = 172;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 8));
    setContextMenu({ note: target, x, y });
  };

  const wholeTree = useNoteTree(notes);
  const tree = useMemo(() => (partial ? { ...wholeTree, move: () => {} } : wholeTree), [partial, wholeTree]);

  const note = useMemo(
    () => (selectedId === null ? notes[0] ?? null : notes.find((n) => n.id === selectedId) ?? null),
    [notes, selectedId],
  );

  const searchResults = useMemo(() => searchNotes(notes, searchQuery), [notes, searchQuery]);

  const outgoingLinks = useMemo<NoteRelation[]>(() => {
    if (!note) return [];
    return links
      .filter((l) => l.sourceNoteId === note.id)
      .map((link) => ({ link, note: notes.find((n) => n.id === link.targetNoteId) }))
      .filter((relation): relation is NoteRelation => Boolean(relation.note));
  }, [links, notes, note]);

  const backlinkLinks = useMemo<NoteRelation[]>(() => {
    if (!note) return [];
    return links
      .filter((l) => l.targetNoteId === note.id)
      .map((link) => ({ link, note: notes.find((n) => n.id === link.sourceNoteId) }))
      .filter((relation): relation is NoteRelation => Boolean(relation.note));
  }, [links, notes, note]);

  const outgoing = useMemo(() => outgoingLinks.map(({ note: linkedNote }) => linkedNote), [outgoingLinks]);

  const openNote = (id: number) => {
    onSelect(id);
    setMobileDetailOpen(true);
  };

  const createFromLink = async (title: string) => {
    if (partial) return;
    const created = await data.createNote(title);
    if (created) {
      openNote(created.id);
      onToggleEdit(true);
    }
  };

  const addChild = async (parentId: number) => {
    const created = await data.createNote();
    if (created) {
      tree.setParent(created.id, parentId);
      tree.expand(parentId);
      openNote(created.id);
      onToggleEdit(true);
    }
  };

  const handleConfirmDelete = () => {
    const target = trashTarget;
    if (!target) return;
    setTrashTarget(null);
    if (note && target.id === note.id) {
      setInfoOpen(false);
      setMobileDetailOpen(false);
      onClearSelection?.();
    }
    void deleteNote(target.id);
  };

  const showDetailOnMobile = mobileDetailOpen && note != null;
  const phoneLayout = usePhoneLayout();
  usePhoneImmersive('notes', phoneLayout && showDetailOnMobile);

  const wide = useMediaQuery('(min-width: 1024px)', true);
  const infoPanelProps = note
    ? {
        note,
        outgoing,
        allNotes: notes,
        notePanels,
        onSelect: openNote,
        onCreateLink: (targetId: number) => createLink(note.id, targetId),
        onRemoveLink: (linkId: string) => {
          void removeLink(linkId);
        },
        onLinksChanged: data.refresh,
        outgoingLinks,
        backlinkLinks,
      }
    : null;

  const shownIds = useMemo(
    () => (searchQuery.trim() ? searchResults.map((one) => String(one.note.id)) : undefined),
    [searchQuery, searchResults],
  );

  const content = (form: Shown) => (
    <div className="flex h-full min-h-0 w-full flex-1 animate-fade-in overflow-hidden bg-background">
      <NoteListColumn
        className={cn('w-full md:w-64', showDetailOnMobile ? 'hidden md:flex' : 'flex')}
        notes={notes}
        searchResults={searchResults}
        tree={tree}
        selectedId={note?.id ?? selectedId}
        loading={data.loading}
        partial={partial}
        searchQuery={searchQuery}
        onSearch={onSearch}
        onNewNote={onNewNote}
        onSelect={openNote}
        onAddChild={addChild}
        onNoteContextMenu={openNoteContextMenu}
        onDeleteNote={(target) => setTrashTarget(target)}
      />

      <div className={cn('min-h-0 min-w-0 flex-1 flex-col overflow-hidden', showDetailOnMobile ? 'flex' : 'hidden md:flex')}>
        {note ? (
          <NoteDocumentEditor
            key={note.id}
            note={note}
            editMode={editMode}
            passage={note.id === selectedId ? passage : undefined}
            onToggleEdit={onToggleEdit}
            onPropertySaved={() => void data.refresh()}
            onSave={(title, body) => updateNote(note.id, { title, content: body, markdownContent: body })}
            onSelectNote={openNote}
            allNotes={notes}
            onBack={() => setMobileDetailOpen(false)}
            inspectorOpen={wide ? desktopInspectorOpen : infoOpen}
            onToggleInspector={() => {
              if (wide) toggleDesktopInspector();
              else setInfoOpen(true);
            }}
            onAddTag={(name) => addTag(note.id, name)}
            onRemoveTag={(tagId) => removeTag(note.id, tagId)}
            onAnchor={() => anchorNote(note.id)}
            onCreateNote={createFromLink}
            noteFences={noteFences}
            editorActions={editorActions}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6">
            {data.loading ? (
              <Spinner className="size-5 text-muted-foreground" />
            ) : (
              <EmptyState
                icon={<NoteGlyph />}
                title={notes.length ? 'Note unavailable' : 'No notes yet'}
                description={
                  notes.length
                    ? 'This note may be in Trash. Choose a note from the list or open Recovery.'
                    : 'Create your first note to start building your knowledge base.'
                }
                action={
                  <Button size="sm" variant="primary" onClick={onNewNote}>
                    New note
                  </Button>
                }
              />
            )}
          </div>
        )}
      </div>

      {/* ≥lg: collapsible docked right inspector */}
      {infoPanelProps && wide && desktopInspectorOpen && form !== 'split' && (
        <NoteInspector {...infoPanelProps} className="hidden lg:flex" />
      )}

      {/* <lg: same inspector in a right-hand sheet */}
      {infoPanelProps && (
        <Sheet open={infoOpen} onOpenChange={setInfoOpen}>
          <SheetContent side="right" className="w-full gap-0 bg-surface p-0 sm:w-80 sm:max-w-80">
            <SheetHeader className="border-b border-border px-4 py-3 text-left">
              <SheetTitle className="text-sm">Note details</SheetTitle>
              <SheetDescription className="sr-only">
                Outline, links, tags, and extensions for the selected note
              </SheetDescription>
            </SheetHeader>
            <NoteInspector {...infoPanelProps} className="flex w-full border-l-0" />
          </SheetContent>
        </Sheet>
      )}

      {/* Right-click context menu for notes */}
      {contextMenu && (
        <div
          role="menu"
          aria-label={`Actions for ${contextMenu.note.title || 'Untitled Note'}`}
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 min-w-44 rounded-lg border border-border bg-surface p-1 text-xs shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openNote(contextMenu.note.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-surface-2"
          >
            <FileText className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Open note
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = contextMenu.note.id;
              setContextMenu(null);
              void addChild(id);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-surface-2"
          >
            <Plus className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Add subnote
          </button>
          {!isAnchored(contextMenu.note) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const id = contextMenu.note.id;
                setContextMenu(null);
                void anchorNote(id);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-surface-2"
            >
              <Anchor className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Anchor to chain
            </button>
          )}
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = contextMenu.note;
              setContextMenu(null);
              setTrashTarget(target);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-destructive transition-colors hover:bg-destructive/10"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            Move to Trash
          </button>
        </div>
      )}

      {/* Shared Move to Trash confirmation dialog */}
      <AlertDialog open={trashTarget !== null} onOpenChange={(open) => { if (!open) setTrashTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move “{trashTarget?.title || 'Untitled Note'}” to Trash?</AlertDialogTitle>
            <AlertDialogDescription>
              The note moves to Trash on this device. You can restore it with its links from Recovery.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={handleConfirmDelete}>
              Move to Trash
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );

  if (!graphLinks) return content('list');
  return (
    <ViewSwitch
      fill
      label="Notes"
      start={start}
      bar={!(phoneLayout && showDetailOnMobile)}
      list={content}
      canvas={(show) => (
        <NotesCanvas
          notes={notes}
          links={graphLinks}
          shown={shownIds}
          selectedId={note?.id ?? null}
          onPick={onPick ?? openNote}
          onOpen={(id) => {
            openNote(id);
            show('list');
          }}
        />
      )}
    />
  );
}

function NotesCanvas({
  notes,
  links,
  shown,
  selectedId,
  onPick,
  onOpen,
}: {
  notes: CoreNote[];
  links: CoreLink[];
  shown?: string[];
  selectedId: number | null;
  onPick: (id: number) => void;
  onOpen: (id: number) => void;
}) {
  const graph = useMemo(() => notesGraph(notes, links), [notes, links]);
  return (
    <LinkCanvas
      fill
      label="Links between notes"
      graph={graph}
      shown={shown}
      selected={selectedId === null ? null : String(selectedId)}
      onSelect={(id) => {
        if (id !== null) onPick(Number(id));
      }}
      onOpen={(id) => onOpen(Number(id))}
      empty="Create a few notes and link them to see them here."
    />
  );
}

function NoteGlyph() {
  return (
    <svg viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <path
        d="M3 1.5h9a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1v-10a1 1 0 011-1z"
        stroke="currentColor"
        strokeWidth={1.2}
        fill="none"
      />
      <path d="M4 5h7M4 7.5h7M4 10h4" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" />
    </svg>
  );
}

// ── Note list column ───────────────────────────────────────────────────────

interface NoteListColumnProps {
  partial: boolean;
  notes: CoreNote[];
  searchResults: NoteSearchResult[];
  tree: NoteTreeApi;
  selectedId: number | null;
  loading: boolean;
  searchQuery: string;
  onSearch: (q: string) => void;
  onNewNote: () => void;
  onSelect: (id: number) => void;
  onAddChild: (parentId: number) => void;
  onNoteContextMenu: (e: React.MouseEvent, note: CoreNote) => void;
  onDeleteNote: (note: CoreNote) => void;
  className?: string;
}

function NoteListColumn({
  notes,
  searchResults,
  tree,
  selectedId,
  loading,
  partial,
  searchQuery,
  onSearch,
  onNewNote,
  onSelect,
  onAddChild,
  onNoteContextMenu,
  onDeleteNote,
  className,
}: NoteListColumnProps) {
  const [listMode, setListMode] = useState<'tree' | 'recent'>('tree');
  const searching = searchQuery.trim().length > 0;

  const recentNotes = useMemo(
    () =>
      [...notes].sort((a, b) => {
        const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
        const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
        return tb - ta || b.id - a.id;
      }),
    [notes],
  );

  return (
    <div className={cn('shrink-0 flex-col overflow-hidden border-r border-border bg-surface/35', className)}>
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 phone:hidden">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold tracking-tight text-foreground">Notes</span>
          <span className="rounded-full bg-surface-2 px-1.5 py-0.2 text-xxs tabular-nums text-muted-foreground">
            {partial ? '…' : notes.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            variant={listMode === 'tree' ? 'secondary' : 'ghost'}
            size="icon-sm"
            className="h-7 w-7"
            onClick={() => setListMode('tree')}
            aria-label="Tree view"
            title="Hierarchy tree"
          >
            <ListTree className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant={listMode === 'recent' ? 'secondary' : 'ghost'}
            size="icon-sm"
            className="h-7 w-7"
            onClick={() => setListMode('recent')}
            aria-label="Recent view"
            title="Recently updated"
          >
            <Clock className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7"
            onClick={onNewNote}
            aria-label="New note"
            title="New note"
          >
            <Plus className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="shrink-0 px-2.5 py-2 phone:px-3 phone:pt-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground coarse:left-3 coarse:size-4"
          />
          <Input
            value={searchQuery}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Filter notes…"
            aria-label="Search notes"
            className={cn(
              'h-8 border-border/70 bg-background/80 pl-8 text-xs coarse:h-12 coarse:pl-9 coarse:text-[15px]',
              searchQuery && 'pr-8',
            )}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearch('')}
              aria-label="Clear note search"
              className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-3 hover:text-foreground coarse:size-9"
            >
              <X className="size-3 coarse:size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {searching && (
          <p className="mt-1 px-0.5 text-xxs text-muted-foreground" aria-live="polite">
            {searchResults.length} {searchResults.length === 1 ? 'match' : 'matches'}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {loading && notes.length === 0 ? (
          <div className="flex flex-col gap-1.5 px-1 pt-1" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-md" />
            ))}
          </div>
        ) : (searching ? searchResults.length === 0 : notes.length === 0) ? (
          <p className="px-2 pt-3 text-xs text-muted-foreground">
            {partial ? 'Loading all notes…' : searching ? 'No notes match your search.' : 'No notes yet.'}
          </p>
        ) : searching ? (
          <div className="space-y-0.5">
            {searchResults.map(({ note, excerpt }) => (
              <NoteRow
                key={note.id}
                note={note}
                excerpt={excerpt}
                selected={note.id === selectedId}
                onSelect={onSelect}
                onContextMenu={onNoteContextMenu}
              />
            ))}
          </div>
        ) : listMode === 'recent' ? (
          <div className="space-y-0.5">
            {recentNotes.map((n) => (
              <NoteRow
                key={n.id}
                note={n}
                selected={n.id === selectedId}
                onSelect={onSelect}
                onContextMenu={onNoteContextMenu}
              />
            ))}
          </div>
        ) : (
          <NoteTree
            tree={tree}
            selectedId={selectedId}
            onSelect={onSelect}
            onAddChild={onAddChild}
            onNoteContextMenu={onNoteContextMenu}
            onDeleteNote={onDeleteNote}
          />
        )}
      </div>
    </div>
  );
}

function NoteRow({
  note,
  excerpt = noteExcerpt(note),
  selected,
  onSelect,
  onContextMenu,
}: {
  note: CoreNote;
  excerpt?: string;
  selected: boolean;
  onSelect: (id: number) => void;
  onContextMenu?: (e: React.MouseEvent, note: CoreNote) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(note.id)}
      onContextMenu={(e) => onContextMenu?.(e, note)}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left transition-colors',
        'coarse:min-h-touch coarse:px-3 coarse:text-[15px] coarse:active:bg-surface-2',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        selected ? 'bg-surface-3 text-foreground' : 'hover:bg-surface-2',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn('min-w-0 flex-1 truncate text-[13px]', selected ? 'font-medium text-foreground' : 'text-subtle-foreground')}>
            {note.title || 'Untitled Note'}
          </span>
          {note.updatedAt && (
            <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{relativeTime(note.updatedAt)}</span>
          )}
        </span>
        {excerpt && <span className="mt-0.5 block line-clamp-1 text-xxs leading-relaxed text-muted-foreground">{excerpt}</span>}
      </span>
      {isAnchored(note) && (
        <span className="size-[5px] shrink-0 rounded-full bg-success" role="img" aria-label="Anchored on-chain" />
      )}
    </button>
  );
}

// ── Document Editor ──────────────────────────────────────────────────────────

interface NoteDocumentEditorProps {
  note: CoreNote;
  passage?: Range;
  editMode: boolean;
  onToggleEdit: (v: boolean) => void;
  onSave: (title: string, content: string) => Promise<boolean | void>;
  onPropertySaved: () => void;
  onSelectNote: (id: number) => void;
  allNotes: CoreNote[];
  onBack: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onAddTag: (name: string) => void;
  onRemoveTag: (tagId: string) => void;
  onAnchor: () => void;
  onCreateNote: (title: string) => void;
  noteFences: NoteFenceContribution[];
  editorActions: EditorActionContribution[];
}

function NoteDocumentEditor({
  note,
  passage,
  editMode,
  onToggleEdit,
  onSave,
  onPropertySaved,
  onSelectNote,
  allNotes,
  onBack,
  inspectorOpen,
  onToggleInspector,
  onAddTag,
  onRemoveTag,
  onAnchor,
  onCreateNote,
  noteFences,
  editorActions,
}: NoteDocumentEditorProps) {
  const draft = getNoteDraft(note, (text) => onSave(text.title, text.content));
  const { title, content, status, local } = useSyncExternalStore(draft.subscribe, draft.getSnapshot);
  const setTitle = (value: string) => draft.change({ title: value });
  const setContent = (value: string) => draft.change({ content: value });
  const flush = () => {
    void draft.flush();
  };
  useEffect(() => {
    draft.accept(noteText(note));
  }, [draft, note]);
  useEffect(() => () => {
    void draft.flush();
  }, [draft]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [addingTag, setAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState('');

  const stats = useMemo(() => noteStats(content), [content]);

  const insertAtCursor = (text: string, cursorBack = 0) => {
    const ta = textareaRef.current;
    const start = ta?.selectionStart ?? content.length;
    const end = ta?.selectionEnd ?? content.length;
    const next = content.slice(0, start) + text + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      const pos = start + text.length - cursorBack;
      ta?.focus();
      ta?.setSelectionRange(pos, pos);
    });
  };

  const wrapSelection = (before: string, after = before, placeholder = 'text') => {
    const ta = textareaRef.current;
    const start = ta?.selectionStart ?? content.length;
    const end = ta?.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || placeholder;
    const next = content.slice(0, start) + before + selected + after + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const commitInlineTag = () => {
    const cleaned = tagInput.trim().replace(/^#/, '');
    if (cleaned) onAddTag(cleaned);
    setTagInput('');
    setAddingTag(false);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Slim top utility bar */}
      <div className="-mt-safe-top flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-surface/50 px-3 pt-safe-top phone:h-auto phone:min-h-14 phone:gap-0.5 phone:px-1 md:mt-0 md:px-4 md:pt-0">
        <div className="flex min-w-0 flex-1 items-center gap-2 phone:gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden phone:size-12"
            onClick={onBack}
            aria-label="Back to note list"
          >
            <ChevronLeft aria-hidden="true" className="phone:size-5" />
          </Button>

          <div className="hidden min-w-0 items-center gap-2 text-xxs text-muted-foreground sm:flex">
            {note.updatedAt && <span className="truncate">Edited {relativeTime(note.updatedAt)}</span>}
            <span>·</span>
            <span className="tabular-nums">{stats.words} {stats.words === 1 ? 'word' : 'words'}</span>
            {stats.words > 40 && (
              <>
                <span>·</span>
                <span className="tabular-nums">{stats.minutes} min read</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            role="status"
            className={cn(
              'text-xxs',
              status === 'Save failed' ? 'font-medium text-destructive' : 'text-muted-foreground',
              status === 'Saved' && 'phone:hidden',
            )}
          >
            {status}
          </span>
          {(status === 'Save failed' || status === 'Unsaved') && (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={flush}>
              Retry save
            </Button>
          )}

          <Tabs
            className="phone:hidden"
            value={editMode ? 'edit' : 'preview'}
            onValueChange={(v) => {
              if (v === 'preview') flush();
              onToggleEdit(v === 'edit');
            }}
          >
            <TabsList className="h-7 p-0.5">
              <TabsTrigger value="edit" aria-controls={undefined} className="px-2.5 py-0.5 text-xs">
                Edit
              </TabsTrigger>
              <TabsTrigger value="preview" aria-controls={undefined} className="px-2.5 py-0.5 text-xs">
                Preview
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <Button
            variant="ghost"
            size="icon-sm"
            className="hidden phone:inline-flex phone:size-12 phone:[&_svg]:size-5"
            aria-label={editMode ? 'Preview note' : 'Edit note'}
            onClick={() => {
              if (editMode) flush();
              onToggleEdit(!editMode);
            }}
          >
            {editMode ? <Eye aria-hidden="true" /> : <Pencil aria-hidden="true" />}
          </Button>

          {isAnchored(note) ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="h-7 w-7 text-success hover:bg-success/10 hover:text-success phone:size-12"
                  aria-label="Anchored on-chain"
                  title="Anchored on-chain"
                >
                  <Anchor className="size-3.5" aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-3">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-success">
                  <Check className="size-3.5" aria-hidden="true" />
                  Anchored on-chain
                </div>
                <p className="break-all font-mono text-xxs leading-relaxed text-muted-foreground">
                  {anchorRef(note) ?? 'recorded'}
                </p>
              </PopoverContent>
            </Popover>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7 text-muted-foreground hover:text-foreground phone:size-12"
              onClick={onAnchor}
              aria-label="Anchor to chain"
              title="Anchor to chain"
            >
              <Anchor className="size-3.5" aria-hidden="true" />
            </Button>
          )}

          <Button
            variant={inspectorOpen ? 'secondary' : 'ghost'}
            size="icon-sm"
            className="h-7 w-7 phone:size-12 phone:[&_svg]:size-5"
            onClick={onToggleInspector}
            aria-label="Note details"
            title={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
          >
            <PanelRight className="hidden size-3.5 lg:block" aria-hidden="true" />
            <Info className="size-4 lg:hidden" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {!local && (
        <p role="alert" className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive">
          Draft recovery is unavailable. Keep this page open until the note is saved.
        </p>
      )}

      {/* Pinned document header + single scrollable body region */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="mx-auto w-full max-w-3xl shrink-0 px-5 pt-5 phone:px-4 phone:pt-3.5 md:px-10 md:pt-6">
          {/* Document title */}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={flush}
            placeholder="Untitled Note"
            aria-label="Note title"
            className="w-full bg-transparent text-2xl font-bold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50 phone:text-xl"
          />

          {/* Compact inline tags bar */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {(note.tags ?? []).map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xxs font-medium text-muted-foreground"
              >
                <Hash className="size-2.5 text-muted-foreground/70" aria-hidden="true" />
                <span>{tag.name}</span>
                <button
                  type="button"
                  onClick={() => onRemoveTag(tag.id)}
                  aria-label={`Remove tag ${tag.name}`}
                  className="rounded p-0.5 text-muted-foreground/70 transition-colors hover:bg-surface-3 hover:text-foreground"
                >
                  <X className="size-2.5" aria-hidden="true" />
                </button>
              </span>
            ))}

            {addingTag ? (
              <input
                autoFocus
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onBlur={commitInlineTag}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitInlineTag();
                  } else if (e.key === 'Escape') {
                    setTagInput('');
                    setAddingTag(false);
                  }
                }}
                placeholder="tag-name"
                aria-label="New inline tag"
                className="h-5 w-28 rounded-md border border-border bg-surface px-1.5 text-xxs text-foreground outline-none focus:border-primary"
              />
            ) : (
              <button
                type="button"
                onClick={() => setAddingTag(true)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xxs text-muted-foreground/80 transition-colors hover:bg-surface-2 hover:text-foreground"
              >
                <Tag className="size-2.5" aria-hidden="true" />
                <span>Add tag</span>
              </button>
            )}
          </div>

          {/* Embedded Obsidian/Notion-style Properties panel */}
          <div className="mt-2.5">
            <NotePropertyPanel
              key={note.id}
              embedded
              noteId={note.id}
              content={content}
              notes={allNotes}
              contentBusy={status !== 'Saved'}
              onSaved={(next) => {
                draft.accept({ title, content: next });
                onPropertySaved();
              }}
            />
          </div>

          {/* Edit mode formatting micro-bar + consolidated plugin Insert menu */}
          {editMode && (
            <div className="mt-3 flex flex-wrap items-center gap-0.5 border-y border-border/50 py-1">
              <FormatBtn label="Heading" onClick={() => insertAtCursor('\n## ', 0)}>
                <Heading2 className="size-3.5" aria-hidden="true" />
              </FormatBtn>
              <FormatBtn label="Bold" onClick={() => wrapSelection('**', '**', 'bold')}>
                <Bold className="size-3.5" aria-hidden="true" />
              </FormatBtn>
              <FormatBtn label="Italic" onClick={() => wrapSelection('*', '*', 'italic')}>
                <Italic className="size-3.5" aria-hidden="true" />
              </FormatBtn>
              <FormatBtn label="Inline code" onClick={() => wrapSelection('`', '`', 'code')}>
                <Code className="size-3.5" aria-hidden="true" />
              </FormatBtn>
              <FormatBtn label="Checklist item" onClick={() => insertAtCursor('\n- [ ] ', 0)}>
                <ListChecks className="size-3.5" aria-hidden="true" />
              </FormatBtn>
              <FormatBtn label="Wiki link" onClick={() => insertAtCursor('[[]]', 2)}>
                <Link2 className="size-3.5" aria-hidden="true" />
              </FormatBtn>

              {editorActions.length > 0 && (
                <div className="ml-auto">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <FilePlus2 className="size-3.5" aria-hidden="true" />
                        Insert
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-h-72 min-w-52 overflow-y-auto">
                      {editorActions.map((action) => {
                        const Icon = action.icon;
                        return (
                          <DropdownMenuItem
                            key={action.id}
                            onSelect={() => action.run({ insertAtCursor: (text) => insertAtCursor(text) })}
                          >
                            <Icon className="size-3.5" aria-hidden="true" />
                            {action.label}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Single independent scrollable writing/reading body */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {editMode ? (
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onBlur={flush}
              placeholder="Start writing in Markdown… Use [[Note Title]] to link notes."
              aria-label="Note content (Markdown)"
              className="mx-auto block h-full w-full max-w-3xl resize-none overflow-y-auto overscroll-contain bg-transparent px-5 pb-12 pt-4 font-mono text-sm leading-[1.8] text-foreground/90 outline-none [tab-size:2] placeholder:text-muted-foreground/50 phone:px-4 phone:text-[15px] phone:leading-[1.7] md:px-10"
            />
          ) : (
            <div className="h-full overflow-y-auto overscroll-contain">
              <div className="mx-auto w-full max-w-3xl px-5 pb-12 pt-4 phone:px-4 md:px-10">
                <Markdown
                  content={content}
                  passage={passage}
                  notes={allNotes}
                  onSelectNote={onSelectNote}
                  onCreateNote={onCreateNote}
                  fences={[
                    ...noteFences,
                    {
                      language: 'property-query',
                      component: ({ source }: { source: string }) =>
                        /^[0-9a-f-]{36}$/.test(source.trim()) ? (
                          <PropertyQueryResults id={source.trim()} />
                        ) : (
                          <p>Invalid saved query ID.</p>
                        ),
                    },
                  ]}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FormatBtn({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
    >
      {children}
    </button>
  );
}

// ── Zero-Redundancy 3-Tab Right Inspector ────────────────────────────────────

interface ToolDescriptor {
  label?: string;
  description: string;
  group: 'AI & Research' | 'Workflow' | 'Export & Verification' | 'Other';
  icon: typeof Brain;
}

const TOOL_META: Record<string, ToolDescriptor> = {
  'ai-summary': { label: 'AI Summary', description: 'Generate a concise summary', group: 'AI & Research', icon: Brain },
  'knowledge-search': { label: 'Ask Modulo', description: 'Semantic search & Q&A', group: 'AI & Research', icon: Search },
  'explore-note': { label: 'Explore', description: 'Start a research session', group: 'AI & Research', icon: Compass },
  'note-tasks': { label: 'Note Tasks', description: 'Tasks linked to this note', group: 'Workflow', icon: CheckSquare },
  'audit-checklist': { label: 'Checklist Progress', description: 'Track markdown checklists', group: 'Workflow', icon: ListChecks },
  'attachment-text': { label: 'Document Text', description: 'Extract text from files', group: 'Workflow', icon: FileText },
  citations: { label: 'Citations', description: 'Bibliography & integrity', group: 'Workflow', icon: BookMarked },
  'source-check': { label: 'Source Check', description: 'Flag unsupported claims', group: 'Workflow', icon: Quote },
  'related-findings': { label: 'Related Findings', description: 'Matching vuln classes', group: 'Workflow', icon: ShieldAlert },
  'pdf-export': { label: 'Export PDF / ZIP', description: 'Print or download vault', group: 'Export & Verification', icon: FileDown },
  'ipfs-attach': { label: 'IPFS Pin', description: 'Pin snapshot to IPFS', group: 'Export & Verification', icon: Paperclip },
  'timestamp-proofs': { label: 'Timestamp Proof', description: 'SHA-256 verification', group: 'Export & Verification', icon: Stamp },
};

const PRIMARY_TOOL_IDS = ['ai-summary', 'knowledge-search', 'note-tasks', 'pdf-export'] as const;

interface NoteInspectorProps {
  note: CoreNote;
  outgoing: CoreNote[];
  outgoingLinks: NoteRelation[];
  backlinkLinks: NoteRelation[];
  allNotes: CoreNote[];
  notePanels?: NotePanelContribution[];
  onSelect: (id: number) => void;
  onCreateLink: (targetId: number) => void;
  onRemoveLink: (linkId: string) => void;
  onLinksChanged: () => Promise<void>;
  className?: string;
}

function NoteInspector({
  note,
  outgoing,
  outgoingLinks,
  backlinkLinks,
  allNotes,
  notePanels = [],
  onSelect,
  onCreateLink,
  onRemoveLink,
  onLinksChanged,
  className,
}: NoteInspectorProps) {
  const [tab, setTab] = useState<'outline' | 'links' | 'tools'>('outline');
  const [activeToolId, setActiveToolId] = useState<string | null>(null);
  const [selectKey, setSelectKey] = useState(0);

  const linkableNotes = allNotes.filter(
    (n) => n.id !== note.id && !outgoingLinks.some(({ note: linkedNote }) => linkedNote.id === n.id),
  );

  // Route plugin panels into their exact home so nothing duplicates or piles up.
  // Outline is rendered natively in NotesView so it spans the full inspector height
  // and scrolls both Preview headings and the Edit textarea directly.
  const alertPanels = useMemo(() => notePanels.filter((p) => p.id === 'evidence-changed'), [notePanels]);
  const recordBacklinksPanel = useMemo(() => notePanels.find((p) => p.id === 'record-backlinks'), [notePanels]);
  const autoLinkerPanel = useMemo(() => notePanels.find((p) => p.id === 'auto-linker'), [notePanels]);
  const toolPanels = useMemo(
    () =>
      notePanels.filter(
        (p) =>
          p.id !== 'evidence-changed' &&
          p.id !== 'outline' &&
          p.id !== 'record-backlinks' &&
          p.id !== 'auto-linker',
      ),
    [notePanels],
  );

  const headings = useMemo(() => parseHeadings(note.markdownContent ?? note.content ?? ''), [note.content, note.markdownContent]);
  const jumpToHeading = (slug: string, text: string) => {
    const target = document.getElementById(slug);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const ta = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note content (Markdown)"]');
    if (!ta) return;
    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`^#{1,6}\\s+${escaped}\\s*$`, 'm').exec(ta.value);
    if (match && typeof match.index === 'number') {
      ta.focus();
      ta.setSelectionRange(match.index, match.index + match[0].length);
      const beforeLines = ta.value.slice(0, match.index).split('\n').length - 1;
      const lineHeight = parseFloat(getComputedStyle(ta).lineHeight || '24') || 24;
      ta.scrollTop = Math.max(0, beforeLines * lineHeight - 40);
    }
  };
  const activeTool = useMemo(() => toolPanels.find((p) => p.id === activeToolId) ?? null, [activeToolId, toolPanels]);
  const primaryTools = useMemo(
    () =>
      PRIMARY_TOOL_IDS.map((id) => toolPanels.find((p) => p.id === id))
        .filter((p): p is NotePanelContribution => Boolean(p))
        .map((panel) => ({
          panel,
          meta: TOOL_META[panel.id] ?? { label: panel.title, description: 'Tool', group: 'Other' as const, icon: Wrench },
        })),
    [toolPanels],
  );
  const secondaryTools = useMemo(() => {
    const primarySet = new Set<string>(PRIMARY_TOOL_IDS);
    return toolPanels
      .filter((p) => !primarySet.has(p.id))
      .map((panel) => ({
        panel,
        meta: TOOL_META[panel.id] ?? { label: panel.title, description: 'Extension tool', group: 'Other' as const, icon: Wrench },
      }));
  }, [toolPanels]);

  const linkCount = outgoingLinks.length + backlinkLinks.length;

  return (
    <aside
      aria-label="Note inspector"
      className={cn('w-72 shrink-0 flex-col overflow-hidden border-l border-border bg-surface/30', className)}
    >
      {/* Clean 3-tab icon header */}
      <div className="flex h-11 shrink-0 items-center border-b border-border/70 px-2.5">
        <div className={cn('grid w-full gap-0.5 rounded-lg bg-surface-2/80 p-0.5', toolPanels.length > 0 ? 'grid-cols-3' : 'grid-cols-2')}>
          <button
            type="button"
            onClick={() => setTab('outline')}
            className={cn(
              'flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors',
              tab === 'outline' ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <ListTree className="size-3.5" aria-hidden="true" />
            <span>Outline</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('links')}
            className={cn(
              'flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors',
              tab === 'links' ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Link2 className="size-3.5" aria-hidden="true" />
            <span>Links</span>
            {linkCount > 0 && (
              <span className="rounded-full bg-surface-3 px-1 text-xxs tabular-nums text-muted-foreground">
                {linkCount}
              </span>
            )}
          </button>
          {toolPanels.length > 0 && (
            <button
              type="button"
              onClick={() => setTab('tools')}
              className={cn(
                'flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors',
                tab === 'tools' ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>Tools</span>
            </button>
          )}
        </div>
      </div>

      {/* Contextual alerts (only occupy space if non-empty) */}
      {alertPanels.map((entry) => {
        const Comp = entry.component;
        return (
          <div key={entry.id} className="shrink-0 px-3 pt-2 empty:hidden">
            <Comp
              note={note}
              allNotes={allNotes}
              outgoing={outgoing}
              onCreateLink={onCreateLink}
              onSelectNote={onSelect}
              onLinksChanged={onLinksChanged}
            />
          </div>
        );
      })}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* 1. Outline Tab */}
        {tab === 'outline' && (
          <div className="p-3">
            {headings.length === 0 ? (
              <div className="px-2 py-6 text-center">
                <ListTree className="mx-auto mb-2 size-4 text-muted-foreground/50" aria-hidden="true" />
                <p className="text-xs font-medium text-foreground">No headings yet</p>
                <p className="mt-1 text-xxs text-muted-foreground">
                  Add <code className="rounded bg-surface-2 px-1 py-0.5 font-mono">## Heading</code> in your note to build an outline.
                </p>
              </div>
            ) : (
              <nav aria-label="Document outline" className="flex flex-col gap-0.5">
                {headings.map((h, i) => (
                  <button
                    key={`${h.slug}-${i}`}
                    type="button"
                    onClick={() => jumpToHeading(h.slug, h.text)}
                    style={{ paddingLeft: `${(h.level - 1) * 12 + 8}px` }}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-xs transition-colors hover:bg-surface-2 hover:text-foreground',
                      h.level === 1 ? 'font-medium text-foreground' : 'text-muted-foreground',
                    )}
                    title={h.text}
                  >
                    <span className="truncate">{h.text}</span>
                  </button>
                ))}
              </nav>
            )}
          </div>
        )}

        {/* 2. Links Tab (Outgoing + Backlinks + Workspace References + Suggestions) */}
        {tab === 'links' && (
          <div className="divide-y divide-border/60">
            <div className="p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  Outgoing
                </span>
                {outgoingLinks.length > 0 && (
                  <span className="text-xxs tabular-nums text-muted-foreground">{outgoingLinks.length}</span>
                )}
              </div>
              {outgoingLinks.length === 0 ? (
                <p className="text-xs text-muted-foreground/75">No outgoing links yet.</p>
              ) : (
                <div className="space-y-0.5">
                  {outgoingLinks.map(({ link, note: linkedNote }) => (
                    <LinkItem
                      key={link.id}
                      linkId={link.id}
                      note={linkedNote}
                      dir="out"
                      onSelect={onSelect}
                      onRemove={onRemoveLink}
                    />
                  ))}
                </div>
              )}
              {linkableNotes.length > 0 && (
                <NoteLinkPicker
                  key={selectKey}
                  notes={linkableNotes}
                  onPick={(id) => {
                    onCreateLink(id);
                    setSelectKey((k) => k + 1);
                  }}
                />
              )}
            </div>

            <div className="p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  Backlinks
                </span>
                {backlinkLinks.length > 0 && (
                  <span className="text-xxs tabular-nums text-muted-foreground">{backlinkLinks.length}</span>
                )}
              </div>
              {backlinkLinks.length === 0 ? (
                <p className="text-xs text-muted-foreground/75">No notes link here yet.</p>
              ) : (
                <div className="space-y-0.5">
                  {backlinkLinks.map(({ link, note: linkedNote }) => (
                    <LinkItem
                      key={link.id}
                      linkId={link.id}
                      note={linkedNote}
                      dir="in"
                      onSelect={onSelect}
                      onRemove={onRemoveLink}
                    />
                  ))}
                </div>
              )}
            </div>

            {recordBacklinksPanel && (
              <div className="p-3.5">
                <p className="mb-2 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  Workspace references
                </p>
                <recordBacklinksPanel.component
                  note={note}
                  allNotes={allNotes}
                  outgoing={outgoing}
                  onCreateLink={onCreateLink}
                  onSelectNote={onSelect}
                  onLinksChanged={onLinksChanged}
                />
              </div>
            )}

            {autoLinkerPanel && (
              <CollapsibleInspectorSection title="Suggested links">
                <autoLinkerPanel.component
                  note={note}
                  allNotes={allNotes}
                  outgoing={outgoing}
                  onCreateLink={onCreateLink}
                  onSelectNote={onSelect}
                  onLinksChanged={onLinksChanged}
                />
              </CollapsibleInspectorSection>
            )}
          </div>
        )}

        {/* 3. Tools Tab (Clean Categorized Drill-Down Launcher) */}
        {tab === 'tools' && (
          activeTool ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 bg-surface/50 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setActiveToolId(null)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
                >
                  <ChevronLeft className="size-3.5" aria-hidden="true" />
                  Tools
                </button>
                <span className="text-muted-foreground/40">/</span>
                <span className="truncate text-xs font-semibold text-foreground">
                  {TOOL_META[activeTool.id]?.label ?? activeTool.title}
                </span>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3.5">
                <activeTool.component
                  fill
                  note={note}
                  allNotes={allNotes}
                  outgoing={outgoing}
                  onCreateLink={onCreateLink}
                  onSelectNote={onSelect}
                  onLinksChanged={onLinksChanged}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4 p-3">
              {primaryTools.length > 0 && (
                <div>
                  <p className="mb-2 px-1 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                    Quick tools
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {primaryTools.map(({ panel, meta }) => {
                      const Icon = meta.icon;
                      return (
                        <button
                          key={panel.id}
                          type="button"
                          onClick={() => setActiveToolId(panel.id)}
                          className="group/tile flex flex-col items-start gap-2 rounded-xl border border-border/70 bg-surface/50 p-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface"
                        >
                          <span className="flex size-7 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground transition-colors group-hover/tile:bg-primary/10 group-hover/tile:text-primary">
                            <Icon className="size-3.5" aria-hidden="true" />
                          </span>
                          <span className="w-full truncate text-xs font-medium text-foreground">
                            {meta.label ?? panel.title}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {secondaryTools.length > 0 && (
                <div>
                  <p className="mb-1.5 px-1 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                    More tools
                  </p>
                  <div className="divide-y divide-border/40 rounded-xl border border-border/70 bg-surface/35">
                    {secondaryTools.map(({ panel, meta }) => {
                      const Icon = meta.icon;
                      return (
                        <button
                          key={panel.id}
                          type="button"
                          onClick={() => setActiveToolId(panel.id)}
                          className="group/tool flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-surface-2/70"
                        >
                          <Icon className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/tool:text-foreground" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                            {meta.label ?? panel.title}
                          </span>
                          <ChevronRight
                            className="size-3 shrink-0 text-muted-foreground/50 transition-transform group-hover/tool:translate-x-0.5 group-hover/tool:text-muted-foreground"
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )
        )}
      </div>
    </aside>
  );
}

function CollapsibleInspectorSection({
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  badge?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-border/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-2/60"
      >
        <ChevronRight
          className={cn('size-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
          aria-hidden="true"
        />
        <span className="flex-1 text-xxs font-semibold uppercase tracking-wider text-muted-foreground">{title}</span>
        {badge !== undefined && (
          <span className="rounded-full bg-surface-2 px-1.5 py-0.2 text-xxs tabular-nums text-muted-foreground">
            {badge}
          </span>
        )}
      </button>
      {open && <div className="px-4 pb-3.5 pt-0.5">{children}</div>}
    </div>
  );
}

function LinkItem({
  linkId,
  note,
  dir,
  onSelect,
  onRemove,
}: {
  linkId: string;
  note: CoreNote;
  dir: 'out' | 'in';
  onSelect: (id: number) => void;
  onRemove: (linkId: string) => void;
}) {
  const isOut = dir === 'out';
  return (
    <div className="group/link flex w-full items-center gap-1 rounded-md transition-colors hover:bg-surface-2">
      <button
        type="button"
        onClick={() => onSelect(note.id)}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          isOut ? 'text-primary-hover' : 'text-subtle-foreground',
        )}
      >
        {isOut ? (
          <ArrowRight className="size-2.5 shrink-0" aria-hidden="true" />
        ) : (
          <ArrowLeft className="size-2.5 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{note.title || 'Untitled Note'}</span>
      </button>
      <button
        type="button"
        onClick={() => onRemove(linkId)}
        aria-label={`Remove link ${isOut ? 'to' : 'from'} ${note.title || 'Untitled Note'}`}
        title="Remove link"
        className="mr-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-colors hover:bg-surface-3 hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring group-hover/link:opacity-100 coarse:opacity-100"
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </div>
  );
}

const LINK_PICKER_LIMIT = 50;
function NoteLinkPicker({ notes, onPick }: { notes: CoreNote[]; onPick: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    if (!open) return [];
    const needle = query.trim().toLocaleLowerCase();
    const result: CoreNote[] = [];
    for (const candidate of notes) {
      if (!needle || (candidate.title || 'Untitled Note').toLocaleLowerCase().includes(needle)) result.push(candidate);
      if (result.length >= LINK_PICKER_LIMIT) break;
    }
    return result;
  }, [notes, open, query]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Link to note"
          className="mt-1.5 flex h-7 w-full items-center rounded-md border border-dashed border-border px-2 text-left text-xs text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-foreground coarse:h-12"
        >
          + Link to note…
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search notes…"
          aria-label="Search notes to link"
          className="h-8 text-xs"
        />
        <ul role="listbox" aria-label="Notes to link" className="mt-2 max-h-64 overflow-y-auto">
          {matches.map((candidate) => (
            <li key={candidate.id} role="option" aria-selected={false}>
              <button
                type="button"
                onClick={() => {
                  onPick(candidate.id);
                  setOpen(false);
                }}
                className="w-full truncate rounded px-2 py-1.5 text-left text-xs hover:bg-surface-2 coarse:min-h-12"
              >
                {candidate.title || 'Untitled Note'}
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="px-2 py-1.5 text-xs text-muted-foreground">No matching notes.</li>}
        </ul>
        {matches.length === LINK_PICKER_LIMIT && (
          <p className="mt-1 px-2 text-xxs text-muted-foreground">
            Showing the first {LINK_PICKER_LIMIT}; type to narrow.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
