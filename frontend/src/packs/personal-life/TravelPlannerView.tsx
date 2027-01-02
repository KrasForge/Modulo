// Bespoke Travel Planner: upcoming trip cards with live countdowns & night counts,
// chronological itinerary timeline, unified packing lists, booking reference copy pills,
// and split-pane trip dossier — backed by the canonical `travel-planner` store.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BedDouble, CalendarDays, Compass, Copy, ExternalLink, FileText, Luggage,
  MapPin, Palmtree, Plane, Plus, Search, Trash2, X,
} from 'lucide-react';
import {
  Button, Checkbox, Combobox, Input, Progress, ScrollArea, Select, SelectContent,
  SelectItem, SelectTrigger, SelectValue, Textarea, cn, useToast,
} from '@/ui';
import { emptyLifeCollection, newLifeId, type LifeCollectionData, type LifeRecord } from '../../features/workspace/lifeStore';
import { useLifeCollection } from '../../features/workspace/useLifeCollection';
import { useInHubTopBar } from '../../features/workspace/plugins/hubChrome';
import { isoDate } from '../../features/workspace/planner';

const TRAVEL_STATUSES = ['Planning', 'Booked', 'Active', 'Completed', 'Cancelled'] as const;
const TRAVEL_CATEGORIES = ['Trip', 'Flight', 'Stay', 'Activity', 'Document'] as const;

type TravelTab = 'trips' | 'itinerary' | 'packing' | 'all';

const CATEGORY_ICON: Record<string, typeof Plane> = {
  Trip: Palmtree,
  Flight: Plane,
  Stay: BedDouble,
  Activity: Compass,
  Document: FileText,
};

const STATUS_STYLE: Record<string, string> = {
  Planning: 'bg-surface-2 text-muted-foreground',
  Booked: 'bg-info/15 text-info',
  Active: 'bg-primary/15 text-primary',
  Completed: 'bg-success/15 text-success',
  Cancelled: 'bg-destructive/15 text-destructive',
};

