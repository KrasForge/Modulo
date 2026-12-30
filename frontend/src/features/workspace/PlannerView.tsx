// Planner view (#370): editable Notion-compatible day blocks stored in each
// dated Markdown note, plus PARA tasks scheduled into those same blocks.
import { TaskAgentButton } from '../praxis/TaskAgentButton';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Bell, ChevronLeft, ChevronRight, Clock, Flame, NotebookPen, Plus, Timer } from 'lucide-react';
import { Button, Checkbox, cn, useToast } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import {
  DAY_BLOCKS,
  dayBlockPlanOf,
  type DayBlockId,
  type DayBlockPlan,
} from './dayBlocks';
import { useBlocksForDates, useDayBlockEditor } from './dayBlockEditor';
import { PlannerBlockCard, PlannerDateNav, PlannerDayOverview, type PlannerItem } from './PlannerDay';
import { dateOf, formatDay, timeInRange, useNowTime } from './plannerDayUtils';
import { PlannerCalendarSelect } from './PlannerCalendars';
import { DayBlockPicker, PlannerArcsStrip, PlannerCapture, PlannerFocusBar, PlannerFocusToday, PlannerNextUp, type FocusTarget } from './PlannerParaPanels';
import { FOCUS_PLUGIN_ID, formatMinutes } from './focusSessions';
import { PlannerJournal } from './PlannerJournal';
import { JOURNAL_PLUGIN_ID } from './plannerJournalModel';
import { PlannerWeekGrid, type PlannerWeekDay } from './PlannerWeek';
import { usePlannerCalendars } from './plannerCalendarEvents';
import { CALDAV_SYNC_PLUGIN_ID } from './selfHostedTools';
import { MONTH_NAMES } from './noteDates';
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
import { REMINDERS_CONFIG, REMINDERS_PLUGIN_ID } from './foundationTools';
import { emptyLifeCollection, lifeOccurrenceDone, lifeRecordsOn, setLifeOccurrenceDone, type LifeRecord } from './lifeStore';
import {
  PARA_CORE_PLUGIN_ID, PARA_GOALS_PLUGIN_ID, BUSINESS_OBLIGATIONS_PLUGIN_ID,
  BUSINESS_OPERATIONS_PLUGIN_ID, CALENDAR_PLUGIN_ID, ELECTRONICS_LAB_PLUGIN_ID,
  HOBBY_PRACTICE_PLUGIN_ID, HOMELAB_OPERATIONS_PLUGIN_ID, MUSIC_PRACTICE_PLUGIN_ID,
  ROUTINES_PLUGIN_ID, STYLE_STUDIO_PLUGIN_ID, TTRPG_SESSIONS_PLUGIN_ID,
} from './plugins';
import { usePlugins } from './plugins/pluginsContext';
import { habitCount, habitStreak, habitsOn, routineDone, routinesOn, setHabitCount, setRoutineDone } from './routines';
import { useParaStore } from './useParaStore';
import { applyDayNoteTaskSync, linkedTaskId, syncDayNoteTasks } from './dayNoteTasks';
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
  const [para, persistPara, paraReady] = useParaStore();
  const [routineData, persistRoutines] = useRoutinesStore();
  const [hobbyData, persistHobbies] = useHobbyStore();
  const [musicData, persistMusic] = useMusicStore();
  const [electronicsData, persistElectronics] = useElectronicsStore();
  const [homelabData, persistHomelab] = useHomelabStore();
  const [wardrobeData, persistWardrobe] = useWardrobeStore();
  const [ttrpgData, persistTtrpg] = useTtrpgStore();
  const [businessData, persistBusiness] = useBusinessAdminStore();
  const [layout, setLayout] = useState<PlannerLayout>(() => (currentView === 'calendar' ? 'month' : 'day'));
  const [anchor, setAnchor] = useState(() => isoDate(new Date()));
  // Focus is part of the Planner: a session runs in the bar under the toolbar, optionally for one task.
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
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
    () => (previousNote ? uncheckedItems(previousNote.markdownContent ?? previousNote.content ?? '') : []),
    [previousNote],
  );
  const scheduledTasks = useMemo(
    () => para.tasks.filter((task) => !task.archivedAt && task.doDate === anchor),
    [para.tasks, anchor],
  );
  // Yesterday's unfinished PARA tasks carry over with the note items (the task moves; no line is copied).
  const carryableTasks = useMemo(
    () => para.tasks.filter((task) => !task.archivedAt && task.doDate === previous && task.status !== 'Done'),
    [para.tasks, previous],
  );

  // One task list: the day note's checkboxes and PARA tasks stay in step (dayNoteTasks.ts). Runs only once
  // PARA has loaded, so an empty cache can never unlink lines; `lastSync` stops a pass repeating while
  // its own writes are in flight.
  const lastSync = useRef<string | null>(null);
  useEffect(() => {
    if (!paraReady || !selectedNote) return;
    const sync = syncDayNoteTasks(selectedBody, anchor, para.tasks, { createTasks: anchor >= today });
    if (!sync.changed) return;
    const key = `${selectedNote.id}:${sync.body}:${sync.created.length}:${sync.patches.length}`;
    if (lastSync.current === key) return;
    lastSync.current = key;
    if ((sync.created.length > 0 || sync.patches.length > 0) && !persistPara((current) => applyDayNoteTaskSync(current, sync))) {
      lastSync.current = null;
      return;
    }
    if (sync.body !== selectedBody) {
      void data.updateNote(selectedNote.id, { content: sync.body, markdownContent: sync.body }).catch(() => { lastSync.current = null; });
    }
  }, [paraReady, selectedNote, selectedBody, para.tasks, anchor, today]); // eslint-disable-line react-hooks/exhaustive-deps -- data/persist are stable per render

  const week = useMemo(() => weekOf(anchor), [anchor]);
  const weekBlocks = useBlocksForDates(data, week);
  const routinesEnabled = isEnabled(ROUTINES_PLUGIN_ID);
  const hobbiesEnabled = isEnabled(HOBBY_PRACTICE_PLUGIN_ID);
  const musicEnabled = isEnabled(MUSIC_PRACTICE_PLUGIN_ID);
  const electronicsEnabled = isEnabled(ELECTRONICS_LAB_PLUGIN_ID);
  const homelabEnabled = isEnabled(HOMELAB_OPERATIONS_PLUGIN_ID);
  const styleEnabled = isEnabled(STYLE_STUDIO_PLUGIN_ID);
  const ttrpgEnabled = isEnabled(TTRPG_SESSIONS_PLUGIN_ID);
  const businessEnabled = isEnabled(BUSINESS_OBLIGATIONS_PLUGIN_ID) || isEnabled(BUSINESS_OPERATIONS_PLUGIN_ID);
  const calendarEnabled = isEnabled(CALENDAR_PLUGIN_ID);
  const focusEnabled = isEnabled(FOCUS_PLUGIN_ID);
  const layoutOptions: PlannerLayout[] = calendarEnabled ? ['day', 'week', 'month', 'year'] : ['day', 'week'];
  const isCalendarLayout = layout === 'month' || layout === 'year';
  const enabledLifeConfigs = [...LIFE_PLUGIN_CONFIGS, ...DOMAIN_COLLECTION_CONFIGS, REMINDERS_CONFIG].filter((config) => config.schedule && isEnabled(config.id));
  const lifeCollections = useLifeCollections(enabledLifeConfigs.map((config) => config.id));
  const dailyRoutines = useMemo(() => (routinesEnabled ? routinesOn(routineData, anchor) : []), [routineData, anchor, routinesEnabled]);
  const dailyHabits = useMemo(() => (routinesEnabled ? habitsOn(routineData, anchor) : []), [routineData, anchor, routinesEnabled]);
  const dailyHobbies = useMemo(() => (hobbiesEnabled ? hobbySessionsOn(hobbyData, anchor) : []), [hobbyData, anchor, hobbiesEnabled]);
  const dailyMusic = useMemo(() => (musicEnabled ? musicPracticeOn(musicData, anchor) : []), [musicData, anchor, musicEnabled]);
  const dailyElectronics = useMemo(() => (electronicsEnabled ? labEntriesOn(electronicsData, anchor) : []), [electronicsData, anchor, electronicsEnabled]);
  const dailyHomelab = useMemo(() => (homelabEnabled ? homelabRunsOn(homelabData, anchor) : []), [homelabData, anchor, homelabEnabled]);
  const dailyStyle = useMemo(() => (styleEnabled ? styleLogsOn(wardrobeData, anchor) : []), [wardrobeData, anchor, styleEnabled]);
  const dailyTtrpg = useMemo(() => (ttrpgEnabled ? gameSessionsOn(ttrpgData, anchor) : []), [ttrpgData, anchor, ttrpgEnabled]);
  const dailyObligations = useMemo(() => (businessEnabled ? obligationsOn(businessData, anchor) : []), [businessData, anchor, businessEnabled]);
  const dailyCorrespondence = useMemo(() => (businessEnabled ? correspondenceOn(businessData, anchor) : []), [businessData, anchor, businessEnabled]);
  const dailyLifeRecords = enabledLifeConfigs.flatMap((config) => lifeRecordsOn(lifeCollections[config.id] ?? emptyLifeCollection(), anchor).map((record) => ({ config, record })));

  const ensureNote = async (date: string) => findDailyNote(data.notes, date) ?? data.createNote(date, dailyTemplate(date));

  const openOrCreate = async (date: string) => {
    const note = await ensureNote(date);
    if (note) onOpenNote(note.id);
  };

  const openDayView = (date: string, blockId?: DayBlockId) => {
    setAnchor(date);
    setLayout('day');
    if (blockId) {
      window.setTimeout(() => document.getElementById(`block-${blockId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    }
  };

  const shiftCalendarPeriod = (delta: number) => {
    const current = dateOf(anchor);
    const next = layout === 'year'
      ? new Date(current.getFullYear() + delta, 0, 1)
      : new Date(current.getFullYear(), current.getMonth() + delta, 1);
    setAnchor(isoDate(next));
  };

  const updateBlock = (blockId: DayBlockId, update: (items: DayBlockPlan[DayBlockId]) => DayBlockPlan[DayBlockId]) => {
    void blockEditor.setItems(blockId, update([...blockPlan[blockId]]));
  };

  const patchTask = (id: string, update: Partial<ParaTask>) => {
    persistPara((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? { ...task, ...update } : task)),
    }));
  };

  const setLifeDone = (config: LifePluginConfig, record: LifeRecord, done: boolean) => {
    const current = lifeCollections[config.id] ?? emptyLifeCollection();
    const next = setLifeOccurrenceDone(current, record.id, anchor, done);
    void workspaceState('life-collections')
      .then((client) => client.set(config.id, JSON.parse(JSON.stringify(next)), LIFE_COLLECTION_SCHEMA, 1))
      .catch((reason) => toast({
        variant: 'destructive',
        title: 'Could not save planner item',
        description: reason instanceof Error ? reason.message : String(reason),
      }));
  };

  const patchHobbySession = (id: string, update: Partial<HobbySession>) => persistHobbies((current) => ({ ...current, sessions: current.sessions.map((session) => (session.id === id ? { ...session, ...update } : session)) }));
  const patchMusicPractice = (id: string, update: Partial<MusicPractice>) => persistMusic((current) => ({ ...current, practice: current.practice.map((session) => (session.id === id ? { ...session, ...update } : session)) }));
  const patchLabEntry = (id: string, update: Partial<LabEntry>) => persistElectronics((current) => ({ ...current, lab: current.lab.map((entry) => (entry.id === id ? { ...entry, ...update } : entry)) }));
  const patchHomelabRun = (id: string, update: Partial<HomelabRun>) => persistHomelab((current) => ({ ...current, runs: current.runs.map((run) => (run.id === id ? { ...run, ...update } : run)) }));
  const patchStyleLog = (id: string, update: Partial<StyleLog>) => persistWardrobe((current) => ({ ...current, logs: current.logs.map((log) => (log.id === id ? { ...log, ...update } : log)) }));
  const patchTtrpgSession = (id: string, update: Partial<GameSession>) => persistTtrpg((current) => ({ ...current, sessions: current.sessions.map((session) => (session.id === id ? { ...session, ...update } : session)) }));
  const patchBusinessObligation = (id: string, update: Partial<BusinessObligation>) => persistBusiness((current) => ({ ...current, obligations: current.obligations.map((item) => (item.id === id ? { ...item, ...update } : item)) }));
  const patchBusinessCorrespondence = (id: string, update: Partial<BusinessCorrespondence>) => persistBusiness((current) => ({ ...current, correspondence: current.correspondence.map((item) => (item.id === id ? { ...item, ...update } : item)) }));

  const carryOver = async () => {
    if (carryableTasks.length > 0) {
      const moving = new Set(carryableTasks.map((task) => task.id));
      persistPara((current) => ({ ...current, tasks: current.tasks.map((task) => (moving.has(task.id) ? { ...task, doDate: anchor } : task)) }));
    }
    if (carryable.length === 0) {
      if (carryableTasks.length > 0) toast({ title: `${carryableTasks.length} task${carryableTasks.length === 1 ? '' : 's'} moved to ${anchor}` });
      return;
    }
    const target = await ensureNote(anchor);
    if (!target) return;
    const body = target.markdownContent ?? target.content ?? dailyTemplate(anchor);
    const next = `${body.trimEnd()}\n${carryOverBlock(carryable, previous)}`;
    await data.updateNote(target.id, { content: next, markdownContent: next });
    toast({
      title: `${carryable.length + carryableTasks.length} item${carryable.length + carryableTasks.length === 1 ? '' : 's'} carried over`,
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
  const showTodayButton =
    layout === 'day' ? !isToday :
    layout === 'week' ? !week.includes(today) :
    layout === 'month' ? anchor.slice(0, 7) !== today.slice(0, 7) :
    anchor.slice(0, 4) !== today.slice(0, 4);

  const anchorDate = dateOf(anchor);
  const calendarPeriodLabel = layout === 'year'
    ? String(anchorDate.getFullYear())
    : `${MONTH_NAMES[anchorDate.getMonth()]} ${anchorDate.getFullYear()}`;

  const blockItems = (blockId: DayBlockId): PlannerItem[] => {
    // A line linked to a PARA task shows once, as that task.
    const noteItems: PlannerItem[] = blockPlan[blockId].map((item, index) => ({ item, index })).filter(({ item }) => !linkedTaskId(item.link, para.tasks)).map(({ item, index }) => ({
      key: `note-${index}-${item.text}`, label: item.text, done: item.done,
      onToggle: (done) => updateBlock(blockId, (items) => items.map((entry, itemIndex) => (itemIndex === index ? { ...entry, done } : entry))),
      onDelete: () => updateBlock(blockId, (items) => items.filter((_, itemIndex) => itemIndex !== index)),
    }));
    const tasks: PlannerItem[] = scheduledTasks.filter((task) => task.blockId === blockId).map((task) => ({
      key: `para-${task.id}`, label: task.title, done: task.status === 'Done',
      onToggle: (done) => patchTask(task.id, { status: done ? 'Done' : 'Next' }),
      meta: task.estimatedMinutes ? `~${formatMinutes(task.estimatedMinutes)}` : undefined,
      source: { label: 'PARA', dot: 'bg-primary', onClick: () => navigateView('para-tasks') },
      action: focusEnabled && task.status !== 'Done'
        ? <Button size="icon-sm" variant="ghost" className="h-6 w-6 text-muted-foreground hover:text-primary" aria-label={`Focus on ${task.title}`} onClick={() => setFocusTarget({ taskId: task.id, title: task.title, projectId: task.projectId })}><Timer className="size-3.5" /></Button>
        : undefined,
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
        action: !done ? <Button size="icon-sm" variant="ghost" className="h-6 w-6" aria-label={`Add one ${habit.unit ?? 'check-in'} for ${habit.title}`} onClick={() => persistRoutines((current) => setHabitCount(current, habit.id, anchor, count + 1))}><Plus className="size-3.5" /></Button> : undefined,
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
  const totalDayItems = dayBlocks.reduce((sum, entry) => sum + entry.items.length, 0);
  const doneDayItems = dayBlocks.reduce((sum, entry) => sum + entry.items.filter((item) => item.done).length, 0);

  const noteDays = useMemo(() => new Set(data.notes.map((note) => note.title.trim()).filter((title) => /^\d{4}-\d{2}-\d{2}$/.test(title))), [data.notes]);
  const openEvents = () => navigateView(CALDAV_SYNC_PLUGIN_ID);
  // Reminders fold into the Planner: their due dates appear in the views above; the full list is one click away.
  const remindersEnabled = isEnabled(REMINDERS_PLUGIN_ID);
  const openReminders = (lifeCollections[REMINDERS_PLUGIN_ID]?.records ?? [])
    .filter((record) => !REMINDERS_CONFIG.completedStatuses.includes(record.status)).length;

  return (
    <div className={cn('flex min-w-0 flex-1 flex-col', isCalendarLayout ? 'overflow-hidden' : 'overflow-y-auto')}>
      {/* Single unified top toolbar across Day, Week, Month and Year */}
      <header className="sticky top-0 z-20 flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 bg-background/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/85">
        <h2 className="sr-only">Planner &amp; Calendar</h2>

        {/* Segmented layout switcher */}
        <div className="inline-flex items-center rounded-lg bg-surface-2/80 p-0.5" role="tablist" aria-label="Calendar layout">
          {layoutOptions.map((view) => (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={layout === view}
              onClick={() => setLayout(view)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-all',
                layout === view
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {view}
            </button>
          ))}
        </div>

        {/* Unified period navigation for every layout */}
        {isCalendarLayout ? (
          <div className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60">
            <Button
              size="icon-sm"
              variant="ghost"
              className="h-8 w-7 rounded-r-none text-muted-foreground hover:text-foreground"
              aria-label={`Previous ${layout}`}
              onClick={() => shiftCalendarPeriod(-1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-[8rem] border-x border-border/70 px-3 text-center text-xs font-semibold tabular-nums text-foreground">
              {calendarPeriodLabel}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              className="h-8 w-7 rounded-l-none text-muted-foreground hover:text-foreground"
              aria-label={`Next ${layout}`}
              onClick={() => shiftCalendarPeriod(1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        ) : (
          <PlannerDateNav
            value={anchor}
            onChange={setAnchor}
            step={layout === 'week' ? 7 : 1}
            label={layout === 'week' ? `Week of ${formatDay(week[0], 'short')}` : formatDay(anchor, 'short')}
            marked={(date) => noteDays.has(date)}
          />
        )}

        {showTodayButton && (
          <Button size="sm" variant="outline" className="h-8 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface" onClick={() => setAnchor(today)}>
            Today
          </Button>
        )}

        {/* Right utilities */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <PlannerCalendarSelect planner={plannerCalendars} />
          {isEnabled(PARA_CORE_PLUGIN_ID) && <PlannerCapture />}
          {focusEnabled && !focusTarget && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface"
              onClick={() => setFocusTarget({})}
            >
              <Timer className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Focus
            </Button>
          )}
          {remindersEnabled && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface"
              onClick={() => navigateView(REMINDERS_PLUGIN_ID)}
            >
              <Bell className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Reminders
              {openReminders > 0 && (
                <span className="rounded-full bg-surface-2 px-1.5 py-px text-xxs font-medium tabular-nums text-foreground">
                  {openReminders}
                </span>
              )}
            </Button>
          )}
          {!isCalendarLayout && (
            <Button
              size="sm"
              variant={selectedNote ? 'outline' : 'primary'}
              className={cn('h-8 gap-1.5 rounded-lg px-2.5 text-xs', selectedNote && 'border-border/80 bg-surface/60 shadow-none hover:bg-surface')}
              onClick={() => void openOrCreate(anchor)}
            >
              <NotebookPen className="size-3.5" aria-hidden="true" />
              {selectedNote ? 'Day note' : 'Create day note'}
            </Button>
          )}
        </div>
      </header>

      {focusEnabled && focusTarget && <PlannerFocusBar key={focusTarget.taskId ?? 'free'} target={focusTarget} onClose={() => setFocusTarget(null)} />}
      {layout !== 'day' && isEnabled(PARA_GOALS_PLUGIN_ID) && <PlannerArcsStrip onOpenArcs={() => navigateView('para-goals')} />}

      {isCalendarLayout ? (
        <Suspense fallback={<div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Loading calendar…</div>}>
          <CalendarView
            data={data}
            onOpenNote={onOpenNote}
            layout={layout}
            onLayoutChange={setLayout}
            anchor={anchor}
            onAnchorChange={setAnchor}
            onOpenDayView={openDayView}
            embedded
          />
        </Suspense>
      ) : layout === 'day' ? (
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-5">
            {/* Sleek Day hero header */}
            <div className="flex flex-wrap items-end justify-between gap-3 pl-[4.75rem]">
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                    {anchorDate.toLocaleDateString('en-GB', { weekday: 'long' })}
                  </span>
                  {isToday && (
                    <span className="rounded-full bg-primary/15 px-2 py-px text-xxs font-medium text-primary">
                      Today
                    </span>
                  )}
                </div>
                <h3 className="text-2xl font-semibold tracking-tight">
                  {anchorDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {totalDayItems > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums',
                      doneDayItems === totalDayItems ? 'bg-success/15 text-success' : 'bg-surface-2 text-muted-foreground',
                    )}
                  >
                    {doneDayItems}/{totalDayItems} done
                  </span>
                )}
                {dayEvents.length > 0 && (
                  <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                    {dayEvents.length} event{dayEvents.length === 1 ? '' : 's'}
                  </span>
                )}
                {selectedUnchecked.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void openOrCreate(anchor)}
                    className="rounded-full border border-border/80 bg-surface/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
                  >
                    {selectedUnchecked.length} open outside blocks
                  </button>
                )}
              </div>
            </div>

            {/* Timeblock timeline (preserved time rail + block cards) */}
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
                <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold tracking-tight text-foreground">Scheduled today</h3>
                    <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-xxs tabular-nums text-muted-foreground">
                      {unassignedTasks.length}
                    </span>
                  </div>
                  <div className="-mx-1.5 flex flex-col gap-0.5">
                    {unassignedTasks.map((task) => (
                      <div key={task.id} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-2/75">
                        <Checkbox
                          checked={task.status === 'Done'}
                          aria-label={`Mark ${task.title} ${task.status === 'Done' ? 'open' : 'done'}`}
                          onCheckedChange={(checked) => patchTask(task.id, { status: checked === true ? 'Done' : 'Next' })}
                        />
                        <span className={cn('min-w-0 flex-1 truncate text-xs font-medium', task.status === 'Done' && 'text-muted-foreground line-through')}>
                          {task.title}
                        </span>
                        <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} done={task.status === 'Done'} />
                        <DayBlockPicker
                          taskTitle={task.title}
                          onPickBlock={(blockId) => patchTask(task.id, { blockId })}
                          trigger={
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 shrink-0 gap-1 rounded-md px-1.5 text-xxs text-muted-foreground opacity-70 transition-opacity hover:bg-background/80 hover:text-foreground group-hover:opacity-100 coarse:opacity-100"
                              aria-label={`Assign ${task.title} to a day block`}
                            >
                              <Clock className="size-3" aria-hidden="true" />
                              Block
                            </Button>
                          }
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {isEnabled(PARA_CORE_PLUGIN_ID) && <PlannerNextUp date={anchor} onOpenTasks={() => navigateView('para-tasks')} />}
              {focusEnabled && <PlannerFocusToday date={anchor} />}
              {isEnabled(JOURNAL_PLUGIN_ID) && <PlannerJournal date={anchor} onOpenJournal={() => navigateView(JOURNAL_PLUGIN_ID)} />}
              {carryable.length + carryableTasks.length > 0 && (
                <section className="rounded-xl border border-warning/40 bg-warning/[0.04] p-3.5">
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold tracking-tight text-foreground">Unfinished from {formatDay(previous, 'short')}</h3>
                      <p className="text-xxs text-muted-foreground">
                        {carryable.length + carryableTasks.length} open item{carryable.length + carryableTasks.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" className="h-7 shrink-0 rounded-lg px-2 text-xs" onClick={() => void carryOver()}>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                      Carry over
                    </Button>
                  </div>
                  <ul className="flex flex-col gap-1">
                    {carryableTasks.map((task) => <li key={task.id} className="truncate text-xs text-muted-foreground">• {task.title}</li>)}
                    {carryable.map((item, index) => <li key={`${item}-${index}`} className="truncate text-xs text-muted-foreground">• {item}</li>)}
                  </ul>
                </section>
              )}
            </PlannerDayOverview>
          </aside>
        </div>
      ) : (
        <div className="flex flex-1 flex-col p-3 lg:p-4">
          <PlannerWeekGrid
            nowTime={nowTime}
            onOpenEvent={openEvents}
            onOpenDay={openDayView}
            days={week.map((date, index): PlannerWeekDay => {
              const note = findDailyNote(data.notes, date);
              const body = note ? note.markdownContent ?? note.content ?? '' : '';
              const open = note ? uncheckedItems(body).length : 0;
              const headline = note ? headlineOf(body) : null;
              const blockItemCount = note ? Object.values(dayBlockPlanOf(body)).flat().filter((item) => !linkedTaskId(item.link, para.tasks)).length : 0;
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
              const planned = taskCount + routineCount + lifeCount + hobbyCount + musicCount + electronicsCount + homelabCount + styleCount + ttrpgCount + businessCount;
              const parts = [planned + blockItemCount > 0 ? `${planned + blockItemCount} planned` : '', open > 0 ? `${open} other open` : ''].filter(Boolean);
              return {
                date, weekday: WEEKDAY_LABELS[index], today: date === today, hasNote: Boolean(note),
                summary: parts.join(' · ') || headline || undefined,
                times: weekBlocks[date].times, plan: weekBlocks[date].plan, events: plannerCalendars.eventsOn(date),
              };
            })}
          />
        </div>
      )}
    </div>
  );
}
