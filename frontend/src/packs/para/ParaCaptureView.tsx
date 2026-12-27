import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Box, FolderKanban, Inbox, ListTodo, Map as MapIcon, Plus } from 'lucide-react';
import { Button, Combobox, Input, ToastAction, cn, useToast } from '@/ui';
import { EmptyPanel, LinkOut, SearchInput, ViewShell } from '../../features/workspace/viewkit';
import { newParaId, type InboxKind, type ParaData, type ParaInboxItem } from '../../features/workspace/para';
import { routeCapture, type ParaDestination } from './paraRouting';
import { useParaStore } from '../../features/workspace/useParaStore';

const KINDS: readonly InboxKind[] = ['Thought', 'Task', 'Idea', 'Link'];

const DESTINATIONS: readonly {
  value: ParaDestination;
  label: string;
  icon: typeof ListTodo;
  variant: 'primary' | 'outline';
}[] = [
  { value: 'task', label: 'Task', icon: ListTodo, variant: 'primary' },
  { value: 'project', label: 'Project', icon: FolderKanban, variant: 'outline' },
  { value: 'area', label: 'Area', icon: MapIcon, variant: 'outline' },
  { value: 'resource', label: 'Resource', icon: Box, variant: 'outline' },
];

export function ParaCaptureView() {
  const [data, persist] = useParaStore();
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [captureKind, setCaptureKind] = useState<InboxKind>('Thought');
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const { toast } = useToast();
  const undoSnapshot = useRef<ParaData | null>(null);

  const capture = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    const rawDetail = detail.trim();
    const inferredKind: InboxKind = /^https?:\/\//i.test(rawDetail) && captureKind === 'Thought' ? 'Link' : captureKind;
    persist((current) => ({
      ...current,
      inbox: [
        {
          id: newParaId('capture'),
          title: trimmed,
          kind: inferredKind,
          detail: rawDetail || undefined,
          capturedAt: new Date().toISOString(),
        },
        ...current.inbox,
      ],
    }));
    setTitle('');
    setDetail('');
  };

  const route = (item: ParaInboxItem, destination: ParaDestination) => {
    const label = DESTINATIONS.find((entry) => entry.value === destination)?.label ?? destination;
    persist((current) => {
      undoSnapshot.current = current;
      return routeCapture(current, item, destination);
    });
    toast({
      title: `Filed as ${label.toLowerCase()}`,
      description: `“${item.title}” moved to ${label.toLowerCase()}s.`,
      action: (
        <ToastAction
          altText={`Undo filing ${item.title} as ${label.toLowerCase()}`}
          onClick={() => {
            const snapshot = undoSnapshot.current;
            if (snapshot) persist(snapshot);
            undoSnapshot.current = null;
          }}
        >
          Undo
        </ToastAction>
      ),
    });
  };

  const inbox = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.inbox.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      return !needle || `${item.title} ${item.detail ?? ''}`.toLowerCase().includes(needle);
    });
  }, [data.inbox, query, kindFilter]);

  return (
    <ViewShell title="Capture & Triage" icon={Inbox}>
      <div className="mx-auto max-w-5xl space-y-4">
        {/* Always-Ready Inline Capture Bar */}
        <form onSubmit={capture} className="space-y-2 rounded-lg border border-border bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Plus className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input
              aria-label="What has your attention?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Capture a thought, task, idea, or link and press Enter…"
              className="h-8 min-w-52 flex-1 border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
            />
            <Combobox
              aria-label="Capture kind"
              value={captureKind}
              onValueChange={(next) => setCaptureKind(next as InboxKind)}
              options={KINDS.map((k) => ({ value: k, label: k }))}
              searchable={false}
              className="h-7 min-w-24 px-2 text-xs"
            />
            <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!title.trim()}>
              Capture
            </Button>
          </div>
          {title.trim().length > 0 && (
            <Input
              aria-label="Detail or URL"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="Optional note or https:// URL…"
              className="h-8 bg-surface/50 text-xs"
            />
          )}
        </form>

        {/* Compact Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter captures by kind" className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/60 p-0.5">
            {[{ value: 'all', label: 'All' }, ...KINDS.map((k) => ({ value: k, label: k }))].map((item) => {
              const count = item.value === 'all' ? data.inbox.length : data.inbox.filter((c) => c.kind === item.value).length;
              const active = kindFilter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKindFilter(item.value)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors',
                    active ? 'bg-background font-medium text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{item.label}</span>
                  <span className={cn('tabular-nums text-xxs', active ? 'text-primary' : 'text-muted-foreground/80')}>{count}</span>
                </button>
              );
            })}
          </div>
          <div className="ml-auto">
            <SearchInput value={query} onChange={setQuery} placeholder="Search inbox…" label="Search the inbox" className="w-48" />
          </div>
        </div>

        {/* Triage Queue */}
        {inbox.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyPanel
              icon={Inbox}
              title={data.inbox.length === 0 ? 'Inbox zero' : 'Nothing matches'}
              description={
                data.inbox.length === 0
                  ? 'Capture above; route each item to a Task, Project, Area, or Resource.'
                  : 'Try another search or kind filter.'
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-card">
            {inbox.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3 transition-colors hover:bg-muted/25">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                    <span className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 text-xxs text-muted-foreground">
                      {item.kind}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {item.kind === 'Link' && item.detail ? (
                      <LinkOut url={item.detail} />
                    ) : (
                      item.detail || `Captured ${item.capturedAt.slice(0, 10)}`
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {DESTINATIONS.map((destination) => {
                    const Icon = destination.icon;
                    return (
                      <Button
                        key={destination.value}
                        size="sm"
                        variant={destination.variant}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => route(item, destination.value)}
                        aria-label={`File “${item.title}” as a ${destination.label.toLowerCase()}`}
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                        {destination.label}
                      </Button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ViewShell>
  );
}