function dayDiff(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00`);
  const b = new Date(`${toIso}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

function countdownBadge(record: LifeRecord, today: string): string | null {
  if (!record.date || record.status === 'Cancelled' || record.status === 'Completed') return null;
  const untilStart = dayDiff(today, record.date);
  if (untilStart > 0) return `In ${untilStart}d`;
  if (untilStart === 0) return 'Starts today';
  if (record.endDate && record.endDate >= today) {
    const dayNum = Math.abs(untilStart) + 1;
    return `Day ${dayNum}`;
  }
  return null;
}

function nightCount(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const diff = dayDiff(start, end);
  return diff > 0 ? diff : null;
}

export function TravelPlannerView() {
  const inHubTopBar = useInHubTopBar();
  const { toast } = useToast();
  const [collection, persist, ready] = useLifeCollection('travel-planner');
  const data: LifeCollectionData = collection ?? emptyLifeCollection();
  const records = data.records;
  const today = isoDate(new Date());

  const [tab, setTab] = useState<TravelTab>('trips');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Inline quick-add
  const [quickTitle, setQuickTitle] = useState('');
  const [quickCategory, setQuickCategory] = useState<string>('Trip');
  const [quickDest, setQuickDest] = useState('');
  const [quickStart, setQuickStart] = useState('');
  const quickInputRef = useRef<HTMLInputElement>(null);

  const selectedRecord = useMemo(
    () => records.find((record) => record.id === selectedId) ?? null,
    [records, selectedId],
  );

  const updateRecord = (id: string, updater: (record: LifeRecord) => LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.map((record) => (record.id === id ? updater(record) : record)),
    }));
  };

  const createRecord = () => {
    const clean = quickTitle.trim();
    if (!clean) return;
    const values: Record<string, string> = {};
    if (quickDest.trim()) values.destination = quickDest.trim();
    const record: LifeRecord = {
      id: newLifeId('record'),
      title: clean,
      status: 'Planning',
      category: quickCategory,
      date: quickStart || undefined,
      recurrence: 'Once',
      favorite: false,
      tags: [],
      values,
      checklist: [],
      log: [],
    };
    if (persist((current) => ({ ...current, records: [record, ...current.records] }))) {
      setSelectedId(record.id);
      setQuickTitle('');
      setQuickDest('');
      setQuickStart('');
      toast({ title: `Added ${clean}` });
    }
  };

  const deleteRecord = (record: LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.filter((entry) => entry.id !== record.id),
      occurrenceCompletions: current.occurrenceCompletions.filter((entry) => entry.recordId !== record.id),
    }));
    if (selectedId === record.id) setSelectedId(null);
    toast({ title: `Removed ${record.title}` });
  };

  const upcomingTrips = useMemo(() => {
    return records
      .filter((r) => r.status !== 'Completed' && r.status !== 'Cancelled')
      .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  }, [records]);

  const pastTrips = useMemo(() => {
    return records
      .filter((r) => r.status === 'Completed' || r.status === 'Cancelled')
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  }, [records]);

  const filteredAll = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
        if (!q) return true;
        return [r.title, r.category, r.status, r.notes ?? '', Object.values(r.values).join(' ')].join(' ').toLowerCase().includes(q);
      })
      .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  }, [records, search, statusFilter, categoryFilter]);

  const itineraryItems = useMemo(() => {
    const entries: Array<{ date: string; title: string; subtitle: string; category: string; recordId: string }> = [];
    for (const r of records) {
      if (r.status === 'Cancelled') continue;
      if (r.date) {
        entries.push({
          date: r.date,
          title: r.title,
          subtitle: [r.values.destination, r.values.provider, r.values.bookingReference ? `Ref ${r.values.bookingReference}` : ''].filter(Boolean).join(' · '),
          category: r.category,
          recordId: r.id,
        });
      }
      for (const step of r.log) {
        entries.push({
          date: step.date,
          title: step.title,
          subtitle: `${r.title}${r.values.destination ? ` · ${r.values.destination}` : ''}`,
          category: 'Activity',
          recordId: r.id,
        });
      }
    }
    return entries.sort((a, b) => a.date.localeCompare(b.date));
  }, [records]);

  const packingRecords = useMemo(
    () => records.filter((r) => r.checklist.length > 0 && r.status !== 'Cancelled'),
    [records],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Top command bar */}
      <header
        className={cn(
          'flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 bg-background/95 px-4 py-2 backdrop-blur',
          inHubTopBar && 'border-b-border/60',
        )}
      >
        {!inHubTopBar && (
          <div className="mr-1 flex items-center gap-2">
            <Palmtree className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight">Travel</h2>
          </div>
        )}

        <div className="inline-flex items-center rounded-lg bg-surface-2/80 p-0.5" role="tablist" aria-label="Travel sections">
          {([
            ['trips', 'Trips', upcomingTrips.length || undefined],
            ['itinerary', 'Itinerary', itineraryItems.length || undefined],
            ['packing', 'Packing', packingRecords.length || undefined],
            ['all', 'All bookings', records.length || undefined],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                tab === key ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>{label}</span>
              {count !== undefined && (
                <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-xxs tabular-nums text-muted-foreground">
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>

        <Button
          size="sm"
          variant="primary"
          className="ml-auto h-8 gap-1.5 rounded-lg px-3 text-xs"
          onClick={() => {
            if (tab !== 'trips' && tab !== 'all') setTab('trips');
            window.setTimeout(() => quickInputRef.current?.focus(), 40);
          }}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          New trip
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Main Left/Center Area */}
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-col',
            selectedRecord ? 'w-full border-r border-border/75 md:w-[23rem] lg:w-[27rem] md:shrink-0' : 'mx-auto w-full max-w-5xl flex-1',
          )}
        >
          {/* Quick-add bar on Trips & All */}
          {(tab === 'trips' || tab === 'all') && (
            <div className="flex shrink-0 flex-col gap-2 border-b border-border/60 p-3.5">
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-surface/60 px-2.5 py-1.5 focus-within:border-primary/60 focus-within:bg-background">
                <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <input
                  ref={quickInputRef}
                  type="text"
                  value={quickTitle}
                  disabled={!ready}
                  onChange={(event) => setQuickTitle(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') createRecord(); if (event.key === 'Escape') setQuickTitle(''); }}
                  placeholder="Add a trip, flight, stay, or booking…"
                  aria-label="Add trip item"
                  className="min-w-[10rem] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <input
                  type="text"
                  value={quickDest}
                  disabled={!ready}
                  onChange={(event) => setQuickDest(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') createRecord(); }}
                  placeholder="Destination"
                  aria-label="Destination"
                  className="w-24 rounded-md bg-background/60 px-2 py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground/65"
                />
                <input
                  type="date"
                  value={quickStart}
                  disabled={!ready}
                  onChange={(event) => setQuickStart(event.target.value)}
                  aria-label="Start date"
                  className="rounded-md bg-background/60 px-1.5 py-1 font-mono text-xs text-foreground outline-none"
                />
                <Select value={quickCategory} onValueChange={setQuickCategory}>
                  <SelectTrigger className="h-7 w-24 border-border/60 bg-background/70 text-xs shadow-none" aria-label="Travel type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TRAVEL_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
                {quickTitle.trim() && (
                  <Button size="sm" variant="primary" className="h-7 rounded-lg px-2.5 text-xs" onClick={createRecord}>Add</Button>
                )}
              </div>

              {tab === 'all' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative min-w-[9rem] flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search destinations, booking refs, airlines…"
                      aria-label="Search travel"
                      className="h-8 rounded-lg border-border/75 bg-surface/50 pl-8 text-xs shadow-none"
                    />
                  </div>
                  <Combobox
                    value={categoryFilter}
                    onValueChange={setCategoryFilter}
                    aria-label="Filter by type"
                    placeholder="Type"
                    className="h-8 w-28 text-xs"
                    options={[{ value: 'all', label: 'All types' }, ...TRAVEL_CATEGORIES.map((c) => ({ value: c, label: c }))]}
                  />
                  <Combobox
                    value={statusFilter}
                    onValueChange={setStatusFilter}
                    aria-label="Filter by status"
                    placeholder="Status"
                    className="h-8 w-28 text-xs"
                    options={[{ value: 'all', label: 'All statuses' }, ...TRAVEL_STATUSES.map((s) => ({ value: s, label: s }))]}
                  />
                </div>
              )}
            </div>
          )}

          <ScrollArea className="flex-1">
            {tab === 'trips' && (
              <div className="flex flex-col gap-5 p-4">
                {upcomingTrips.length === 0 && pastTrips.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-16 text-center">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-surface-2 text-muted-foreground">
                      <Palmtree className="size-5" aria-hidden="true" />
                    </span>
                    <p className="text-sm font-medium">No trips planned yet</p>
                    <p className="max-w-xs text-xs text-muted-foreground">
                      Add a trip, flight, hotel, or activity above to track countdowns, booking references, itinerary steps, and packing lists.
                    </p>
                  </div>
                ) : (
                  <>
                    {upcomingTrips.length > 0 && (
                      <section className="flex flex-col gap-2.5">
                        <h3 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Upcoming &amp; active</h3>
                        <div className={cn('grid gap-2.5', !selectedRecord && 'sm:grid-cols-2')}>
                          {upcomingTrips.map((record) => {
                            const Icon = CATEGORY_ICON[record.category] ?? Palmtree;
                            const badge = countdownBadge(record, today);
                            const nights = nightCount(record.date, record.endDate);
                            const packed = record.checklist.filter((c) => c.done).length;
                            const active = record.id === selectedId;
                            return (
                              <button
                                key={record.id}
                                type="button"
                                onClick={() => setSelectedId(record.id)}
                                className={cn(
                                  'flex flex-col gap-2.5 rounded-xl border p-3.5 text-left transition-all',
                                  active
                                    ? 'border-primary/50 bg-primary/[0.06] ring-1 ring-primary/30'
                                    : 'border-border/75 bg-card/70 hover:border-border hover:bg-surface/80',
                                )}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                                      <Icon className="size-4" aria-hidden="true" />
                                    </span>
                                    <div className="min-w-0">
                                      <p className="truncate text-sm font-semibold text-foreground">{record.title}</p>
                                      <p className="truncate text-xs text-muted-foreground">
                                        {record.values.destination || record.category}
                                        {record.values.provider ? ` · ${record.values.provider}` : ''}
                                      </p>
                                    </div>
                                  </div>
                                  {badge ? (
                                    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xxs font-semibold tabular-nums text-primary">
                                      {badge}
                                    </span>
                                  ) : (
                                    <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xxs font-medium', STATUS_STYLE[record.status] ?? 'bg-surface-2 text-muted-foreground')}>
                                      {record.status}
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xxs text-muted-foreground">
                                  {record.date && (
                                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                      <CalendarDays className="size-3" aria-hidden="true" />
                                      {record.date}{record.endDate ? ` → ${record.endDate}` : ''}
                                      {nights ? ` (${nights}n)` : ''}
                                    </span>
                                  )}
                                  {record.values.bookingReference && (
                                    <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-foreground/80">
                                      {record.values.bookingReference}
                                    </span>
                                  )}
                                </div>

                                {record.checklist.length > 0 && (
                                  <div className="flex items-center gap-2">
                                    <Progress value={(packed / record.checklist.length) * 100} className="h-1 flex-1" />
                                    <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">
                                      {packed}/{record.checklist.length} packed
                                    </span>
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {pastTrips.length > 0 && (
                      <section className="flex flex-col gap-2">
                        <h3 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Past trips ({pastTrips.length})</h3>
                        <div className="flex flex-col gap-1">
                          {pastTrips.map((record) => (
                            <button
                              key={record.id}
                              type="button"
                              onClick={() => setSelectedId(record.id)}
                              className={cn(
                                'flex items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors',
                                record.id === selectedId ? 'bg-primary/10' : 'hover:bg-surface-2/70',
                              )}
                            >
                              <span className="min-w-0 flex-1 truncate text-xs font-medium">{record.title}</span>
                              {record.values.destination && <span className="truncate text-xs text-muted-foreground">{record.values.destination}</span>}
                              {record.date && <span className="shrink-0 font-mono text-xxs text-muted-foreground">{record.date}</span>}
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === 'itinerary' && (
              <div className="flex flex-col gap-2 p-4">
                {itineraryItems.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border/75 p-10 text-center text-xs text-muted-foreground">
                    Add start dates or itinerary steps to your trips to see your chronological schedule here.
                  </p>
                ) : (
                  <ol className="flex flex-col gap-1.5">
                    {itineraryItems.map((item, idx) => {
                      const Icon = CATEGORY_ICON[item.category] ?? Compass;
                      return (
                        <li key={`${item.recordId}-${idx}`}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.recordId)}
                            className="flex w-full items-center gap-3 rounded-xl border border-border/65 bg-card/60 px-3.5 py-2.5 text-left transition-colors hover:border-border hover:bg-surface"
                          >
                            <span className="w-24 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{item.date}</span>
                            <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">{item.title}</p>
                              {item.subtitle && <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            )}

            {tab === 'packing' && (
              <div className="flex flex-col gap-3 p-4">
                {packingRecords.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border/75 p-10 text-center text-xs text-muted-foreground">
                    Open any trip and add packing items to manage your packing progress here.
                  </p>
                ) : (
                  packingRecords.map((record) => {
                    const done = record.checklist.filter((c) => c.done).length;
                    return (
                      <section key={record.id} className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/70 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <button type="button" onClick={() => setSelectedId(record.id)} className="flex items-center gap-2 text-left hover:text-primary">
                            <Luggage className="size-4 text-primary" aria-hidden="true" />
                            <span className="text-sm font-semibold">{record.title}</span>
                          </button>
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">{done}/{record.checklist.length}</span>
                        </div>
                        <Progress value={(done / record.checklist.length) * 100} className="h-1.5" />
                        <div className="flex flex-col gap-1">
                          {record.checklist.map((item) => (
                            <label key={item.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-surface-2/60">
                              <Checkbox
                                checked={item.done}
                                onCheckedChange={(checked) =>
                                  updateRecord(record.id, (c) => ({
                                    ...c,
                                    checklist: c.checklist.map((e) => (e.id === item.id ? { ...e, done: checked === true } : e)),
                                  }))
                                }
                              />
                              <span className={item.done ? 'text-muted-foreground line-through' : ''}>{item.title}</span>
                            </label>
                          ))}
                        </div>
                      </section>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'all' && (
              <div className="flex flex-col gap-0.5 p-2">
                {filteredAll.map((record) => {
                  const Icon = CATEGORY_ICON[record.category] ?? Palmtree;
                  return (
                    <button
                      key={record.id}
                      type="button"
                      onClick={() => setSelectedId(record.id)}
                      className={cn(
                        'flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors',
                        record.id === selectedId ? 'bg-primary/10 ring-1 ring-inset ring-primary/35' : 'hover:bg-surface-2/75',
                      )}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{record.title}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {[record.category, record.values.destination, record.date].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xxs font-medium', STATUS_STYLE[record.status] ?? 'bg-surface-2 text-muted-foreground')}>
                        {record.status}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </div>

        {/* Right Trip Dossier */}
        {selectedRecord && (
          <TripDossier
            key={selectedRecord.id}
            record={selectedRecord}
            today={today}
            onClose={() => setSelectedId(null)}
            onUpdate={(updater) => updateRecord(selectedRecord.id, updater)}
            onDelete={() => deleteRecord(selectedRecord)}
          />
        )}
      </div>
    </div>
  );
}

function TripDossier({
  record,
  today,
  onClose,
  onUpdate,
  onDelete,
}: {
  record: LifeRecord;
  today: string;
  onClose: () => void;
  onUpdate: (updater: (current: LifeRecord) => LifeRecord) => void;
  onDelete: () => void;
}) {
  const { toast } = useToast();
  const [packDraft, setPackDraft] = useState('');
  const [stepTitle, setStepTitle] = useState('');
  const [stepDate, setStepDate] = useState(record.date ?? today);
  const [notesDraft, setNotesDraft] = useState(record.notes ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => { setNotesDraft(record.notes ?? ''); }, [record.notes]);
  const Icon = CATEGORY_ICON[record.category] ?? Palmtree;
  const nights = nightCount(record.date, record.endDate);
  const packed = record.checklist.filter((c) => c.done).length;

  const setField = (key: string, value: string) => {
    onUpdate((current) => {
      const next = { ...current.values };
      if (value.trim()) next[key] = value;
      else delete next[key];
      return { ...current, values: next };
    });
  };

  const copyRef = () => {
    if (!record.values.bookingReference) return;
    void navigator.clipboard?.writeText(record.values.bookingReference);
    toast({ title: 'Copied booking reference', description: record.values.bookingReference });
  };

  const addPackItem = () => {
    const title = packDraft.trim();
    if (!title) return;
    onUpdate((c) => ({ ...c, checklist: [...c.checklist, { id: newLifeId('check'), title, done: false }] }));
    setPackDraft('');
  };

  const addStep = () => {
    const title = stepTitle.trim();
    if (!title) return;
    onUpdate((c) => ({
      ...c,
      log: [...c.log, { id: newLifeId('log'), date: stepDate || today, title }].sort((a, b) => a.date.localeCompare(b.date)),
    }));
    setStepTitle('');
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 flex-col gap-3 border-b border-border/75 bg-card/45 px-5 py-4">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <Icon className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-lg font-semibold tracking-tight">{record.title}</h3>
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {record.values.destination && (
                <span className="inline-flex items-center gap-1"><MapPin className="size-3" aria-hidden="true" />{record.values.destination}</span>
              )}
              {record.date && (
                <span className="font-mono tabular-nums">{record.date}{record.endDate ? ` → ${record.endDate}` : ''}{nights ? ` · ${nights} nights` : ''}</span>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Select value={record.status} onValueChange={(status) => onUpdate((c) => ({ ...c, status }))}>
              <SelectTrigger className="h-7 w-28 rounded-lg text-xs shadow-none" aria-label="Trip status"><SelectValue /></SelectTrigger>
              <SelectContent>{TRAVEL_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="icon-sm" variant="ghost" className="h-7 w-7" onClick={onClose} aria-label="Close trip dossier">
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {(record.values.bookingReference || record.values.documentUrl) && (
          <div className="flex flex-wrap items-center gap-2">
            {record.values.bookingReference && (
              <Button size="sm" variant="outline" className="h-7 gap-1.5 rounded-lg font-mono text-xs" onClick={copyRef}>
                <Copy className="size-3" aria-hidden="true" />
                Ref: {record.values.bookingReference}
              </Button>
            )}
            {record.values.documentUrl && (
              <a
                href={/^https?:\/\//i.test(record.values.documentUrl) ? record.values.documentUrl : `https://${record.values.documentUrl}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2.5 text-xs hover:bg-surface-2"
              >
                <FileText className="size-3 text-muted-foreground" aria-hidden="true" />
                Booking document
                <ExternalLink className="size-2.5 text-muted-foreground" aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5">
          {/* Core booking fields */}
          <section className="grid gap-3 rounded-xl border border-border/75 bg-card/65 p-4 sm:grid-cols-2">
            <TripInput label="Title" value={record.title} onSave={(v) => { if (v.trim()) onUpdate((c) => ({ ...c, title: v.trim() })); }} />
            <div className="flex flex-col gap-1">
              <span className="text-xxs font-medium text-muted-foreground">Type</span>
              <Select value={record.category} onValueChange={(category) => onUpdate((c) => ({ ...c, category }))}>
                <SelectTrigger className="h-8 rounded-lg text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{TRAVEL_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <TripInput label="Starts" type="date" value={record.date ?? ''} onSave={(v) => onUpdate((c) => ({ ...c, date: v || undefined }))} />
            <TripInput label="Ends" type="date" value={record.endDate ?? ''} onSave={(v) => onUpdate((c) => ({ ...c, endDate: v || undefined }))} />
            <TripInput label="Destination" value={record.values.destination ?? ''} placeholder="Tokyo, Japan" onSave={(v) => setField('destination', v)} />
            <TripInput label="Provider / Airline / Hotel" value={record.values.provider ?? ''} onSave={(v) => setField('provider', v)} />
            <TripInput label="Booking reference" value={record.values.bookingReference ?? ''} placeholder="PNR / confirmation code" onSave={(v) => setField('bookingReference', v)} />
            <TripInput label="Address" value={record.values.address ?? ''} onSave={(v) => setField('address', v)} />
            <div className="sm:col-span-2">
              <TripInput label="Booking / document URL" value={record.values.documentUrl ?? ''} placeholder="https://…" onSave={(v) => setField('documentUrl', v)} />
            </div>
          </section>

          {/* Itinerary */}
          <section className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/65 p-4">
            <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Itinerary ({record.log.length})</h4>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={stepDate}
                onChange={(event) => setStepDate(event.target.value)}
                aria-label="Itinerary date"
                className="h-8 rounded-lg border border-border/75 bg-background/80 px-2 font-mono text-xs text-foreground outline-none"
              />
              <Input
                value={stepTitle}
                onChange={(event) => setStepTitle(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') addStep(); }}
                placeholder="Add flight leg, check-in, dinner reservation…"
                aria-label="Add itinerary step"
                className="h-8 min-w-[12rem] flex-1 rounded-lg bg-background/80 text-xs shadow-none"
              />
              <Button size="sm" variant="primary" className="h-8 rounded-lg px-3 text-xs" disabled={!stepTitle.trim()} onClick={addStep}>Add</Button>
            </div>
            {record.log.length > 0 && (
              <ol className="flex flex-col gap-1">
                {record.log.map((step) => (
                  <li key={step.id} className="group flex items-center gap-2.5 rounded-lg bg-surface/50 px-2.5 py-1.5 text-xs">
                    <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{step.date}</span>
                    <span className="min-w-0 flex-1 truncate">{step.title}</span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 hover:text-destructive coarse:opacity-100"
                      aria-label={`Remove ${step.title}`}
                      onClick={() => onUpdate((c) => ({ ...c, log: c.log.filter((e) => e.id !== step.id) }))}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Packing & Preparation */}
          <section className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/65 p-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Packing &amp; preparation</h4>
              {record.checklist.length > 0 && (
                <span className="font-mono text-xxs tabular-nums text-muted-foreground">{packed}/{record.checklist.length}</span>
              )}
            </div>
            {record.checklist.length > 0 && <Progress value={(packed / record.checklist.length) * 100} className="h-1.5" />}
            <div className="flex items-center gap-2">
              <Input
                value={packDraft}
                onChange={(event) => setPackDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') addPackItem(); }}
                placeholder="Passport, adapter, eSIM, rain jacket…"
                aria-label="Add packing item"
                className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
              />
              <Button size="sm" variant="outline" className="h-8 rounded-lg px-2.5 text-xs" disabled={!packDraft.trim()} onClick={addPackItem}>Add</Button>
            </div>
            {record.checklist.length > 0 && (
              <div className="flex flex-col gap-1">
                {record.checklist.map((item) => (
                  <div key={item.id} className="group flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-surface-2/60">
                    <Checkbox
                      checked={item.done}
                      onCheckedChange={(checked) =>
                        onUpdate((c) => ({ ...c, checklist: c.checklist.map((e) => (e.id === item.id ? { ...e, done: checked === true } : e)) }))
                      }
                    />
                    <span className={cn('min-w-0 flex-1 truncate text-xs', item.done && 'text-muted-foreground line-through')}>{item.title}</span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 hover:text-destructive coarse:opacity-100"
                      aria-label={`Remove ${item.title}`}
                      onClick={() => onUpdate((c) => ({ ...c, checklist: c.checklist.filter((e) => e.id !== item.id) }))}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Notes */}
          <label className="flex flex-col gap-1">
            <span className="text-xxs font-medium text-muted-foreground">Notes</span>
            <Textarea
              value={notesDraft}
              rows={3}
              placeholder="Terminal tips, visa info, local transit notes…"
              className="rounded-xl border-border/75 bg-card/60 text-xs"
              onChange={(event) => setNotesDraft(event.target.value)}
              onBlur={() => {
                const clean = notesDraft.trim() || undefined;
                if (clean !== record.notes) onUpdate((c) => ({ ...c, notes: clean }));
              }}
            />
          </label>

          <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/[0.04] px-4 py-3">
            <span className="text-xs text-muted-foreground">Delete {record.title}</span>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setConfirmDelete(false)}>Cancel</Button>
                <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={onDelete}>Confirm</Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" className="h-7 border-destructive/40 text-xs text-destructive hover:bg-destructive/10" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="size-3.5" aria-hidden="true" />
                Delete
              </Button>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

function TripInput({ label, value, placeholder, type = 'text', onSave }: { label: string; value: string; placeholder?: string; type?: 'text' | 'date'; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xxs font-medium text-muted-foreground">{label}</span>
      <Input
        type={type}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value);
          if (type === 'date') onSave(event.target.value);
        }}
        onBlur={() => { if (draft !== value) onSave(draft); }}
        className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
      />
    </label>
  );
}
