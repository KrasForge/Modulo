// Planner view (#370): editable Notion-compatible day blocks stored in each
// dated Markdown note, plus PARA tasks scheduled into those same blocks.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarPlus, Flame, NotebookPen, Plus } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Tabs, TabsList, TabsTrigger, badgeVariants, cn, useToast } from '@/ui';
import { ChoiceInline } from './viewkit';
import type { WorkspaceViewProps } from './plugins/types';
import {
  DAY_BLOCKS,
  dayBlockPlanOf,
  type DayBlockId,
  type DayBlockPlan,
} from './dayBlocks';
import { useDayBlockEditor } from './dayBlockEditor';
import { PlannerBlockCard, PlannerDateNav, PlannerDayOverview, type PlannerItem } from './PlannerDay';
import { dateOf, formatDay, timeInRange, useNowTime } from './plannerDayUtils';
import { PlannerCalendarSelect, PlannerEventLine } from './PlannerCalendars';
import { usePlannerCalendars } from './plannerCalendarEvents';
import { CALDAV_SYNC_PLUGIN_ID } from './selfHostedTools';
import {
  addDays,
  carryOverBlock,
  dailyTemplate,
  findDailyNote,
  headlineOf,
  isoDate,
  uncheckedItems,
  weekOf,
  WEEKDAY_LABELS,
} from './planner';
import type { ParaTask } from './para';
import { hobbySessionsOn, type HobbySession } from './hobbies';
import { musicPracticeOn, type MusicPractice } from './musicStudio';
import { labEntriesOn, type LabEntry } from './electronicsWorkbench';
import { homelabRunsOn, type HomelabRun } from './homelab';
import { styleLogsOn, type StyleLog } from './wardrobe';
import { gameSessionsOn, type GameSession } from './ttrpg';
import { correspondenceOn, obligationsOn, type BusinessCorrespondence, type BusinessObligation } from './businessAdmin';
import { LIFE_PLUGIN_CONFIGS, type LifePluginConfig } from './lifeConfigs';
import { DOMAIN_COLLECTION_CONFIGS } from './domainConfigs';
import { emptyLifeCollection, lifeOccurrenceDone, lifeRecordsOn, setLifeOccurrenceDone, type LifeRecord } from './lifeStore';
import { BUSINESS_OBLIGATIONS_PLUGIN_ID, BUSINESS_OPERATIONS_PLUGIN_ID, CALENDAR_PLUGIN_ID, ELECTRONICS_LAB_PLUGIN_ID, HOBBY_PRACTICE_PLUGIN_ID, HOMELAB_OPERATIONS_PLUGIN_ID, MUSIC_PRACTICE_PLUGIN_ID, ROUTINES_PLUGIN_ID, STYLE_STUDIO_PLUGIN_ID, TTRPG_SESSIONS_PLUGIN_ID } from './plugins';
import { usePlugins } from './plugins/PluginProvider';
import { habitCount, habitStreak, habitsOn, routineDone, routinesOn, setHabitCount, setRoutineDone } from './routines';
import { useParaStore } from './useParaStore';
import { LIFE_COLLECTION_SCHEMA, useLifeCollections } from './useLifeCollection';
import { useRoutinesStore } from './useRoutinesStore';
import { useHobbyStore } from './useHobbyStore';
import { useMusicStore } from './useMusicStore';
import { useElectronicsStore } from './useElectronicsStore';
import { useHomelabStore } from './useHomelabStore';
import { useWardrobeStore } from './useWardrobeStore';
import { useTtrpgStore } from './useTtrpgStore';
import { useBusinessAdminStore } from './useBusinessAdminStore';

const CalendarView = lazy(() => import('./CalendarView').then((module) => ({ default: module.CalendarView })));
type PlannerLayout = 'day' | 'week' | 'month' | 'year';

