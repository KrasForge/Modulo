// Focus sessions (shared by the Focus timer and Planner & Calendar). Since 2026-11-23 a session can name
// the PARA task (and its project) it was spent on; older sessions only carry an optional note.
import { useDurableRecord } from './plugins/useDurableRecord';

export interface FocusSession {
  id: string;
  noteId?: number;
  noteTitle?: string;
  taskId?: string;
  taskTitle?: string;
  projectId?: string;
  minutes: number;
  completedAt: string;
}

export const FOCUS_PLUGIN_ID = 'focus';
const FOCUS_KEY = 'modulo-focus-sessions-v1';
/** Kept sessions; enough for per-task totals over months of daily use. */
export const FOCUS_SESSION_LIMIT = 1000;

const optionalString = (value: unknown) => value === undefined || typeof value === 'string';
export function validateFocus(value: unknown): FocusSession[] {
  if (!Array.isArray(value) || value.some((session) => !session || typeof session !== 'object'
    || typeof session.id !== 'string' || typeof session.minutes !== 'number'
    || !Number.isFinite(session.minutes) || typeof session.completedAt !== 'string'
    || (session.noteId !== undefined && typeof session.noteId !== 'number')
    || !optionalString(session.noteTitle) || !optionalString(session.taskId)
    || !optionalString(session.taskTitle) || !optionalString(session.projectId))) throw new Error('Invalid focus sessions');
  return value as FocusSession[];
}

export function useFocusSessions() {
  return useDurableRecord(FOCUS_PLUGIN_ID, 'sessions', 'modulo.focus.sessions', [] as FocusSession[], validateFocus, FOCUS_KEY);
}

export function addFocusSession(sessions: FocusSession[], session: Omit<FocusSession, 'id' | 'completedAt'>, now = new Date()): FocusSession[] {
  return [{ ...session, id: crypto.randomUUID(), completedAt: now.toISOString() }, ...sessions].slice(0, FOCUS_SESSION_LIMIT);
}

/** Local calendar day of a session, for "focus today". */
const localDay = (iso: string) => { const date = new Date(iso); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
export const focusMinutesOn = (sessions: readonly FocusSession[], day: string): number =>
  sessions.filter((session) => localDay(session.completedAt) === day).reduce((sum, session) => sum + session.minutes, 0);
export const focusMinutesFor = (sessions: readonly FocusSession[], match: { taskId?: string; projectId?: string }): number =>
  sessions.filter((session) => (match.taskId && session.taskId === match.taskId) || (match.projectId && session.projectId === match.projectId))
    .reduce((sum, session) => sum + session.minutes, 0);
export const formatMinutes = (minutes: number): string => minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim() : `${minutes} min`;
