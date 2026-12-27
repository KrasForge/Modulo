// Bespoke Personal CRM: People directory with live split-pane dossier, Keep-in-Touch
// relationship radar, Circles overview, and Birthdays & Gifts tracker.
// Reads and writes the canonical `personal-crm` life-collections store so Planner & Calendar
// follow-ups and HealthTracker person references stay 100% synced.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing, Briefcase, Cake, CalendarClock, Check, CheckCircle2, Coffee, ContactRound,
  ExternalLink, Gift, Globe, HeartHandshake, Mail, MapPin, MessageSquare, Phone, Plus,
  Search, Sparkles, Star, Trash2, Users, Utensils, X,
} from 'lucide-react';
import {
  Button, Checkbox, Combobox, Input, ScrollArea, Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue, Textarea, cn, useToast,
} from '@/ui';
import { DAY_BLOCKS, dayBlockName, type DayBlockId } from '../../features/workspace/dayBlocks';
import {
  LIFE_RECURRENCES, emptyLifeCollection, newLifeId, type LifeCollectionData,
  type LifeRecurrence, type LifeRecord,
} from '../../features/workspace/lifeStore';
import { useLifeCollection } from '../../features/workspace/useLifeCollection';
import { useInHubTopBar } from '../../features/workspace/plugins/hubChrome';
import { addDays, isoDate } from '../../features/workspace/planner';
import {
  CADENCE_OPTIONS, CRM_CIRCLES, CRM_STATUSES, INTERACTION_CHANNELS,
  cadenceDaysOf, formatInteractionTitle, initialsOf, lastContactOf, nextBirthdayOf,
  nextFollowUpAfterContact, parseInteractionTitle, reconnectUrgency, relationshipFreshness,
  type InteractionChannel,
} from './personalCrmModel';

type CrmTab = 'people' | 'radar' | 'circles' | 'birthdays';
type DossierTab = 'timeline' | 'profile' | 'gifts';
type SortMode = 'urgency' | 'recent' | 'name' | 'birthday';

const CHANNEL_ICON: Record<InteractionChannel, typeof Phone> = {
  Call: Phone,
  Coffee,
  Message: MessageSquare,
  Email: Mail,
  Dinner: Utensils,
  Note: Sparkles,
};

const FRESHNESS_STYLE = {
  overdue: 'bg-destructive/15 text-destructive',
  'due-soon': 'bg-warning/15 text-warning',
  'on-track': 'bg-success/15 text-success',
  dormant: 'bg-surface-2 text-muted-foreground',
  unset: 'bg-surface-2/80 text-muted-foreground',
} as const;