export function PlannerView({ data, onOpenNote, navigateView, currentView }: WorkspaceViewProps) {
  const { toast } = useToast();
  const { isEnabled, workspaceState } = usePlugins();
  const [para, persistPara] = useParaStore();
  const [routineData, persistRoutines] = useRoutinesStore();
  const [hobbyData, persistHobbies] = useHobbyStore();
  const [musicData, persistMusic] = useMusicStore();
  const [electronicsData, persistElectronics] = useElectronicsStore();
  const [homelabData, persistHomelab] = useHomelabStore();
  const [wardrobeData, persistWardrobe] = useWardrobeStore();
  const [ttrpgData, persistTtrpg] = useTtrpgStore();
  const [businessData, persistBusiness] = useBusinessAdminStore();
  const [layout, setLayout] = useState<PlannerLayout>(() => currentView === 'calendar' ? 'month' : 'day');
  const [anchor, setAnchor] = useState(() => isoDate(new Date()));
  const today = isoDate(new Date());
  const nowTime = useNowTime();

  const selectedNote = useMemo(() => findDailyNote(data.notes, anchor), [data.notes, anchor]);
  const selectedBody = selectedNote?.markdownContent ?? selectedNote?.content ?? '';
  // Items from the day's note, times from the time-block calendar (or the note); both views share this.
  const blockEditor = useDayBlockEditor(data, anchor, (message) => toast({ variant: 'destructive', title: 'Calendar not updated', description: message }));
  const blockPlan = blockEditor.plan;
  // Events of the calendar(s) chosen next to Day / Week / Month / Year.
  const plannerCalendars = usePlannerCalendars();
  const dayEvents = plannerCalendars.eventsOn(anchor);
  const previous = addDays(anchor, -1);
  const previousNote = useMemo(() => findDailyNote(data.notes, previous), [data.notes, previous]);
  const carryable = useMemo(
    () => previousNote ? uncheckedItems(previousNote.markdownContent ?? previousNote.content ?? '') : [],
    [previousNote],
  );
  const scheduledTasks = useMemo(
    () => para.tasks.filter((task) => !task.archivedAt && task.doDate === anchor),
    [para.tasks, anchor],
  );
  const week = useMemo(() => weekOf(anchor), [anchor]);
  const routinesEnabled = isEnabled(ROUTINES_PLUGIN_ID);
  const hobbiesEnabled = isEnabled(HOBBY_PRACTICE_PLUGIN_ID);
  const musicEnabled = isEnabled(MUSIC_PRACTICE_PLUGIN_ID);
  const electronicsEnabled = isEnabled(ELECTRONICS_LAB_PLUGIN_ID);
  const homelabEnabled = isEnabled(HOMELAB_OPERATIONS_PLUGIN_ID);
  const styleEnabled = isEnabled(STYLE_STUDIO_PLUGIN_ID);
  const ttrpgEnabled = isEnabled(TTRPG_SESSIONS_PLUGIN_ID);
  const businessEnabled = isEnabled(BUSINESS_OBLIGATIONS_PLUGIN_ID) || isEnabled(BUSINESS_OPERATIONS_PLUGIN_ID);
  const calendarEnabled = isEnabled(CALENDAR_PLUGIN_ID);
  const layoutOptions: PlannerLayout[] = calendarEnabled ? ['day', 'week', 'month', 'year'] : ['day', 'week'];
  const isCalendarLayout = layout === 'month' || layout === 'year';
  const enabledLifeConfigs = [...LIFE_PLUGIN_CONFIGS, ...DOMAIN_COLLECTION_CONFIGS].filter((config) => config.schedule && isEnabled(config.id));
  const lifeCollections = useLifeCollections(enabledLifeConfigs.map((config) => config.id));
  const dailyRoutines = useMemo(() => routinesEnabled ? routinesOn(routineData, anchor) : [], [routineData, anchor, routinesEnabled]);
  const dailyHabits = useMemo(() => routinesEnabled ? habitsOn(routineData, anchor) : [], [routineData, anchor, routinesEnabled]);
  const dailyHobbies = useMemo(() => hobbiesEnabled ? hobbySessionsOn(hobbyData, anchor) : [], [hobbyData, anchor, hobbiesEnabled]);
  const dailyMusic = useMemo(() => musicEnabled ? musicPracticeOn(musicData, anchor) : [], [musicData, anchor, musicEnabled]);
  const dailyElectronics = useMemo(() => electronicsEnabled ? labEntriesOn(electronicsData, anchor) : [], [electronicsData, anchor, electronicsEnabled]);
  const dailyHomelab = useMemo(() => homelabEnabled ? homelabRunsOn(homelabData, anchor) : [], [homelabData, anchor, homelabEnabled]);
  const dailyStyle = useMemo(() => styleEnabled ? styleLogsOn(wardrobeData, anchor) : [], [wardrobeData, anchor, styleEnabled]);
  const dailyTtrpg = useMemo(() => ttrpgEnabled ? gameSessionsOn(ttrpgData, anchor) : [], [ttrpgData, anchor, ttrpgEnabled]);
  const dailyObligations = useMemo(() => businessEnabled ? obligationsOn(businessData, anchor) : [], [businessData, anchor, businessEnabled]);
  const dailyCorrespondence = useMemo(() => businessEnabled ? correspondenceOn(businessData, anchor) : [], [businessData, anchor, businessEnabled]);
  const dailyLifeRecords = enabledLifeConfigs.flatMap((config) => lifeRecordsOn(lifeCollections[config.id] ?? emptyLifeCollection(), anchor).map((record) => ({ config, record })));

  const ensureNote = async (date: string) => findDailyNote(data.notes, date) ?? data.createNote(date, dailyTemplate(date));

  const openOrCreate = async (date: string) => {
    const note = await ensureNote(date);
    if (note) onOpenNote(note.id);
  };

  const updateBlock = (blockId: DayBlockId, update: (items: DayBlockPlan[DayBlockId]) => DayBlockPlan[DayBlockId]) => {
    void blockEditor.setItems(blockId, update([...blockPlan[blockId]]));
  };

  const patchTask = (id: string, update: Partial<ParaTask>) => {
    persistPara((current) => ({
      ...current,
      tasks: current.tasks.map((task) => task.id === id ? { ...task, ...update } : task),
    }));
  };

  const setLifeDone = (config: LifePluginConfig, record: LifeRecord, done: boolean) => {
    const current = lifeCollections[config.id] ?? emptyLifeCollection();
    const next = setLifeOccurrenceDone(current, record.id, anchor, done);
    void workspaceState('life-collections')
      .then(client => client.set(config.id, JSON.parse(JSON.stringify(next)), LIFE_COLLECTION_SCHEMA, 1))
      .catch(reason => toast({
        variant: 'destructive',
        title: 'Could not save planner item',
        description: reason instanceof Error ? reason.message : String(reason),
      }));
  };

  const patchHobbySession = (id: string, update: Partial<HobbySession>) => persistHobbies((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === id ? { ...session, ...update } : session) }));
  const patchMusicPractice = (id: string, update: Partial<MusicPractice>) => persistMusic((current) => ({ ...current, practice: current.practice.map((session) => session.id === id ? { ...session, ...update } : session) }));
  const patchLabEntry = (id: string, update: Partial<LabEntry>) => persistElectronics((current) => ({ ...current, lab: current.lab.map((entry) => entry.id === id ? { ...entry, ...update } : entry) }));
  const patchHomelabRun = (id: string, update: Partial<HomelabRun>) => persistHomelab((current) => ({ ...current, runs: current.runs.map((run) => run.id === id ? { ...run, ...update } : run) }));
  const patchStyleLog = (id: string, update: Partial<StyleLog>) => persistWardrobe((current) => ({ ...current, logs: current.logs.map((log) => log.id === id ? { ...log, ...update } : log) }));
  const patchTtrpgSession = (id: string, update: Partial<GameSession>) => persistTtrpg((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === id ? { ...session, ...update } : session) }));
  const patchBusinessObligation = (id: string, update: Partial<BusinessObligation>) => persistBusiness((current) => ({ ...current, obligations: current.obligations.map((item) => item.id === id ? { ...item, ...update } : item) }));
  const patchBusinessCorrespondence = (id: string, update: Partial<BusinessCorrespondence>) => persistBusiness((current) => ({ ...current, correspondence: current.correspondence.map((item) => item.id === id ? { ...item, ...update } : item) }));

  const carryOver = async () => {
    if (carryable.length === 0) return;
    const target = await ensureNote(anchor);
    if (!target) return;
    const body = target.markdownContent ?? target.content ?? dailyTemplate(anchor);
    const next = `${body.trimEnd()}\n${carryOverBlock(carryable, previous)}`;
    await data.updateNote(target.id, { content: next, markdownContent: next });
    toast({
      title: `${carryable.length} item${carryable.length === 1 ? '' : 's'} carried over`,
      description: `From ${previous} into ${anchor}.`,
    });
  };

  const selectedUnchecked = selectedNote ? uncheckedItems(selectedBody) : [];
  const unassignedTasks = scheduledTasks.filter((task) => !task.blockId);

  useEffect(() => {
    if (currentView === 'calendar' && calendarEnabled) setLayout('month');
    if (!calendarEnabled && isCalendarLayout) setLayout('day');
  }, [calendarEnabled, currentView]); // eslint-disable-line react-hooks/exhaustive-deps -- switching calendar modes must not retrigger this route-sync effect

  const isToday = anchor === today;
  const blockItems = (blockId: DayBlockId): PlannerItem[] => {
    const noteItems: PlannerItem[] = blockPlan[blockId].map((item, index) => ({
      key: `note-${index}-${item.text}`, label: item.text, done: item.done,
      onToggle: (done) => updateBlock(blockId, (items) => items.map((entry, itemIndex) => itemIndex === index ? { ...entry, done } : entry)),
      onDelete: () => updateBlock(blockId, (items) => items.filter((_, itemIndex) => itemIndex !== index)),
    }));
    const tasks: PlannerItem[] = scheduledTasks.filter((task) => task.blockId === blockId).map((task) => ({
      key: `para-${task.id}`, label: task.title, done: task.status === 'Done',
      onToggle: (done) => patchTask(task.id, { status: done ? 'Done' : 'Next' }),
      source: { label: 'PARA', dot: 'bg-primary', onClick: () => navigateView('para-tasks') },
    }));
    const routines: PlannerItem[] = dailyRoutines.filter((routine) => routine.blockId === blockId).map((routine) => ({
      key: `routine-${routine.id}`, label: routine.title, done: routineDone(routineData, routine.id, anchor),
      onToggle: (done) => persistRoutines((current) => setRoutineDone(current, routine.id, anchor, done)),
      meta: routine.durationMinutes ? `${routine.durationMinutes} min` : undefined,
      source: { label: 'Routine', dot: 'bg-purple-500' },
    }));
    const habits: PlannerItem[] = dailyHabits.filter((habit) => habit.blockId === blockId).map((habit) => {
      const count = habitCount(routineData, habit.id, anchor);
      const streak = habitStreak(routineData, habit, anchor);
      const done = count >= habit.target;
      return {
        key: `habit-${habit.id}`, label: habit.title, done,
        onToggle: (checked) => persistRoutines((current) => setHabitCount(current, habit.id, anchor, checked ? habit.target : 0)),
        meta: <span className="inline-flex items-center gap-1">{count}/{habit.target}{habit.unit ? ` ${habit.unit}` : ''}{streak > 0 && <span className="inline-flex items-center gap-0.5 text-warning"><Flame className="size-3" aria-hidden="true" />{streak}</span>}</span>,
        action: !done ? <Button size="icon-sm" variant="ghost" aria-label={`Add one ${habit.unit ?? 'check-in'} for ${habit.title}`} onClick={() => persistRoutines((current) => setHabitCount(current, habit.id, anchor, count + 1))}><Plus /></Button> : undefined,
        source: { label: 'Habit', dot: 'bg-warning' },
      };
    });
    const life: PlannerItem[] = dailyLifeRecords.filter(({ record }) => record.blockId === blockId).map(({ config, record }) => ({
      key: `life-${config.id}-${record.id}`, label: record.title,
      done: lifeOccurrenceDone(lifeCollections[config.id] ?? emptyLifeCollection(), record.id, anchor),
      onToggle: (done) => setLifeDone(config, record, done),
      meta: record.recurrence !== 'Once' ? record.recurrence : undefined,
      source: { label: config.calendarSource, dot: 'bg-teal-500', onClick: () => navigateView(config.id) },
    }));
    const hobbies: PlannerItem[] = dailyHobbies.filter((session) => session.blockId === blockId).map((session) => {
      const hobby = hobbyData.hobbies.find((candidate) => candidate.id === session.hobbyId);
      const fun = hobbyData.funMenu.find((candidate) => candidate.id === session.funActivityId);
      return {
        key: `hobby-${session.id}`, label: hobby?.title ?? fun?.title ?? 'Hobby session', done: session.status === 'Done',
        onToggle: (done) => patchHobbySession(session.id, { status: done ? 'Done' : 'Planned' }), meta: `${session.durationMinutes} min`,
        source: { label: session.funActivityId ? 'Fun' : 'Hobby', dot: 'bg-fuchsia-500', onClick: () => navigateView(session.funActivityId ? 'hobby-fun' : 'hobby-practice') },
      };
    });
    const music: PlannerItem[] = dailyMusic.filter((session) => session.blockId === blockId).map((session) => ({
      key: `music-${session.id}`, label: `${session.instrument}: ${session.focus}`, done: session.status === 'Done',
      onToggle: (done) => patchMusicPractice(session.id, { status: done ? 'Done' : 'Planned' }), meta: `${session.minutes} min`,
      source: { label: 'Music', dot: 'bg-indigo-500', onClick: () => navigateView('music-practice') },
    }));
    const electronics: PlannerItem[] = dailyElectronics.filter((entry) => entry.blockId === blockId).map((entry) => ({
      key: `lab-${entry.id}`, label: entry.title, done: ['Passed', 'Done'].includes(entry.status),
      onToggle: (done) => patchLabEntry(entry.id, { status: done ? 'Done' : 'Planned' }), meta: `${entry.minutes} min`,
      source: { label: 'Electronics', dot: 'bg-lime-500', onClick: () => navigateView('electronics-lab') },
    }));
    const homelab: PlannerItem[] = dailyHomelab.filter((run) => run.blockId === blockId).map((run) => ({
      key: `homelab-${run.id}`, label: run.title, done: run.status === 'Done',
      onToggle: (done) => patchHomelabRun(run.id, { status: done ? 'Done' : 'Planned' }), meta: `${run.minutes} min`,
      source: { label: 'Homelab', dot: 'bg-sky-500', onClick: () => navigateView('homelab-operations') },
    }));
    const style: PlannerItem[] = dailyStyle.filter((log) => log.blockId === blockId).map((log) => ({
      key: `style-${log.id}`, label: log.title, done: log.done, onToggle: (done) => patchStyleLog(log.id, { done }),
      source: { label: 'Style', dot: 'bg-rose-500', onClick: () => navigateView('style-studio') },
    }));
    const games: PlannerItem[] = dailyTtrpg.filter((session) => session.blockId === blockId).map((session) => ({
      key: `ttrpg-${session.id}`, label: session.title, done: session.status === 'Played',
      onToggle: (done) => patchTtrpgSession(session.id, { status: done ? 'Played' : 'Planned' }), meta: `${session.minutes} min`,
      source: { label: 'TTRPG', dot: 'bg-violet-500', onClick: () => navigateView('ttrpg-sessions') },
    }));
    const obligations: PlannerItem[] = dailyObligations.filter((item) => item.blockId === blockId).map((item) => ({
      key: `obligation-${item.id}`, label: item.title, done: ['Submitted', 'Accepted', 'Not applicable'].includes(item.status),
      onToggle: (done) => patchBusinessObligation(item.id, { status: done ? 'Submitted' : 'Open', submittedOn: done ? anchor : undefined }),
      source: { label: 'Business', dot: 'bg-warning', onClick: () => navigateView('business-obligations') },
    }));
    const letters: PlannerItem[] = dailyCorrespondence.filter((item) => item.blockId === blockId).map((item) => ({
      key: `letter-${item.id}`, label: item.subject, done: ['Answered', 'Filed'].includes(item.status),
      onToggle: (done) => patchBusinessCorrespondence(item.id, { status: done ? 'Answered' : 'Open' }),
      source: { label: 'Business', dot: 'bg-warning', onClick: () => navigateView('business-operations') },
    }));
    return [...noteItems, ...tasks, ...routines, ...habits, ...life, ...hobbies, ...music, ...electronics, ...homelab, ...style, ...games, ...obligations, ...letters];
  };
  const dayBlocks = DAY_BLOCKS.map((block) => {
    const times = blockEditor.times[block.id];
    const items = blockItems(block.id);
    return { block, times, items, now: isToday && timeInRange(nowTime, times.start, times.end) };
  });
  const noteDays = useMemo(() => new Set(data.notes.map((note) => note.title.trim()).filter((title) => /^\d{4}-\d{2}-\d{2}$/.test(title))), [data.notes]);
  const openEvents = () => navigateView(CALDAV_SYNC_PLUGIN_ID);

  return (
    <div className={cn('flex min-w-0 flex-1 flex-col', isCalendarLayout ? 'overflow-hidden' : 'overflow-y-auto')}>
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <h2 className="mr-1 text-sm font-semibold">Planner &amp; Calendar</h2>
        <Tabs value={layout} onValueChange={(value) => setLayout(value as PlannerLayout)}>
          <TabsList className="h-8 coarse:h-10">
            {layoutOptions.map((view) => <TabsTrigger key={view} value={view} className="px-2.5 py-1 text-xs capitalize">{view}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <PlannerCalendarSelect planner={plannerCalendars} className="h-8 w-48 text-xs" />
        {!isCalendarLayout && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {!isToday && <Button size="sm" variant="outline" onClick={() => setAnchor(today)}>Today</Button>}
            <PlannerDateNav
              value={anchor}
              onChange={setAnchor}
              step={layout === 'week' ? 7 : 1}
              label={layout === 'week' ? `Week of ${formatDay(week[0], 'short')}` : formatDay(anchor, 'short')}
              marked={(date) => noteDays.has(date)}
            />
            <Button size="sm" variant={selectedNote ? 'outline' : 'primary'} onClick={() => void openOrCreate(anchor)}>
              <NotebookPen aria-hidden="true" />
              {selectedNote ? 'Open day note' : 'Create day note'}
            </Button>
          </div>
        )}
      </div>

      {isCalendarLayout ? (
        <Suspense fallback={<div className="flex flex-1 items-center justify-center text-muted-foreground">Loading calendar…</div>}>
          <CalendarView
            data={data}
            onOpenNote={onOpenNote}
            layout={layout}
            onLayoutChange={setLayout}
            anchor={anchor}
            onAnchorChange={setAnchor}
            embedded
          />
        </Suspense>
      ) : layout === 'day' ? (
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="flex min-w-0 flex-col gap-5">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
              <div className="flex flex-col">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{dateOf(anchor).toLocaleDateString('en-GB', { weekday: 'long' })}</span>
                <h3 className="text-2xl font-semibold tracking-tight">{dateOf(anchor).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</h3>
              </div>
              <div className="mb-1 flex flex-wrap gap-1.5">
                {isToday && <Badge variant="default">Today</Badge>}
                {dayEvents.length > 0 && <Badge variant="secondary">{dayEvents.length} event{dayEvents.length === 1 ? '' : 's'}</Badge>}
                {selectedUnchecked.length > 0 && (
                  <button type="button" onClick={() => void openOrCreate(anchor)} className={cn(badgeVariants({ variant: 'outline' }), 'hover:bg-surface-2')}>
                    {selectedUnchecked.length} open outside blocks
                  </button>
                )}
              </div>
            </div>

            <ol className="flex flex-col gap-3" aria-label="Day blocks">
              {dayBlocks.map(({ block, times, items, now }, index) => (
                <PlannerBlockCard
                  key={block.id}
                  block={block}
                  times={times}
                  synced={Boolean(blockEditor.occurrences[block.id])}
                  onSaveTime={(start, end) => blockEditor.setTime(block.id, start, end)}
                  now={now}
                  items={items}
                  events={dayEvents.filter((event) => !event.allDay && event.blockId === block.id)}
                  onOpenEvent={openEvents}
                  onAdd={(text) => updateBlock(block.id, (current) => [...current, { text, done: false }])}
                  last={index === dayBlocks.length - 1}
                />
              ))}
            </ol>
          </div>

          <aside className="flex flex-col gap-3 xl:sticky xl:top-16 xl:self-start" aria-label="Day overview">
            <PlannerDayOverview
              progress={dayBlocks.map(({ block, items, now }) => ({ block, now, total: items.length, done: items.filter((item) => item.done).length }))}
              allDay={dayEvents.filter((event) => event.allDay)}
              onOpenEvent={openEvents}
            >
              {unassignedTasks.length > 0 && (
                <Card>
                  <CardHeader className="p-4 pb-2">
                    <CardTitle className="text-sm">Tasks without a block</CardTitle>
                    <CardDescription className="text-xs">Scheduled for this day; pick a block.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 p-4 pt-0">
                    {unassignedTasks.map((task) => (
                      <div key={task.id} className="flex flex-col gap-1">
                        <span className="truncate text-sm">{task.title}</span>
                        <ChoiceInline
                          label={`Assign ${task.title} to a day block`}
                          value=""
                          placeholder="Choose block…"
                          options={DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }))}
                          onChange={(blockId) => patchTask(task.id, { blockId: blockId as DayBlockId })}
                          className="w-full"
                        />
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
              {carryable.length > 0 && (
                <Card className="border-warning/40">
                  <CardHeader className="p-4 pb-2">
                    <CardTitle className="text-sm">Unfinished from {formatDay(previous, 'short')}</CardTitle>
                    <CardDescription className="text-xs">{carryable.length} open item{carryable.length === 1 ? '' : 's'} outside blocks.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 p-4 pt-0">
                    <ul className="flex flex-col gap-1">
                      {carryable.map((item, index) => <li key={`${item}-${index}`} className="truncate text-xs text-muted-foreground">{item}</li>)}
                    </ul>
                    <Button size="sm" variant="outline" onClick={() => void carryOver()}>
                      <ArrowRight aria-hidden="true" />Carry over
                    </Button>
                  </CardContent>
                </Card>
              )}
            </PlannerDayOverview>
          </aside>
        </div>
      ) : (
        <div className="flex flex-col gap-2 p-4 lg:p-6">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
            {week.map((date, index) => {
              const note = findDailyNote(data.notes, date);
              const body = note ? note.markdownContent ?? note.content ?? '' : '';
              const open = note ? uncheckedItems(body).length : 0;
              const headline = note ? headlineOf(body) : null;
              const blockItemCount = note ? Object.values(dayBlockPlanOf(body)).flat().length : 0;
              const taskCount = para.tasks.filter((task) => !task.archivedAt && task.doDate === date).length;
              const routineCount = routinesEnabled ? routinesOn(routineData, date).length + habitsOn(routineData, date).length : 0;
              const lifeCount = enabledLifeConfigs.reduce((sum, config) => sum + lifeRecordsOn(lifeCollections[config.id] ?? emptyLifeCollection(), date).length, 0);
              const hobbyCount = hobbiesEnabled ? hobbySessionsOn(hobbyData, date).filter((session) => session.blockId).length : 0;
              const musicCount = musicEnabled ? musicPracticeOn(musicData, date).filter((session) => session.blockId).length : 0;
              const electronicsCount = electronicsEnabled ? labEntriesOn(electronicsData, date).filter((entry) => entry.blockId).length : 0;
              const homelabCount = homelabEnabled ? homelabRunsOn(homelabData, date).filter((run) => run.blockId).length : 0;
              const styleCount = styleEnabled ? styleLogsOn(wardrobeData, date).filter((log) => log.blockId).length : 0;
              const ttrpgCount = ttrpgEnabled ? gameSessionsOn(ttrpgData, date).filter((session) => session.blockId).length : 0;
              const businessCount = businessEnabled ? obligationsOn(businessData, date).length + correspondenceOn(businessData, date).length : 0;
              return (
                <button
                  key={date}
                  type="button"
                  onClick={() => { setAnchor(date); setLayout('day'); }}
                  className={cn(
                    'flex min-h-36 flex-col gap-1.5 rounded-lg border bg-card p-3 text-left transition-colors',
                    'hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    date === today ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{WEEKDAY_LABELS[index]}</span>
                    <span className={cn('flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums', date === today && 'bg-primary text-primary-foreground')}>{Number(date.slice(8))}</span>
                    {!note && <CalendarPlus className="ml-auto size-3.5 text-muted-foreground" aria-label="No day note yet" />}
                  </span>
                  {headline && <span className="mt-1 truncate text-xs text-muted-foreground">{headline}</span>}
                  {plannerCalendars.eventsOn(date).length > 0 && (
                    <span className="mt-1 flex min-w-0 flex-col gap-0.5">
                      {plannerCalendars.eventsOn(date).slice(0, 3).map((event) => <PlannerEventLine key={event.id} event={event} compact />)}
                      {plannerCalendars.eventsOn(date).length > 3 && <span className="text-xxs text-muted-foreground">+{plannerCalendars.eventsOn(date).length - 3} more</span>}
                    </span>
                  )}
                  {(blockItemCount > 0 || taskCount > 0 || routineCount > 0 || lifeCount > 0 || hobbyCount > 0 || musicCount > 0 || electronicsCount > 0 || homelabCount > 0 || styleCount > 0 || ttrpgCount > 0 || businessCount > 0 || open > 0) && <span className="mt-auto text-xxs text-muted-foreground">{blockItemCount + taskCount + routineCount + lifeCount + hobbyCount + musicCount + electronicsCount + homelabCount + styleCount + ttrpgCount + businessCount} planned · {open} other open</span>}
                  {!note && taskCount === 0 && routineCount === 0 && lifeCount === 0 && hobbyCount === 0 && musicCount === 0 && electronicsCount === 0 && homelabCount === 0 && styleCount === 0 && ttrpgCount === 0 && businessCount === 0 && <span className="mt-1 text-xxs text-muted-foreground">no plan</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
