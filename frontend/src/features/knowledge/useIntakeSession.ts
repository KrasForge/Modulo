import { useEffect, useSyncExternalStore } from 'react';
import {
  createIntakeSession,
  parkIntakeSession,
  pauseIntakeSession,
  promoteIntakeSession,
  resumeIntakeSession,
  routeIntakeMode,
  tickIntakeSession,
  type CreateIntakeSessionInput,
  type IntakeModeId,
  type IntakeRouteResult,
  type IntakeSession,
} from './intakeModes';

export interface IntakeSessionStoreState {
  activeSessionId: string | null;
  sessions: readonly IntakeSession[];
  lastParkedAt: string | null;
}

const STORAGE_KEY = 'modulo-noesis-intake-sessions-v1';

const EMPTY_STATE: IntakeSessionStoreState = {
  activeSessionId: null,
  sessions: [],
  lastParkedAt: null,
};

let state: IntakeSessionStoreState = loadInitialState();
const listeners = new Set<() => void>();

function loadInitialState(): IntakeSessionStoreState {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return EMPTY_STATE;
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<IntakeSessionStoreState>;
    if (!Array.isArray(parsed.sessions)) return EMPTY_STATE;
    return {
      activeSessionId: typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : null,
      sessions: parsed.sessions,
      lastParkedAt: typeof parsed.lastParkedAt === 'string' ? parsed.lastParkedAt : null,
    };
  } catch {
    return EMPTY_STATE;
  }
}

function persistState(next: IntakeSessionStoreState) {
  state = next;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota / private mode failures.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): IntakeSessionStoreState {
  return state;
}

export function getActiveIntakeSession(): IntakeSession | null {
  if (!state.activeSessionId) return null;
  return state.sessions.find((s) => s.sessionId === state.activeSessionId) ?? null;
}

export function getIntakeSessionById(sessionId: string): IntakeSession | undefined {
  return state.sessions.find((s) => s.sessionId === sessionId);
}

export function startIntakeSession(input: CreateIntakeSessionInput): IntakeSession {
  const session = createIntakeSession(input);
  const pausedOthers = state.sessions.map((existing) => (
    existing.status === 'active' ? pauseIntakeSession(existing) : existing
  ));
  persistState({
    activeSessionId: session.sessionId,
    sessions: [session, ...pausedOthers].slice(0, 25),
    lastParkedAt: state.lastParkedAt,
  });
  return session;
}

export function routeAndStartIntakeSession(prompt: string): { route: IntakeRouteResult; session: IntakeSession } {
  const route = routeIntakeMode(prompt);
  const session = startIntakeSession({
    mode: route.mode,
    intent: prompt,
    decimalPacks: route.decimalPacks,
    workflow: route.workflow,
  });
  return { route, session };
}

export function toggleIntakeSessionPause(): IntakeSession | null {
  const active = getActiveIntakeSession();
  if (!active) return null;
  const updated = active.status === 'active' ? pauseIntakeSession(active) : resumeIntakeSession(active);
  persistState({
    ...state,
    sessions: state.sessions.map((s) => (s.sessionId === active.sessionId ? updated : s)),
  });
  return updated;
}

export function promoteActiveIntakeSession(
  targetMode: IntakeModeId = 'deep_research',
  options?: { intent?: string; durationMinutes?: number; decimalPacks?: readonly string[] },
): { parent: IntakeSession; child: IntakeSession } | null {
  const active = getActiveIntakeSession();
  if (!active) return null;
  const { parent, child } = promoteIntakeSession(active, targetMode, options);
  persistState({
    activeSessionId: child.sessionId,
    sessions: [
      child,
      ...state.sessions.map((s) => (s.sessionId === parent.sessionId ? parent : s)),
    ].slice(0, 25),
    lastParkedAt: state.lastParkedAt,
  });
  return { parent, child };
}

export function parkActiveIntakeSession(): IntakeSession | null {
  const active = getActiveIntakeSession();
  if (!active) return null;
  const now = new Date();
  const parked = parkIntakeSession(active, now);
  persistState({
    activeSessionId: active.sessionId,
    sessions: state.sessions.map((s) => (s.sessionId === active.sessionId ? parked : s)),
    lastParkedAt: now.toISOString(),
  });
  return parked;
}

export function completeActiveIntakeSession(): void {
  const active = getActiveIntakeSession();
  if (!active) return;
  const nowIso = new Date().toISOString();
  persistState({
    activeSessionId: null,
    sessions: state.sessions.map((s) => (
      s.sessionId === active.sessionId ? { ...s, status: 'completed', updatedAt: nowIso } : s
    )),
    lastParkedAt: state.lastParkedAt,
  });
}

export function tickActiveIntakeSession(elapsedSeconds: number): void {
  const active = getActiveIntakeSession();
  if (!active || active.status !== 'active') return;
  const updated = tickIntakeSession(active, elapsedSeconds);
  if (updated.remainingSeconds === active.remainingSeconds) return;
  persistState({
    ...state,
    sessions: state.sessions.map((s) => (s.sessionId === active.sessionId ? updated : s)),
  });
}

export function resetIntakeSessionStore(): void {
  state = EMPTY_STATE;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures.
  }
  for (const listener of listeners) listener();
}

export function useIntakeSession() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const activeSession = snapshot.activeSessionId
    ? snapshot.sessions.find((s) => s.sessionId === snapshot.activeSessionId) ?? null
    : null;
  const isRunning = activeSession?.status === 'active';

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      tickActiveIntakeSession(60);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  return {
    session: activeSession,
    sessions: snapshot.sessions,
    lastParkedAt: snapshot.lastParkedAt,
    start: startIntakeSession,
    routeAndStart: routeAndStartIntakeSession,
    togglePause: toggleIntakeSessionPause,
    promote: promoteActiveIntakeSession,
    park: parkActiveIntakeSession,
    complete: completeActiveIntakeSession,
  };
}