export function PersonalCrmView() {
  const inHubTopBar = useInHubTopBar();
  const { toast } = useToast();
  const [collection, persist, ready] = useLifeCollection('personal-crm');
  const data: LifeCollectionData = collection ?? emptyLifeCollection();
  const people = data.records;
  const today = isoDate(new Date());

  const [tab, setTab] = useState<CrmTab>('people');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [circleFilter, setCircleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('urgency');

  // Inline quick-add person state
  const [quickName, setQuickName] = useState('');
  const [quickCircle, setQuickCircle] = useState<string>('Friend');
  const quickInputRef = useRef<HTMLInputElement>(null);

  const selectedPerson = useMemo(
    () => people.find((person) => person.id === selectedId) ?? null,
    [people, selectedId],
  );

  // Mutations on the canonical `personal-crm` LifeCollectionData
  const updatePerson = (id: string, updater: (person: LifeRecord) => LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.map((person) => (person.id === id ? updater(person) : person)),
    }));
  };

  const createPerson = (name: string, circle: string = 'Friend') => {
    const clean = name.trim();
    if (!clean) return;
    const record: LifeRecord = {
      id: newLifeId('record'),
      title: clean,
      status: 'Active',
      category: circle,
      recurrence: 'Once',
      favorite: false,
      tags: [],
      values: { cadenceDays: circle === 'Family' || circle === 'Friend' ? '30' : '90' },
      checklist: [],
      log: [],
    };
    if (persist((current) => ({ ...current, records: [record, ...current.records] }))) {
      setSelectedId(record.id);
      setTab('people');
      setQuickName('');
      toast({ title: `Added ${clean}`, description: `Placed in ${circle}.` });
    }
  };

  const deletePerson = (person: LifeRecord) => {
    persist((current) => ({
      ...current,
      records: current.records.filter((entry) => entry.id !== person.id),
      occurrenceCompletions: current.occurrenceCompletions.filter((entry) => entry.recordId !== person.id),
    }));
    if (selectedId === person.id) setSelectedId(null);
    toast({ title: `Removed ${person.title}` });
  };

  const logInteraction = (
    person: LifeRecord,
    channel: InteractionChannel,
    summary: string,
    date: string = today,
    advanceFollowUp: boolean = true,
  ) => {
    const entry = { id: newLifeId('log'), date, title: formatInteractionTitle(channel, summary) };
    updatePerson(person.id, (current) => {
      const currentLast = current.values.lastContact;
      const nextLast = !currentLast || date >= currentLast ? date : currentLast;
      const nextDate = advanceFollowUp ? nextFollowUpAfterContact(current, date) : current.date;
      return {
        ...current,
        status: current.status === 'Follow up' || current.status === 'Waiting' ? 'Active' : current.status,
        date: nextDate,
        values: { ...current.values, lastContact: nextLast },
        log: [entry, ...current.log].sort((a, b) => b.date.localeCompare(a.date)),
      };
    });
  };

  const markCaughtUp = (person: LifeRecord) => {
    logInteraction(person, 'Note', 'Caught up', today, true);
    const cadence = cadenceDaysOf(person);
    toast({
      title: `Caught up with ${person.title}`,
      description: cadence ? `Next follow-up set in ${cadence} days.` : 'Last contact updated to today.',
    });
  };

  const snoozeFollowUp = (person: LifeRecord, days: number) => {
    const base = person.date && person.date > today ? person.date : today;
    const nextDate = addDays(base, days);
    updatePerson(person.id, (current) => ({ ...current, date: nextDate }));
    toast({ title: `Snoozed ${person.title}`, description: `Follow-up moved to ${nextDate}.` });
  };

  // Computed metrics for radar & badges
  const radar = useMemo(() => {
    const overdue: LifeRecord[] = [];
    const dueSoon: LifeRecord[] = [];
    const upcomingBirthdays: Array<{ person: LifeRecord; birthday: NonNullable<ReturnType<typeof nextBirthdayOf>> }> = [];

    for (const person of people) {
      const info = relationshipFreshness(person, today);
      if (info.state === 'overdue') overdue.push(person);
      else if (info.state === 'due-soon') dueSoon.push(person);

      const bday = nextBirthdayOf(person.values.birthday, today);
      if (bday) upcomingBirthdays.push({ person, birthday: bday });
    }

    overdue.sort((a, b) => reconnectUrgency(a, today) - reconnectUrgency(b, today));
    dueSoon.sort((a, b) => reconnectUrgency(a, today) - reconnectUrgency(b, today));
    upcomingBirthdays.sort((a, b) => a.birthday.daysUntil - b.birthday.daysUntil);

    return {
      overdue,
      dueSoon,
      needsAttentionCount: overdue.length + dueSoon.length,
      upcomingBirthdays,
      birthdaysNext30: upcomingBirthdays.filter((item) => item.birthday.daysUntil <= 30),
      innerCircleCount: people.filter((person) => person.favorite).length,
    };
  }, [people, today]);

  // Filtered & sorted people list
  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = people.filter((person) => {
      if (circleFilter === 'inner' && !person.favorite) return false;
      if (circleFilter !== 'all' && circleFilter !== 'inner' && person.category !== circleFilter) return false;
      if (statusFilter === 'needs-touch') {
        const state = relationshipFreshness(person, today).state;
        if (state !== 'overdue' && state !== 'due-soon') return false;
      } else if (statusFilter !== 'all' && person.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        person.title,
        person.category,
        person.status,
        person.notes ?? '',
        person.tags.join(' '),
        Object.values(person.values).join(' '),
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'name') return a.title.localeCompare(b.title);
      if (sortMode === 'recent') {
        const la = lastContactOf(a) ?? '';
        const lb = lastContactOf(b) ?? '';
        return lb.localeCompare(la) || a.title.localeCompare(b.title);
      }
      if (sortMode === 'birthday') {
        const ba = nextBirthdayOf(a.values.birthday, today)?.daysUntil ?? 9999;
        const bb = nextBirthdayOf(b.values.birthday, today)?.daysUntil ?? 9999;
        return ba - bb || a.title.localeCompare(b.title);
      }
      // Default: inner circle boost + reconnect urgency
      return reconnectUrgency(a, today) - reconnectUrgency(b, today) || Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title);
    });
  }, [people, search, circleFilter, statusFilter, sortMode, today]);

  const openPerson = (id: string) => {
    setSelectedId(id);
    setTab('people');
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Unified top command bar */}
      <header
        className={cn(
          'flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 bg-background/95 px-4 py-2 backdrop-blur',
          inHubTopBar && 'border-b-border/60',
        )}
      >
        {!inHubTopBar && (
          <div className="mr-1 flex items-center gap-2">
            <ContactRound className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight">People</h2>
          </div>
        )}

        <div className="inline-flex items-center rounded-lg bg-surface-2/80 p-0.5" role="tablist" aria-label="CRM sections">
          {([
            ['people', 'People', people.length],
            ['radar', 'Keep in touch', radar.needsAttentionCount],
            ['circles', 'Circles', undefined],
            ['birthdays', 'Birthdays & Gifts', radar.birthdaysNext30.length || undefined],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                tab === key
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>{label}</span>
              {count !== undefined && count > 0 && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-px font-mono text-xxs tabular-nums',
                    key === 'radar'
                      ? 'bg-warning/15 text-warning'
                      : 'bg-surface-2 text-muted-foreground',
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            className="h-8 gap-1.5 rounded-lg px-3 text-xs"
            onClick={() => {
              setTab('people');
              window.setTimeout(() => quickInputRef.current?.focus(), 40);
            }}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add person
          </Button>
        </div>
      </header>

      {/* Main Workspace */}
      {tab === 'people' && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Directory Pane */}
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-col',
              selectedPerson ? 'w-full border-r border-border/75 md:w-[22rem] lg:w-[25rem] md:shrink-0' : 'mx-auto w-full max-w-5xl flex-1',
            )}
          >
            {/* Inline quick-add + filters */}
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/60 p-3.5">
              {/* Quick add person bar */}
              <div className="flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface/60 px-2.5 py-1.5 focus-within:border-primary/60 focus-within:bg-background">
                <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <input
                  ref={quickInputRef}
                  type="text"
                  value={quickName}
                  disabled={!ready}
                  onChange={(event) => setQuickName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') createPerson(quickName, quickCircle);
                    if (event.key === 'Escape') setQuickName('');
                  }}
                  placeholder="Add a person… (Enter to create)"
                  aria-label="Add a person"
                  className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <Select value={quickCircle} onValueChange={setQuickCircle}>
                  <SelectTrigger className="h-7 w-28 border-border/60 bg-background/70 text-xs shadow-none" aria-label="Circle for new person">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CRM_CIRCLES.map((circle) => <SelectItem key={circle} value={circle}>{circle}</SelectItem>)}
                  </SelectContent>
                </Select>
                {quickName.trim() && (
                  <Button size="sm" variant="primary" className="h-7 rounded-lg px-2.5 text-xs" onClick={() => createPerson(quickName, quickCircle)}>
                    Add
                  </Button>
                )}
              </div>

              {/* Search & compact Combobox filters */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative min-w-[10rem] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search people, companies, cities, tags…"
                    aria-label="Search people"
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
                  value={circleFilter}
                  onValueChange={setCircleFilter}
                  aria-label="Filter by circle"
                  placeholder="Circle"
                  searchPlaceholder="Filter circle…"
                  className="h-8 w-32 text-xs"
                  options={[
                    { value: 'all', label: 'All circles' },
                    { value: 'inner', label: 'Inner Circle' },
                    ...CRM_CIRCLES.map((circle) => ({ value: circle, label: circle })),
                  ]}
                />

                <Combobox
                  value={statusFilter}
                  onValueChange={setStatusFilter}
                  aria-label="Filter by status"
                  placeholder="Status"
                  searchPlaceholder="Filter status…"
                  className="h-8 w-32 text-xs"
                  options={[
                    { value: 'all', label: 'All statuses' },
                    { value: 'needs-touch', label: 'Needs reconnect' },
                    ...CRM_STATUSES.map((status) => ({ value: status, label: status })),
                  ]}
                />

                <Combobox
                  value={sortMode}
                  onValueChange={(value) => setSortMode(value as SortMode)}
                  aria-label="Sort contacts"
                  placeholder="Sort"
                  searchPlaceholder="Sort by…"
                  className="h-8 w-32 text-xs"
                  options={[
                    { value: 'urgency', label: 'Needs touch' },
                    { value: 'recent', label: 'Last contact' },
                    { value: 'name', label: 'Name A–Z' },
                    { value: 'birthday', label: 'Next birthday' },
                  ]}
                />
              </div>
            </div>

            {/* People rows */}
            <ScrollArea className="flex-1">
              {filteredPeople.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-surface-2 text-muted-foreground">
                    <Users className="size-5" aria-hidden="true" />
                  </span>
                  <p className="text-sm font-medium text-foreground">
                    {people.length === 0 ? 'Your personal CRM is empty' : 'No matching people'}
                  </p>
                  <p className="max-w-xs text-xs text-muted-foreground">
                    {people.length === 0
                      ? 'Add friends, family, and collaborators above to track stay-in-touch cadences, birthdays, interactions, and gift ideas.'
                      : 'Try clearing a filter or searching by name, company, city, or tag.'}
                  </p>
                  {(search || circleFilter !== 'all' || statusFilter !== 'all') && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-1 h-7 rounded-lg text-xs"
                      onClick={() => { setSearch(''); setCircleFilter('all'); setStatusFilter('all'); }}
                    >
                      Reset filters
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5 p-2">
                  {filteredPeople.map((person) => {
                    const active = person.id === selectedId;
                    const freshness = relationshipFreshness(person, today);
                    const bday = nextBirthdayOf(person.values.birthday, today);
                    const birthdaySoon = bday && bday.daysUntil <= 30;
                    const subtitle = [
                      person.values.relationship || person.values.role,
                      person.values.company,
                      person.values.location,
                    ].filter(Boolean).join(' · ');

                    return (
                      <div
                        key={person.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(person.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedId(person.id);
                          }
                        }}
                        className={cn(
                          'group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          active
                            ? 'bg-primary/10 ring-1 ring-inset ring-primary/35'
                            : 'hover:bg-surface-2/75',
                        )}
                      >
                        {/* Monogram avatar */}
                        <div
                          className={cn(
                            'relative flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold tracking-tight',
                            person.favorite
                              ? 'bg-primary/15 text-primary ring-1 ring-primary/30'
                              : 'bg-surface-2 text-foreground/85',
                          )}
                        >
                          {initialsOf(person.title)}
                          {person.favorite && (
                            <span
                              className="absolute -bottom-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-full bg-background"
                              aria-label="Inner circle"
                            >
                              <Star className="size-2.5 fill-warning text-warning" />
                            </span>
                          )}
                        </div>

                        {/* Identity */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-foreground">{person.title}</span>
                            <span className="shrink-0 rounded-full bg-surface-2/90 px-1.5 py-px text-xxs text-muted-foreground">
                              {person.category}
                            </span>
                            {birthdaySoon && (
                              <span
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-info/15 px-1.5 py-px text-xxs font-medium text-info"
                                title={`Birthday ${bday.shortDate}`}
                              >
                                <Cake className="size-2.5" aria-hidden="true" />
                                {bday.daysUntil === 0 ? 'Today' : `${bday.daysUntil}d`}
                              </span>
                            )}
                          </div>
                          {subtitle ? (
                            <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
                          ) : (
                            <p className="truncate text-xxs text-muted-foreground/70">
                              {person.values.email || person.values.phone || `${person.log.length} interaction${person.log.length === 1 ? '' : 's'}`}
                            </p>
                          )}
                        </div>

                        {/* Freshness + quick caught-up hover action */}
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-xxs font-medium tabular-nums',
                              FRESHNESS_STYLE[freshness.state],
                            )}
                          >
                            {freshness.label}
                          </span>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="h-7 w-7 opacity-0 transition-opacity hover:bg-background hover:text-success group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"
                            title="Log caught up today"
                            aria-label={`Mark caught up with ${person.title}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              markCaughtUp(person);
                            }}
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

          {/* Right Split-Pane Contact Dossier */}
          {selectedPerson && (
            <ContactDossier
              key={selectedPerson.id}
              person={selectedPerson}
              today={today}
              onClose={() => setSelectedId(null)}
              onUpdate={(updater) => updatePerson(selectedPerson.id, updater)}
              onDelete={() => deletePerson(selectedPerson)}
              onLog={(channel, summary, date, advance) => logInteraction(selectedPerson, channel, summary, date, advance)}
              onCaughtUp={() => markCaughtUp(selectedPerson)}
              onSnooze={(days) => snoozeFollowUp(selectedPerson, days)}
            />
          )}
        </div>
      )}

      {/* Keep in Touch Radar */}
      {tab === 'radar' && (
        <ScrollArea className="flex-1">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 lg:p-6">
            {/* Compact KPI Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border/75 bg-card/70 p-3.5">
                <span className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">Overdue</span>
                <p className={cn('mt-1 text-2xl font-semibold tabular-nums', radar.overdue.length > 0 ? 'text-destructive' : 'text-foreground')}>
                  {radar.overdue.length}
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-card/70 p-3.5">
                <span className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">Due soon</span>
                <p className={cn('mt-1 text-2xl font-semibold tabular-nums', radar.dueSoon.length > 0 ? 'text-warning' : 'text-foreground')}>
                  {radar.dueSoon.length}
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-card/70 p-3.5">
                <span className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">Birthdays (30d)</span>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-info">{radar.birthdaysNext30.length}</p>
              </div>
              <div className="rounded-xl border border-border/75 bg-card/70 p-3.5">
                <span className="text-xxs font-medium uppercase tracking-wider text-muted-foreground">Inner circle</span>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{radar.innerCircleCount}</p>
              </div>
            </div>

            {/* Needs attention list */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold tracking-tight">Needs a touchpoint</h3>
                  <p className="text-xs text-muted-foreground">Overdue follow-ups and contacts drifting past their keep-in-touch cadence.</p>
                </div>
              </div>

              {radar.overdue.length + radar.dueSoon.length === 0 ? (
                <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-card/60 p-5">
                  <CheckCircle2 className="size-5 text-success" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium">All relationships are up to date</p>
                    <p className="text-xs text-muted-foreground">Set a keep-in-touch cadence on any contact to get gentle reconnect reminders here.</p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border/75 bg-card/70">
                  {[...radar.overdue, ...radar.dueSoon].map((person) => {
                    const freshness = relationshipFreshness(person, today);
                    const last = lastContactOf(person);
                    return (
                      <div key={person.id} className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-surface/60">
                        <button
                          type="button"
                          onClick={() => openPerson(person.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold">
                            {initialsOf(person.title)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium">{person.title}</span>
                              <span className="rounded-full bg-surface-2 px-1.5 py-px text-xxs text-muted-foreground">{person.category}</span>
                              <span className={cn('rounded-full px-2 py-px text-xxs font-medium tabular-nums', FRESHNESS_STYLE[freshness.state])}>
                                {freshness.label}
                              </span>
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {[
                                person.values.relationship || person.values.company,
                                last ? `Last contact ${last}` : 'No contact logged yet',
                              ].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button size="sm" variant="primary" className="h-7 rounded-lg px-2.5 text-xs" onClick={() => markCaughtUp(person)}>
                            <Check className="size-3.5" aria-hidden="true" />
                            Caught up
                          </Button>
                          <Button size="sm" variant="outline" className="h-7 rounded-lg px-2 text-xs" onClick={() => snoozeFollowUp(person, 7)}>
                            +7d
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 rounded-lg px-2 text-xs text-muted-foreground" onClick={() => snoozeFollowUp(person, 30)}>
                            +30d
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Upcoming Birthdays preview */}
            {radar.birthdaysNext30.length > 0 && (
              <section className="flex flex-col gap-2.5">
                <h3 className="text-sm font-semibold tracking-tight">Upcoming birthdays (next 30 days)</h3>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {radar.birthdaysNext30.map(({ person, birthday }) => {
                    const openGifts = person.checklist.filter((item) => !item.done).length;
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => openPerson(person.id)}
                        className="flex items-center gap-3 rounded-xl border border-border/75 bg-card/70 p-3 text-left transition-colors hover:border-border hover:bg-surface"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-info/15 text-info">
                          <Cake className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{person.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {birthday.shortDate}
                            {birthday.turningAge !== null ? ` · turns ${birthday.turningAge}` : ''}
                            {openGifts > 0 ? ` · ${openGifts} gift idea${openGifts === 1 ? '' : 's'}` : ''}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-info/15 px-2 py-0.5 text-xxs font-semibold tabular-nums text-info">
                          {birthday.daysUntil === 0 ? 'Today!' : `In ${birthday.daysUntil}d`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </ScrollArea>
      )}

      {/* Circles View */}
      {tab === 'circles' && (
        <ScrollArea className="flex-1">
          <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 lg:p-6">
            {([
              { id: 'inner', title: 'Inner Circle', subtitle: 'Starred closest relationships', members: people.filter((person) => person.favorite) },
              ...CRM_CIRCLES.map((circle) => ({
                id: circle,
                title: circle,
                subtitle: `${circle} circle`,
                members: people.filter((person) => person.category === circle),
              })),
            ]).map((group) => {
              const dueCount = group.members.filter((person) => {
                const state = relationshipFreshness(person, today).state;
                return state === 'overdue' || state === 'due-soon';
              }).length;
              return (
                <section key={group.id} className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card/70 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        {group.id === 'inner' && <Star className="size-3.5 fill-warning text-warning" aria-hidden="true" />}
                        <h3 className="text-sm font-semibold tracking-tight">{group.title}</h3>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {group.members.length} {group.members.length === 1 ? 'person' : 'people'}
                        {dueCount > 0 ? ` · ${dueCount} needs touch` : ''}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setCircleFilter(group.id);
                        setStatusFilter('all');
                        setTab('people');
                      }}
                    >
                      Filter
                    </Button>
                  </div>

                  {group.members.length === 0 ? (
                    <p className="py-4 text-xs text-muted-foreground/80">No one in this circle yet.</p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {group.members.slice(0, 6).map((person) => {
                        const freshness = relationshipFreshness(person, today);
                        return (
                          <button
                            key={person.id}
                            type="button"
                            onClick={() => openPerson(person.id)}
                            className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2/75"
                          >
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xxs font-semibold">
                              {initialsOf(person.title)}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-xs font-medium">{person.title}</span>
                            <span className={cn('shrink-0 rounded-full px-1.5 py-px text-xxs tabular-nums', FRESHNESS_STYLE[freshness.state])}>
                              {freshness.label}
                            </span>
                          </button>
                        );
                      })}
                      {group.members.length > 6 && (
                        <button
                          type="button"
                          onClick={() => { setCircleFilter(group.id); setTab('people'); }}
                          className="px-2 pt-1 text-left text-xxs font-medium text-muted-foreground hover:text-foreground"
                        >
                          +{group.members.length - 6} more
                        </button>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </ScrollArea>
      )}

      {/* Birthdays & Gifts View */}
      {tab === 'birthdays' && (
        <BirthdaysAndGiftsView
          people={people}
          today={today}
          onOpenPerson={openPerson}
          onUpdatePerson={updatePerson}
        />
      )}
    </div>
  );
}

/** Rich live-editable dossier for a single contact. */
function ContactDossier({
  person,
  today,
  onClose,
  onUpdate,
  onDelete,
  onLog,
  onCaughtUp,
  onSnooze,
}: {
  person: LifeRecord;
  today: string;
  onClose: () => void;
  onUpdate: (updater: (current: LifeRecord) => LifeRecord) => void;
  onDelete: () => void;
  onLog: (channel: InteractionChannel, summary: string, date: string, advanceFollowUp: boolean) => void;
  onCaughtUp: () => void;
  onSnooze: (days: number) => void;
}) {
  const [section, setSection] = useState<DossierTab>('timeline');
  const [channel, setChannel] = useState<InteractionChannel>('Coffee');
  const [logDate, setLogDate] = useState(today);
  const [logSummary, setLogSummary] = useState('');
  const [giftDraft, setGiftDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Buffered freeform notes saved on blur
  const [notesDraft, setNotesDraft] = useState(person.notes ?? '');
  useEffect(() => { setNotesDraft(person.notes ?? ''); }, [person.notes]);

  const freshness = relationshipFreshness(person, today);
  const last = lastContactOf(person);
  const bday = nextBirthdayOf(person.values.birthday, today);

  const setField = (key: string, value: string) => {
    onUpdate((current) => {
      const nextValues = { ...current.values };
      if (value.trim()) nextValues[key] = value;
      else delete nextValues[key];
      return { ...current, values: nextValues };
    });
  };

  const submitLog = () => {
    if (!logSummary.trim()) return;
    onLog(channel, logSummary, logDate || today, true);
    setLogSummary('');
    setLogDate(today);
  };

  const addGift = () => {
    const title = giftDraft.trim();
    if (!title) return;
    onUpdate((current) => ({
      ...current,
      checklist: [...current.checklist, { id: newLifeId('check'), title, done: false }],
    }));
    setGiftDraft('');
  };

  const addTag = () => {
    const clean = tagDraft.trim();
    if (!clean || person.tags.includes(clean)) { setTagDraft(''); return; }
    onUpdate((current) => ({ ...current, tags: [...current.tags, clean] }));
    setTagDraft('');
  };

  const openGifts = person.checklist.filter((item) => !item.done).length;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* Identity Header */}
      <div className="flex shrink-0 flex-col gap-3 border-b border-border/75 bg-card/45 px-5 py-4">
        <div className="flex items-start gap-3.5">
          <div
            className={cn(
              'flex size-12 shrink-0 items-center justify-center rounded-2xl text-base font-semibold tracking-tight',
              person.favorite ? 'bg-primary/15 text-primary ring-1 ring-primary/35' : 'bg-surface-2 text-foreground',
            )}
          >
            {initialsOf(person.title)}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-lg font-semibold tracking-tight text-foreground">{person.title}</h3>
              <button
                type="button"
                onClick={() => onUpdate((current) => ({ ...current, favorite: !current.favorite }))}
                aria-label={person.favorite ? 'Remove from Inner Circle' : 'Add to Inner Circle'}
                aria-pressed={person.favorite}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-warning"
              >
                <Star className={cn('size-4', person.favorite && 'fill-warning text-warning')} />
              </button>
              <span className={cn('rounded-full px-2 py-0.5 text-xxs font-medium tabular-nums', FRESHNESS_STYLE[freshness.state])}>
                {freshness.label}
              </span>
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
              {person.values.relationship && <span>{person.values.relationship}</span>}
              {(person.values.role || person.values.company) && (
                <span className="inline-flex items-center gap-1">
                  <Briefcase className="size-3" aria-hidden="true" />
                  {[person.values.role, person.values.company].filter(Boolean).join(' @ ')}
                </span>
              )}
              {person.values.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3" aria-hidden="true" />
                  {person.values.location}
                </span>
              )}
              {bday && (
                <span className="inline-flex items-center gap-1 text-info">
                  <Cake className="size-3" aria-hidden="true" />
                  {bday.shortDate} ({bday.daysUntil === 0 ? 'today!' : `in ${bday.daysUntil}d`})
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Select value={person.category} onValueChange={(category) => onUpdate((current) => ({ ...current, category }))}>
              <SelectTrigger className="h-7 w-28 rounded-lg border-border/75 bg-background/70 text-xs shadow-none" aria-label="Circle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CRM_CIRCLES.map((circle) => <SelectItem key={circle} value={circle}>{circle}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={person.status} onValueChange={(status) => onUpdate((current) => ({ ...current, status }))}>
              <SelectTrigger className="h-7 w-28 rounded-lg border-border/75 bg-background/70 text-xs shadow-none" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CRM_STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="icon-sm" variant="ghost" className="h-7 w-7" onClick={onClose} aria-label="Close contact dossier">
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* 1-Click Action Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="primary" className="h-7 gap-1.5 rounded-lg px-2.5 text-xs" onClick={onCaughtUp}>
            <Check className="size-3.5" aria-hidden="true" />
            Caught up today
          </Button>
          <Button size="sm" variant="outline" className="h-7 rounded-lg px-2 text-xs" onClick={() => onSnooze(7)}>
            +7d
          </Button>
          <Button size="sm" variant="outline" className="h-7 rounded-lg px-2 text-xs" onClick={() => onSnooze(30)}>
            +30d
          </Button>

          <div className="mx-1 h-4 w-px bg-border/70" aria-hidden="true" />

          {person.values.email && (
            <a
              href={`mailto:${person.values.email}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2.5 text-xs text-foreground transition-colors hover:bg-surface-2"
            >
              <Mail className="size-3 text-muted-foreground" aria-hidden="true" />
              Email
            </a>
          )}
          {person.values.phone && (
            <a
              href={`tel:${person.values.phone}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2.5 text-xs text-foreground transition-colors hover:bg-surface-2"
            >
              <Phone className="size-3 text-muted-foreground" aria-hidden="true" />
              Call
            </a>
          )}
          {person.values.website && (
            <a
              href={/^https?:\/\//i.test(person.values.website) ? person.values.website : `https://${person.values.website}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2.5 text-xs text-foreground transition-colors hover:bg-surface-2"
            >
              <Globe className="size-3 text-muted-foreground" aria-hidden="true" />
              Link
              <ExternalLink className="size-2.5 text-muted-foreground" aria-hidden="true" />
            </a>
          )}

          {/* Cadence + Next follow-up inline controls */}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Select
              value={person.values.cadenceDays || 'none'}
              onValueChange={(value) => setField('cadenceDays', value === 'none' ? '' : value)}
            >
              <SelectTrigger className="h-7 w-36 rounded-lg border-border/75 bg-surface/60 text-xs shadow-none" aria-label="Keep in touch cadence">
                <BellRing className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CADENCE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value || 'none'} value={opt.value || 'none'}>{opt.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <label className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border/75 bg-surface/60 px-2 text-xs text-muted-foreground">
              <CalendarClock className="size-3 shrink-0" aria-hidden="true" />
              <span className="sr-only">Next follow-up date</span>
              <input
                type="date"
                value={person.date ?? ''}
                onChange={(event) => onUpdate((current) => ({ ...current, date: event.target.value || undefined }))}
                className="bg-transparent font-mono text-xs text-foreground outline-none"
              />
            </label>
          </div>
        </div>

        {/* Dossier Section Tabs */}
        <div className="flex items-center gap-1 pt-0.5" role="tablist" aria-label="Contact sections">
          {([
            ['timeline', 'Timeline & Notes', person.log.length],
            ['profile', 'Profile & Context', undefined],
            ['gifts', 'Gifts & Promises', openGifts || undefined],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={section === key}
              onClick={() => setSection(key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                section === key
                  ? 'bg-surface-2 text-foreground'
                  : 'text-muted-foreground hover:bg-surface-2/60 hover:text-foreground',
              )}
            >
              <span>{label}</span>
              {count !== undefined && count > 0 && (
                <span className="rounded-full bg-background/80 px-1.5 py-px font-mono text-xxs tabular-nums text-muted-foreground">
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Dossier Body */}
      <ScrollArea className="flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5">
          {section === 'timeline' && (
            <>
              {/* Quick Interaction Logger */}
              <section className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Interaction channel">
                    {INTERACTION_CHANNELS.map((item) => {
                      const Icon = CHANNEL_ICON[item];
                      return (
                        <button
                          key={item}
                          type="button"
                          role="radio"
                          aria-checked={channel === item}
                          onClick={() => setChannel(item)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xxs font-medium transition-colors',
                            channel === item
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-surface-2/70 text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <Icon className="size-3" aria-hidden="true" />
                          {item}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="date"
                    value={logDate}
                    aria-label="Interaction date"
                    onChange={(event) => setLogDate(event.target.value)}
                    className="rounded-md border border-border/70 bg-background/80 px-2 py-0.5 font-mono text-xxs text-foreground outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={logSummary}
                    onChange={(event) => setLogSummary(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') submitLog(); }}
                    placeholder={`Log a ${channel.toLowerCase()} with ${person.title}…`}
                    aria-label="Log interaction"
                    className="h-8 rounded-lg bg-background/80 text-xs shadow-none"
                  />
                  <Button size="sm" variant="primary" className="h-8 rounded-lg px-3 text-xs" disabled={!logSummary.trim()} onClick={submitLog}>
                    Log
                  </Button>
                </div>
              </section>

              {/* Context & Notes */}
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Context &amp; notes</h4>
                  {last && <span className="text-xxs text-muted-foreground">Last contact: {last}</span>}
                </div>
                <Textarea
                  value={notesDraft}
                  rows={3}
                  placeholder="Key context, current projects, conversation threads to pick up next time…"
                  className="rounded-xl border-border/75 bg-card/60 text-sm focus-visible:bg-background"
                  onChange={(event) => setNotesDraft(event.target.value)}
                  onBlur={() => {
                    const clean = notesDraft.trim() || undefined;
                    if (clean !== person.notes) onUpdate((current) => ({ ...current, notes: clean }));
                  }}
                />
                {(person.values.likes || person.values.partnerOrFamily || person.values.howWeMet) && (
                  <div className="flex flex-wrap gap-2 pt-0.5 text-xs text-muted-foreground">
                    {person.values.howWeMet && (
                      <span className="rounded-lg border border-border/60 bg-surface/55 px-2.5 py-1">
                        <strong className="font-medium text-foreground/85">Met:</strong> {person.values.howWeMet}
                      </span>
                    )}
                    {person.values.partnerOrFamily && (
                      <span className="rounded-lg border border-border/60 bg-surface/55 px-2.5 py-1">
                        <strong className="font-medium text-foreground/85">Family:</strong> {person.values.partnerOrFamily}
                      </span>
                    )}
                    {person.values.likes && (
                      <span className="rounded-lg border border-border/60 bg-surface/55 px-2.5 py-1">
                        <strong className="font-medium text-foreground/85">Likes:</strong> {person.values.likes}
                      </span>
                    )}
                  </div>
                )}
              </section>

              {/* Interaction History Timeline */}
              <section className="flex flex-col gap-2">
                <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                  Interaction timeline ({person.log.length})
                </h4>
                {person.log.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                    No interactions logged yet. Log a call, coffee, or note above to start tracking your history.
                  </p>
                ) : (
                  <ol className="flex flex-col gap-1.5">
                    {person.log.map((entry) => {
                      const parsed = parseInteractionTitle(entry.title);
                      const Icon = CHANNEL_ICON[parsed.channel];
                      return (
                        <li
                          key={entry.id}
                          className="group flex items-start gap-3 rounded-xl border border-border/60 bg-card/55 px-3 py-2.5"
                        >
                          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground">
                            <Icon className="size-3.5" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-xxs font-semibold text-foreground/90">{parsed.channel}</span>
                              <span className="font-mono text-xxs tabular-nums text-muted-foreground">{entry.date}</span>
                            </div>
                            <p className="mt-0.5 text-sm text-foreground/90">{parsed.summary}</p>
                          </div>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="h-6 w-6 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"
                            aria-label={`Delete interaction ${parsed.summary}`}
                            onClick={() => onUpdate((current) => ({ ...current, log: current.log.filter((item) => item.id !== entry.id) }))}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </>
          )}

          {section === 'profile' && (
            <div className="flex flex-col gap-5">
              {/* Identity & Contact */}
              <section className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card/65 p-4">
                <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Identity &amp; contact</h4>
                <div className="grid gap-3 sm:grid-cols-2">
                  <ProfileField label="Full name" value={person.title} onSave={(value) => { if (value.trim()) onUpdate((current) => ({ ...current, title: value.trim() })); }} />
                  <ProfileField label="Relationship" value={person.values.relationship ?? ''} placeholder="Close friend, mentor, sister…" onSave={(value) => setField('relationship', value)} />
                  <ProfileField label="Email" value={person.values.email ?? ''} placeholder="name@example.com" onSave={(value) => setField('email', value)} />
                  <ProfileField label="Phone" value={person.values.phone ?? ''} placeholder="+49 …" onSave={(value) => setField('phone', value)} />
                  <ProfileField label="Signal / Matrix / Handle" value={person.values.handle ?? ''} placeholder="@handle" onSave={(value) => setField('handle', value)} />
                  <ProfileField label="Website / Profile URL" value={person.values.website ?? ''} placeholder="https://…" onSave={(value) => setField('website', value)} />
                  <ProfileField label="Birthday" type="date" value={person.values.birthday ?? ''} onSave={(value) => setField('birthday', value)} />
                  <ProfileField label="Last contact" type="date" value={person.values.lastContact ?? ''} onSave={(value) => setField('lastContact', value)} />
                </div>
              </section>

              {/* Work & Personal Context */}
              <section className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card/65 p-4">
                <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Work, place &amp; memory</h4>
                <div className="grid gap-3 sm:grid-cols-2">
                  <ProfileField label="Company / Organization" value={person.values.company ?? ''} onSave={(value) => setField('company', value)} />
                  <ProfileField label="Role / Title" value={person.values.role ?? ''} onSave={(value) => setField('role', value)} />
                  <ProfileField label="City / Location" value={person.values.location ?? ''} placeholder="Berlin, DE" onSave={(value) => setField('location', value)} />
                  <ProfileField label="How we met" value={person.values.howWeMet ?? ''} placeholder="Conference, mutual friend…" onSave={(value) => setField('howWeMet', value)} />
                  <ProfileField label="Partner / Family names" value={person.values.partnerOrFamily ?? ''} placeholder="Partner, kids, pets…" onSave={(value) => setField('partnerOrFamily', value)} />
                  <ProfileField label="Likes & interests" value={person.values.likes ?? ''} placeholder="Pour-over coffee, bouldering, sci-fi…" onSave={(value) => setField('likes', value)} />
                  <div className="sm:col-span-2">
                    <ProfileField label="Mailing address" value={person.values.address ?? ''} onSave={(value) => setField('address', value)} />
                  </div>
                </div>
              </section>

              {/* Planner Integration & Tags */}
              <section className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card/65 p-4">
                <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Planner schedule &amp; tags</h4>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-xxs font-medium text-muted-foreground">Planner day block</span>
                    <Select
                      value={person.blockId ?? 'none'}
                      onValueChange={(value) => onUpdate((current) => ({ ...current, blockId: value === 'none' ? undefined : (value as DayBlockId) }))}
                    >
                      <SelectTrigger className="h-8 rounded-lg text-xs" aria-label="Planner day block">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No timeblock</SelectItem>
                        {DAY_BLOCKS.map((block) => (
                          <SelectItem key={block.id} value={block.id}>{dayBlockName(block)} ({block.start})</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-xxs font-medium text-muted-foreground">Calendar recurrence</span>
                    <Select
                      value={person.recurrence}
                      onValueChange={(value) => onUpdate((current) => ({ ...current, recurrence: value as LifeRecurrence }))}
                    >
                      <SelectTrigger className="h-8 rounded-lg text-xs" aria-label="Follow-up recurrence">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LIFE_RECURRENCES.map((rec) => <SelectItem key={rec} value={rec}>{rec}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Tags */}
                <div className="flex flex-col gap-2 pt-1">
                  <span className="text-xxs font-medium text-muted-foreground">Tags</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {person.tags.map((tag) => (
                      <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs">
                        {tag}
                        <button
                          type="button"
                          onClick={() => onUpdate((current) => ({ ...current, tags: current.tags.filter((item) => item !== tag) }))}
                          aria-label={`Remove tag ${tag}`}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                    <div className="inline-flex items-center gap-1">
                      <Input
                        value={tagDraft}
                        onChange={(event) => setTagDraft(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addTag(); } }}
                        placeholder="Add tag…"
                        aria-label="Add tag"
                        className="h-7 w-28 rounded-full px-2.5 text-xs shadow-none"
                      />
                      {tagDraft.trim() && (
                        <Button size="sm" variant="outline" className="h-7 rounded-full px-2 text-xxs" onClick={addTag}>Add</Button>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* Danger Zone */}
              <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/[0.04] px-4 py-3">
                <div>
                  <p className="text-xs font-medium text-foreground">Remove contact</p>
                  <p className="text-xxs text-muted-foreground">Permanently removes {person.title} and their interaction log.</p>
                </div>
                {confirmDelete ? (
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setConfirmDelete(false)}>Cancel</Button>
                    <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={onDelete}>Confirm delete</Button>
                  </div>
                ) : (
                  <Button size="sm" variant="outline" className="h-7 border-destructive/40 text-xs text-destructive hover:bg-destructive/10" onClick={() => setConfirmDelete(true)}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Delete
                  </Button>
                )}
              </div>
            </div>
          )}

          {section === 'gifts' && (
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Gift className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={giftDraft}
                    onChange={(event) => setGiftDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') addGift(); }}
                    placeholder={`Add a gift idea or promise for ${person.title}…`}
                    aria-label="Add gift idea or promise"
                    className="h-9 rounded-xl pl-8 text-sm shadow-none"
                  />
                </div>
                <Button size="sm" variant="primary" className="h-9 rounded-xl px-3 text-xs" disabled={!giftDraft.trim()} onClick={addGift}>
                  Add
                </Button>
              </div>

              {person.checklist.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 py-10 text-center">
                  <HeartHandshake className="size-5 text-muted-foreground" aria-hidden="true" />
                  <p className="text-xs text-muted-foreground">No gift ideas or promises saved yet.</p>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {person.checklist.map((item) => (
                    <div
                      key={item.id}
                      className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-card/55 px-3 py-2"
                    >
                      <Checkbox
                        checked={item.done}
                        aria-label={`Mark ${item.title} ${item.done ? 'open' : 'done'}`}
                        onCheckedChange={(checked) =>
                          onUpdate((current) => ({
                            ...current,
                            checklist: current.checklist.map((entry) =>
                              entry.id === item.id ? { ...entry, done: checked === true } : entry,
                            ),
                          }))
                        }
                      />
                      <span className={cn('min-w-0 flex-1 truncate text-sm', item.done && 'text-muted-foreground line-through')}>
                        {item.title}
                      </span>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="h-6 w-6 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"
                        aria-label={`Delete ${item.title}`}
                        onClick={() =>
                          onUpdate((current) => ({
                            ...current,
                            checklist: current.checklist.filter((entry) => entry.id !== item.id),
                          }))
                        }
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

/** Blur-saving input field for the contact profile tab. */
function ProfileField({
  label,
  value,
  placeholder,
  type = 'text',
  onSave,
}: {
  label: string;
  value: string;
  placeholder?: string;
  type?: 'text' | 'date';
  onSave: (value: string) => void;
}) {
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

/** Dedicated Birthdays & Gift Ideas view sorted chronologically by upcoming birthday. */
function BirthdaysAndGiftsView({
  people,
  today,
  onOpenPerson,
  onUpdatePerson,
}: {
  people: LifeRecord[];
  today: string;
  onOpenPerson: (id: string) => void;
  onUpdatePerson: (id: string, updater: (person: LifeRecord) => LifeRecord) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const withBirthday = useMemo(() => {
    return people
      .map((person) => ({ person, birthday: nextBirthdayOf(person.values.birthday, today) }))
      .filter((entry): entry is { person: LifeRecord; birthday: NonNullable<ReturnType<typeof nextBirthdayOf>> } => entry.birthday !== null)
      .sort((a, b) => a.birthday.daysUntil - b.birthday.daysUntil);
  }, [people, today]);

  const giftPeopleWithoutBirthday = useMemo(
    () => people.filter((person) => !person.values.birthday && person.checklist.some((item) => !item.done)),
    [people],
  );

  const addGift = (personId: string) => {
    const title = (drafts[personId] ?? '').trim();
    if (!title) return;
    onUpdatePerson(personId, (current) => ({
      ...current,
      checklist: [...current.checklist, { id: newLifeId('check'), title, done: false }],
    }));
    setDrafts((current) => ({ ...current, [personId]: '' }));
  };

  return (
    <ScrollArea className="flex-1">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 lg:p-6">
        <section className="flex flex-col gap-2.5">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">Upcoming birthdays</h3>
            <p className="text-xs text-muted-foreground">Sorted chronologically with saved gift ideas.</p>
          </div>

          {withBirthday.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/75 p-8 text-center text-xs text-muted-foreground">
              Add a birthday in any contact’s Profile tab to see their upcoming countdown here.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {withBirthday.map(({ person, birthday }) => (
                <div key={person.id} className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/70 p-3.5">
                  <div className="flex items-center gap-3">
                    <span className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                      birthday.daysUntil <= 14 ? 'bg-info/15 text-info' : 'bg-surface-2 text-foreground',
                    )}>
                      <Cake className="size-4" aria-hidden="true" />
                    </span>
                    <button type="button" onClick={() => onOpenPerson(person.id)} className="min-w-0 flex-1 text-left">
                      <p className="truncate text-sm font-semibold hover:text-primary">{person.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {birthday.shortDate}
                        {birthday.turningAge !== null ? ` · turns ${birthday.turningAge}` : ''}
                        {person.values.likes ? ` · likes ${person.values.likes}` : ''}
                      </p>
                    </button>
                    <span className={cn(
                      'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums',
                      birthday.daysUntil <= 14 ? 'bg-info/15 text-info' : 'bg-surface-2 text-muted-foreground',
                    )}>
                      {birthday.daysUntil === 0 ? 'Today!' : `In ${birthday.daysUntil}d`}
                    </span>
                  </div>

                  {/* Gift ideas inline */}
                  <div className="flex flex-col gap-1.5 pl-12">
                    {person.checklist.map((item) => (
                      <label key={item.id} className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={item.done}
                          onCheckedChange={(checked) =>
                            onUpdatePerson(person.id, (current) => ({
                              ...current,
                              checklist: current.checklist.map((entry) =>
                                entry.id === item.id ? { ...entry, done: checked === true } : entry,
                              ),
                            }))
                          }
                        />
                        <span className={item.done ? 'text-muted-foreground line-through' : 'text-foreground/90'}>
                          {item.title}
                        </span>
                      </label>
                    ))}
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <Input
                        value={drafts[person.id] ?? ''}
                        onChange={(event) => setDrafts((current) => ({ ...current, [person.id]: event.target.value }))}
                        onKeyDown={(event) => { if (event.key === 'Enter') addGift(person.id); }}
                        placeholder="Add a gift idea…"
                        aria-label={`Add gift idea for ${person.title}`}
                        className="h-7 max-w-xs rounded-lg bg-background/70 text-xs shadow-none"
                      />
                      {(drafts[person.id] ?? '').trim() && (
                        <Button size="sm" variant="outline" className="h-7 rounded-lg px-2 text-xxs" onClick={() => addGift(person.id)}>
                          Add
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {giftPeopleWithoutBirthday.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-sm font-semibold tracking-tight">Other saved gift ideas</h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {giftPeopleWithoutBirthday.map((person) => (
                <div key={person.id} className="flex flex-col gap-2 rounded-xl border border-border/75 bg-card/70 p-3.5">
                  <button type="button" onClick={() => onOpenPerson(person.id)} className="text-left text-sm font-semibold hover:text-primary">
                    {person.title}
                  </button>
                  {person.checklist.filter((item) => !item.done).map((item) => (
                    <div key={item.id} className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Gift className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.title}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </ScrollArea>
  );
}
