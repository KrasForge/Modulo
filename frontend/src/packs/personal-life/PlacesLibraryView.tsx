// Bespoke Places Library: city-grouped guide, Want-to-Visit / Visited / Favorites views,
// inline quick-add with Maps URL support, 5-star ratings, "Things to try" menu checklist,
// and visit log — backed by the canonical `places-library` life-collections store.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock, Check, CheckCircle2, Coffee, Compass, ExternalLink, MapPin, MapPinned,
  Plus, Search, ShoppingBag, Sparkles, Star, Trash2, Trees, Utensils, X,
} from 'lucide-react';
import {
  Button, Checkbox, Combobox, Input, ScrollArea, Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue, Textarea, cn, useToast,
} from '@/ui';
import { emptyLifeCollection, newLifeId, type LifeCollectionData, type LifeRecord } from '../../features/workspace/lifeStore';
import { useLifeCollection } from '../../features/workspace/useLifeCollection';
import { useInHubTopBar } from '../../features/workspace/plugins/hubChrome';
import { isoDate } from '../../features/workspace/planner';

const PLACE_STATUSES = ['Want to visit', 'Planned', 'Visited', 'Favorite'] as const;
const PLACE_CATEGORIES = ['Restaurant', 'Café', 'Museum', 'Trail', 'Event', 'Shop', 'Other'] as const;

type PlacesTab = 'all' | 'wishlist' | 'visited' | 'cities';
type SortMode = 'rating' | 'name' | 'visits';

const CATEGORY_ICON: Record<string, typeof MapPin> = {
  Restaurant: Utensils,
  Café: Coffee,
  Museum: Compass,
  Trail: Trees,
  Event: Sparkles,
  Shop: ShoppingBag,
  Other: MapPin,
};

