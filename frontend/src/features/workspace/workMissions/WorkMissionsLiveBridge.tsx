import { useEffect, useRef } from 'react';
import { isoDay } from '../para';
import { addFocusSession, focusMinutesOn, useFocusSessions } from '../focusSessions';
import { usePlannerCalendars, type PlannerEvent } from '../plannerCalendarEvents';
import { useParaStore } from '../useParaStore';
import type { HumanTaskItem } from './workMissionsModel';
import { syncHumanTaskIntoPara } from './workMissionsStore';

export interface LiveWorkspaceActions {
  syncTaskToPara: (task: HumanTaskItem) => void;
  recordFocusMinutes: (opts: {
    taskId?: string;
    taskTitle?: string;
    projectId?: string;
    minutes: number;
  }) => void;
}

/**
 * Connects Work & Missions bidirectionally to Hub #1 (`useParaStore`), Focus Timer (`useFocusSessions`),
 * and CalDAV (`usePlannerCalendars`) when running inside the authenticated Workspace `PluginsProvider` (`PR #164`).
 */
export function WorkMissionsLiveBridge({
  onCalendarEvents,
  onFocusMinutesToday,
  onRegisterActions,
}: {
  onCalendarEvents: (events: PlannerEvent[]) => void;
  onFocusMinutesToday: (minutes: number) => void;
  onRegisterActions: (actions: LiveWorkspaceActions) => void;
}) {
  const [, setPara] = useParaStore();
  const focusRecord = useFocusSessions();
  const calendars = usePlannerCalendars();

  const today = isoDay();
  const todayEvents = calendars.eventsOn(today);
  const todayFocusMins = focusMinutesOn(focusRecord.value, today);

  const setParaRef = useRef(setPara);
  setParaRef.current = setPara;
  const focusRecordRef = useRef(focusRecord);
  focusRecordRef.current = focusRecord;

  useEffect(() => {
    onCalendarEvents(todayEvents);
  }, [todayEvents, onCalendarEvents]);

  useEffect(() => {
    onFocusMinutesToday(todayFocusMins);
  }, [todayFocusMins, onFocusMinutesToday]);

  useEffect(() => {
    onRegisterActions({
      syncTaskToPara: (task) => {
        setParaRef.current((current) => syncHumanTaskIntoPara(current, task));
      },
      recordFocusMinutes: (opts) => {
        if (!focusRecordRef.current.ready || opts.minutes <= 0) return;
        focusRecordRef.current.set((sessions) =>
          addFocusSession(sessions, {
            taskId: opts.taskId,
            taskTitle: opts.taskTitle,
            projectId: opts.projectId,
            minutes: opts.minutes,
          }),
        );
      },
    });
  }, [onRegisterActions]);

  return null;
}