const STATUS_STYLE: Record<string, string> = {
  'Want to visit': 'bg-info/15 text-info',
  Planned: 'bg-warning/15 text-warning',
  Visited: 'bg-success/15 text-success',
  Favorite: 'bg-primary/15 text-primary',
};

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function PlacesLibraryView() {
  const inHubTopBar = useInHubTopBar();
  const { toast } = useToast();
  const [collection, persist, ready] = useLifeCollection('places-library');
  const data: LifeCollectionData = collection ?? emptyLifeCollection();
  const places = data.records;
  const today = isoDate(new Date());

  const [tab, setTab] = useState<PlacesTab>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [cityFilter, setCityFilter] = useState('all');
  const [sortMode, setSortMode] = useState<SortMode>('rating');

  // Inline quick-add
  const [quickTitle, setQuickTitle] = useState('');
  const [quickCategory, setQuickCategory] = useState<string>('Restaurant');
  const [quickLocation, setQuickLocation] = useState('');
  const quickInputRef = useRef<HTMLInputElement>(null);

  const selectedPlace = useMemo(
    () => places.find((place) => place.id === selectedId) ?? null,
    [places, selectedId],
  );

  const cities = useMemo(() => {
    const set = new Set<string>();
    for (const place of places) {
      const loc = place.values.location?.trim();
      if (loc) set.add(loc);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [places]);

  const counts = useMemo(() => ({
    all: places.length,
    wishlist: places.filter((p) => p.status === 'Want to visit' || p.status === 'Planned').length,
    visited: places.filter((p) => p.status === 'Visited' || p.status === 'Favorite').length,
  }), [places]);

  const updatePlace = (id: string, updater: (place: LifeRecord) => LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.map((place) => (place.id === id ? updater(place) : place)),
    }));
  };

  const createPlace = () => {
    const clean = quickTitle.trim();
    if (!clean) return;
    const isUrl = /^https?:\/\//i.test(clean);
    const title = isUrl ? (() => { try { return new URL(clean).hostname.replace(/^www\./, ''); } catch { return clean; } })() : clean;
    const values: Record<string, string> = {};
    if (quickLocation.trim()) values.location = quickLocation.trim();
    if (isUrl) values.mapsUrl = clean;

    const record: LifeRecord = {
      id: newLifeId('record'),
      title,
      status: 'Want to visit',
      category: quickCategory,
      recurrence: 'Once',
      favorite: false,
      tags: [],
      values,
      checklist: [],
      log: [],
    };
    if (persist((current) => ({ ...current, records: [record, ...current.records] }))) {
      setSelectedId(record.id);
      if (tab === 'cities') setTab('all');
      setQuickTitle('');
      toast({ title: `Saved ${title}`, description: values.location ? `${quickCategory} · ${values.location}` : quickCategory });
    }
  };

  const deletePlace = (place: LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.filter((entry) => entry.id !== place.id),
      occurrenceCompletions: current.occurrenceCompletions.filter((entry) => entry.recordId !== place.id),
    }));
    if (selectedId === place.id) setSelectedId(null);
    toast({ title: `Removed ${place.title}` });
  };

  const logVisit = (place: LifeRecord, note = 'Visited', date = today) => {
    updatePlace(place.id, (current) => ({
      ...current,
      status: current.status === 'Favorite' ? 'Favorite' : 'Visited',
      log: [{ id: newLifeId('log'), date, title: note.trim() || 'Visited' }, ...current.log].sort((a, b) => b.date.localeCompare(a.date)),
    }));
    toast({ title: `Logged visit to ${place.title}` });
  };

  const filteredPlaces = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = places.filter((place) => {
      if (tab === 'wishlist' && place.status !== 'Want to visit' && place.status !== 'Planned') return false;
      if (tab === 'visited' && place.status !== 'Visited' && place.status !== 'Favorite') return false;
      if (categoryFilter !== 'all' && place.category !== categoryFilter) return false;
      if (cityFilter !== 'all' && (place.values.location?.trim() ?? '') !== cityFilter) return false;
      if (!q) return true;
      return [
        place.title,
        place.category,
        place.status,
        place.notes ?? '',
        place.tags.join(' '),
        Object.values(place.values).join(' '),
      ].join(' ').toLowerCase().includes(q);
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'name') return a.title.localeCompare(b.title);
      if (sortMode === 'visits') return b.log.length - a.log.length || a.title.localeCompare(b.title);
      return (b.rating ?? 0) - (a.rating ?? 0) || Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title);
    });
  }, [places, tab, categoryFilter, cityFilter, search, sortMode]);

  const byCity = useMemo(() => {
    const map = new Map<string, LifeRecord[]>();
    for (const place of places) {
      const city = place.values.location?.trim() || 'Unassigned location';
      const list = map.get(city);
      if (list) list.push(place);
      else map.set(city, [place]);
    }
    return [...map.entries()].sort((a, b) => {
      if (a[0] === 'Unassigned location') return 1;
      if (b[0] === 'Unassigned location') return -1;
      return b[1].length - a[1].length || a[0].localeCompare(b[0]);
    });
  }, [places]);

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
            <MapPinned className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight">Places</h2>
          </div>
        )}

        <div className="inline-flex items-center rounded-lg bg-surface-2/80 p-0.5" role="tablist" aria-label="Places views">
          {([
            ['all', 'All places', counts.all],
            ['wishlist', 'Want to go', counts.wishlist],
            ['visited', 'Been there', counts.visited],
            ['cities', 'By location', cities.length || undefined],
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
              {count !== undefined && count > 0 && (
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
            if (tab === 'cities') setTab('all');
            window.setTimeout(() => quickInputRef.current?.focus(), 40);
          }}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add place
        </Button>
      </header>

      {tab === 'cities' ? (
        <ScrollArea className="flex-1">
          <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 lg:p-6">
            {byCity.length === 0 ? (
              <div className="col-span-full rounded-xl border border-dashed border-border/75 p-12 text-center text-xs text-muted-foreground">
                Save places with a neighborhood or city to browse them as city guides.
              </div>
            ) : (
              byCity.map(([city, items]) => {
                const visitedCount = items.filter((p) => p.status === 'Visited' || p.status === 'Favorite').length;
                return (
                  <section key={city} className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card/70 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
                          <MapPin className="size-3.5 text-primary" aria-hidden="true" />
                          {city}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {items.length} spot{items.length === 1 ? '' : 's'} · {visitedCount} visited
                        </p>
                      </div>
                      {city !== 'Unassigned location' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => { setCityFilter(city); setTab('all'); }}
                        >
                          Filter
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      {items.slice(0, 6).map((place) => {
                        const Icon = CATEGORY_ICON[place.category] ?? MapPin;
                        return (
                          <button
                            key={place.id}
                            type="button"
                            onClick={() => { setSelectedId(place.id); setTab('all'); }}
                            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2/75"
                          >
                            <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate text-xs font-medium">{place.title}</span>
                            {place.rating ? (
                              <span className="inline-flex shrink-0 items-center gap-0.5 text-xxs tabular-nums text-warning">
                                <Star className="size-2.5 fill-current" aria-hidden="true" />
                                {place.rating}
                              </span>
                            ) : (
                              <span className={cn('shrink-0 rounded-full px-1.5 py-px text-xxs', STATUS_STYLE[place.status] ?? 'bg-surface-2 text-muted-foreground')}>
                                {place.status}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {items.length > 6 && (
                        <button
                          type="button"
                          onClick={() => { if (city !== 'Unassigned location') setCityFilter(city); setTab('all'); }}
                          className="px-2 pt-1 text-left text-xxs font-medium text-muted-foreground hover:text-foreground"
                        >
                          +{items.length - 6} more
                        </button>
                      )}
                    </div>
                  </section>
                );
              })
            )}
          </div>
        </ScrollArea>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Places Directory */}
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-col',
              selectedPlace ? 'w-full border-r border-border/75 md:w-[23rem] lg:w-[26rem] md:shrink-0' : 'mx-auto w-full max-w-5xl flex-1',
            )}
          >
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/60 p-3.5">
              {/* Quick-add bar */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-surface/60 px-2.5 py-1.5 focus-within:border-primary/60 focus-within:bg-background">
                <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <input
                  ref={quickInputRef}
                  type="text"
                  value={quickTitle}
                  disabled={!ready}
                  onChange={(event) => setQuickTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') createPlace();
                    if (event.key === 'Escape') setQuickTitle('');
                  }}
                  placeholder="Add a restaurant, café, trail, or Maps URL…"
                  aria-label="Add a place"
                  className="min-w-[10rem] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <input
                  type="text"
                  value={quickLocation}
                  disabled={!ready}
                  onChange={(event) => setQuickLocation(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') createPlace(); }}
                  placeholder="City / area"
                  aria-label="Location for new place"
                  className="w-24 rounded-md bg-background/60 px-2 py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground/65"
                />
                <Select value={quickCategory} onValueChange={setQuickCategory}>
                  <SelectTrigger className="h-7 w-28 border-border/60 bg-background/70 text-xs shadow-none" aria-label="Category for new place">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PLACE_CATEGORIES.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                  </SelectContent>
                </Select>
                {quickTitle.trim() && (
                  <Button size="sm" variant="primary" className="h-7 rounded-lg px-2.5 text-xs" onClick={createPlace}>
                    Add
                  </Button>
                )}
              </div>

              {/* Filter row */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative min-w-[9rem] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search places, cuisine, neighborhoods…"
                    aria-label="Search places"
                    className="h-8 rounded-lg border-border/75 bg-surface/50 pl-8 text-xs shadow-none"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                <Combobox
                  value={categoryFilter}
                  onValueChange={setCategoryFilter}
                  aria-label="Filter by category"
                  placeholder="Category"
                  searchPlaceholder="Filter category…"
                  className="h-8 w-32 text-xs"
                  options={[
                    { value: 'all', label: 'All types' },
                    ...PLACE_CATEGORIES.map((category) => ({ value: category, label: category })),
                  ]}
                />

                {cities.length > 0 && (
                  <Combobox
                    value={cityFilter}
                    onValueChange={setCityFilter}
                    aria-label="Filter by location"
                    placeholder="Location"
                    searchPlaceholder="Filter city…"
                    className="h-8 w-32 text-xs"
                    options={[
                      { value: 'all', label: 'All locations' },
                      ...cities.map((city) => ({ value: city, label: city })),
                    ]}
                  />
                )}

                <Combobox
                  value={sortMode}
                  onValueChange={(value) => setSortMode(value as SortMode)}
                  aria-label="Sort places"
                  placeholder="Sort"
                  searchPlaceholder="Sort by…"
                  className="h-8 w-28 text-xs"
                  options={[
                    { value: 'rating', label: 'Top rated' },
                    { value: 'visits', label: 'Most visited' },
                    { value: 'name', label: 'Name A–Z' },
                  ]}
                />
              </div>
            </div>

            {/* Places list */}
            <ScrollArea className="flex-1">
              {filteredPlaces.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-surface-2 text-muted-foreground">
                    <MapPinned className="size-5" aria-hidden="true" />
                  </span>
                  <p className="text-sm font-medium">{places.length === 0 ? 'No saved places yet' : 'No matching places'}</p>
                  <p className="max-w-xs text-xs text-muted-foreground">
                    {places.length === 0
                      ? 'Save restaurants, cafés, trails, and spots you want to visit or remember.'
                      : 'Try clearing a filter or searching by cuisine, city, or tag.'}
                  </p>
                  {(search || categoryFilter !== 'all' || cityFilter !== 'all') && (
                    <Button size="sm" variant="outline" className="mt-1 h-7 rounded-lg text-xs" onClick={() => { setSearch(''); setCategoryFilter('all'); setCityFilter('all'); }}>
                      Reset filters
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5 p-2">
                  {filteredPlaces.map((place) => {
                    const active = place.id === selectedId;
                    const Icon = CATEGORY_ICON[place.category] ?? MapPin;
                    const sub = [place.values.cuisine, place.values.location].filter(Boolean).join(' · ');
                    return (
                      <div
                        key={place.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(place.id)}
                        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedId(place.id); } }}
                        className={cn(
                          'group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          active ? 'bg-primary/10 ring-1 ring-inset ring-primary/35' : 'hover:bg-surface-2/75',
                        )}
                      >
                        <span className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-xl',
                          place.favorite ? 'bg-primary/15 text-primary' : 'bg-surface-2 text-muted-foreground',
                        )}>
                          <Icon className="size-4" aria-hidden="true" />
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-foreground">{place.title}</span>
                            {place.favorite && <Star className="size-3 shrink-0 fill-warning text-warning" aria-label="Favorite" />}
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {sub || place.category}
                            {place.log.length > 0 ? ` · ${place.log.length} visit${place.log.length === 1 ? '' : 's'}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {place.rating ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-warning/15 px-2 py-0.5 text-xxs font-semibold tabular-nums text-warning">
                              <Star className="size-2.5 fill-current" aria-hidden="true" />
                              {place.rating}
                            </span>
                          ) : (
                            <span className={cn('rounded-full px-2 py-0.5 text-xxs font-medium', STATUS_STYLE[place.status] ?? 'bg-surface-2 text-muted-foreground')}>
                              {place.status}
                            </span>
                          )}
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="h-7 w-7 opacity-0 transition-opacity hover:bg-background hover:text-success group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"
                            title="Log visit today"
                            aria-label={`Log visit to ${place.title}`}
                            onClick={(event) => { event.stopPropagation(); logVisit(place); }}
                          >
                            <Check className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>

          {/* Right Split-Pane Place Dossier */}
          {selectedPlace && (
            <PlaceDossier
              key={selectedPlace.id}
              place={selectedPlace}
              today={today}
              onClose={() => setSelectedId(null)}
              onUpdate={(updater) => updatePlace(selectedPlace.id, updater)}
              onDelete={() => deletePlace(selectedPlace)}
              onLogVisit={(note, date) => logVisit(selectedPlace, note, date)}
            />
          )}
        </div>
      )}
    </div>
  );
}

function PlaceDossier({
  place,
  today,
  onClose,
  onUpdate,
  onDelete,
  onLogVisit,
}: {
  place: LifeRecord;
  today: string;
  onClose: () => void;
  onUpdate: (updater: (current: LifeRecord) => LifeRecord) => void;
  onDelete: () => void;
  onLogVisit: (note: string, date: string) => void;
}) {
  const [tryDraft, setTryDraft] = useState('');
  const [visitNote, setVisitNote] = useState('');
  const [visitDate, setVisitDate] = useState(today);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [notesDraft, setNotesDraft] = useState(place.notes ?? '');
  const [openingDraft, setOpeningDraft] = useState(place.values.openingNotes ?? '');
  useEffect(() => { setNotesDraft(place.notes ?? ''); }, [place.notes]);
  useEffect(() => { setOpeningDraft(place.values.openingNotes ?? ''); }, [place.values.openingNotes]);

  const Icon = CATEGORY_ICON[place.category] ?? MapPin;

  const setField = (key: string, value: string) => {
    onUpdate((current) => {
      const next = { ...current.values };
      if (value.trim()) next[key] = value;
      else delete next[key];
      return { ...current, values: next };
    });
  };

  const addTryItem = () => {
    const title = tryDraft.trim();
    if (!title) return;
    onUpdate((current) => ({ ...current, checklist: [...current.checklist, { id: newLifeId('check'), title, done: false }] }));
    setTryDraft('');
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 flex-col gap-3 border-b border-border/75 bg-card/45 px-5 py-4">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <Icon className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-lg font-semibold tracking-tight">{place.title}</h3>
              <button
                type="button"
                onClick={() => onUpdate((current) => ({ ...current, favorite: !current.favorite }))}
                aria-label={place.favorite ? 'Remove favorite' : 'Mark favorite'}
                className="rounded-md p-1 text-muted-foreground hover:bg-surface-2 hover:text-warning"
              >
                <Star className={cn('size-4', place.favorite && 'fill-warning text-warning')} />
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              {[place.category, place.values.cuisine, place.values.location].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Select value={place.status} onValueChange={(status) => onUpdate((current) => ({ ...current, status }))}>
              <SelectTrigger className="h-7 w-32 rounded-lg text-xs shadow-none" aria-label="Place status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLACE_STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="icon-sm" variant="ghost" className="h-7 w-7" onClick={onClose} aria-label="Close place dossier">
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* Action & rating bar */}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" className="h-7 gap-1.5 rounded-lg px-2.5 text-xs" onClick={() => onLogVisit('Visited', today)}>
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            Log visit today
          </Button>
          {place.values.mapsUrl && (
            <a
              href={normalizeUrl(place.values.mapsUrl)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2.5 text-xs text-foreground hover:bg-surface-2"
            >
              <MapPin className="size-3 text-muted-foreground" aria-hidden="true" />
              Open map
              <ExternalLink className="size-2.5 text-muted-foreground" aria-hidden="true" />
            </a>
          )}
          <div className="flex items-center gap-0.5 rounded-lg border border-border/60 bg-surface/50 px-2 py-1" role="group" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                aria-label={`Rate ${value} stars`}
                onClick={() => onUpdate((current) => ({ ...current, rating: current.rating === value ? 0 : value }))}
                className="p-0.5 text-muted-foreground/60 hover:text-warning"
              >
                <Star className={cn('size-3.5', (place.rating ?? 0) >= value && 'fill-warning text-warning')} />
              </button>
            ))}
          </div>
          <label className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2 text-xs text-muted-foreground">
            <CalendarClock className="size-3 shrink-0" aria-hidden="true" />
            <span className="sr-only">Next visit date</span>
            <input
              type="date"
              value={place.date ?? ''}
              onChange={(event) => onUpdate((current) => ({ ...current, date: event.target.value || undefined }))}
              className="bg-transparent font-mono text-xs text-foreground outline-none"
            />
          </label>
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5">
          {/* Quick details */}
          <section className="grid gap-3 rounded-xl border border-border/75 bg-card/65 p-4 sm:grid-cols-2">
            <BlurInput label="Name" value={place.title} onSave={(value) => { if (value.trim()) onUpdate((c) => ({ ...c, title: value.trim() })); }} />
            <div className="flex flex-col gap-1">
              <span className="text-xxs font-medium text-muted-foreground">Category</span>
              <Select value={place.category} onValueChange={(category) => onUpdate((c) => ({ ...c, category }))}>
                <SelectTrigger className="h-8 rounded-lg text-xs" aria-label="Category"><SelectValue /></SelectTrigger>
                <SelectContent>{PLACE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <BlurInput label="Location / Neighborhood" value={place.values.location ?? ''} placeholder="Kreuzberg, Berlin" onSave={(v) => setField('location', v)} />
            <BlurInput label="Cuisine or kind" value={place.values.cuisine ?? ''} placeholder="Ramen, Specialty coffee, Alpine loop…" onSave={(v) => setField('cuisine', v)} />
            <div className="sm:col-span-2">
              <BlurInput label="Map or website URL" value={place.values.mapsUrl ?? ''} placeholder="https://maps.google.com/…" onSave={(v) => setField('mapsUrl', v)} />
            </div>
          </section>

          {/* Things to try checklist */}
          <section className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/65 p-4">
            <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Things to try ({place.checklist.length})</h4>
            <div className="flex items-center gap-2">
              <Input
                value={tryDraft}
                onChange={(event) => setTryDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') addTryItem(); }}
                placeholder="Add a dish, drink, exhibit, or trail section…"
                aria-label="Add thing to try"
                className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
              />
              <Button size="sm" variant="outline" className="h-8 rounded-lg px-2.5 text-xs" disabled={!tryDraft.trim()} onClick={addTryItem}>Add</Button>
            </div>
            {place.checklist.length > 0 && (
              <div className="flex flex-col gap-1">
                {place.checklist.map((item) => (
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

          {/* Visit Log */}
          <section className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/65 p-4">
            <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Visits ({place.log.length})</h4>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={visitNote}
                onChange={(event) => setVisitNote(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && visitNote.trim()) {
                    onLogVisit(visitNote, visitDate);
                    setVisitNote('');
                  }
                }}
                placeholder="Log a visit — who you went with, what stood out…"
                aria-label="Log visit note"
                className="h-8 min-w-[12rem] flex-1 rounded-lg bg-background/80 text-xs shadow-none"
              />
              <input
                type="date"
                value={visitDate}
                onChange={(event) => setVisitDate(event.target.value)}
                aria-label="Visit date"
                className="h-8 rounded-lg border border-border/75 bg-background/80 px-2 font-mono text-xs text-foreground outline-none"
              />
              <Button
                size="sm"
                variant="primary"
                className="h-8 rounded-lg px-3 text-xs"
                disabled={!visitNote.trim()}
                onClick={() => { onLogVisit(visitNote, visitDate); setVisitNote(''); }}
              >
                Log
              </Button>
            </div>
            {place.log.length > 0 && (
              <ol className="flex flex-col gap-1">
                {place.log.map((entry) => (
                  <li key={entry.id} className="group flex items-center gap-2.5 rounded-lg bg-surface/50 px-2.5 py-1.5 text-xs">
                    <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{entry.date}</span>
                    <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="h-6 w-6 opacity-0 group-hover:opacity-100 hover:text-destructive coarse:opacity-100"
                      aria-label={`Delete visit ${entry.title}`}
                      onClick={() => onUpdate((c) => ({ ...c, log: c.log.filter((e) => e.id !== entry.id) }))}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Opening notes & general notes */}
          <section className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xxs font-medium text-muted-foreground">Opening hours &amp; booking tips</span>
              <Textarea
                value={openingDraft}
                rows={3}
                placeholder="Closed Mondays, book 2 weeks ahead, cash only…"
                className="rounded-xl border-border/75 bg-card/60 text-xs"
                onChange={(event) => setOpeningDraft(event.target.value)}
                onBlur={() => { if (openingDraft !== (place.values.openingNotes ?? '')) setField('openingNotes', openingDraft); }}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xxs font-medium text-muted-foreground">Notes</span>
              <Textarea
                value={notesDraft}
                rows={3}
                placeholder="Atmosphere, best seats, recommendations…"
                className="rounded-xl border-border/75 bg-card/60 text-xs"
                onChange={(event) => setNotesDraft(event.target.value)}
                onBlur={() => {
                  const clean = notesDraft.trim() || undefined;
                  if (clean !== place.notes) onUpdate((c) => ({ ...c, notes: clean }));
                }}
              />
            </label>
          </section>

          <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/[0.04] px-4 py-3">
            <span className="text-xs text-muted-foreground">Remove {place.title} from Places</span>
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

function BlurInput({ label, value, placeholder, onSave }: { label: string; value: string; placeholder?: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xxs font-medium text-muted-foreground">{label}</span>
      <Input
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { if (draft !== value) onSave(draft); }}
        className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
      />
    </label>
  );
}
