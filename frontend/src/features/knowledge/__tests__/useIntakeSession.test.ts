import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_INTAKE_ENCLAVE,
  INTAKE_CALL_ENDPOINT,
  PENDING_INTAKE_OP_KEY,
  PENDING_INTAKE_OP_SCHEMA_ID,
  TICK_MIRROR_MAX_SECONDS,
  configureIntakeSessionBackend,
  evaluatePreflightReadiness,
  getActiveIntakeSession,
  getIntakeSessionRevision,
  getPendingIntakeOp,
  getPreflightBlockers,
  reloadIntakeSessionFromStorageMirror,
  replayPendingIntakeOp,
  resetIntakeSessionStore,
  setIntakeEnclave,
  startIntakeSession,
  submitIntakeCommand,
  submitIntakeStart,
  tickActiveIntakeSession,
  type IntakeSessionBackend,
  type IntakeToolName,
  type PendingIntakeOp,
} from '../useIntakeSession';

const STORAGE_KEY = 'modulo-noesis-intake-sessions-v1';

const authenticatedRequestMock = vi.fn<typeof fetch>();
vi.mock('@/services/authenticatedRequest', () => ({
  authenticatedRequest: (...args: Parameters<typeof fetch>) => authenticatedRequestMock(...args),
}));

interface CallEvent {
  kind: 'savePendingOp' | 'clearPendingOp' | 'loadPendingOp' | 'callTool';
  tool?: IntakeToolName;
  args?: Record<string, unknown>;
  op?: PendingIntakeOp;
}

function createFakeBackend(options?: {
  enclave?: string;
  onSave?: (op: PendingIntakeOp, version: number) => void;
  onCall?: (tool: IntakeToolName, args: Record<string, unknown>) => Record<string, unknown>;
}) {
  let storedOp: PendingIntakeOp | null = null;
  let version = 0;
  const events: CallEvent[] = [];

  const backend: IntakeSessionBackend = {
    async loadPendingOp() {
      events.push({ kind: 'loadPendingOp' });
      return { op: storedOp, version };
    },
    async savePendingOp(op, expectedVersion) {
      if (expectedVersion !== version) {
        throw new Error(`VERSION_CONFLICT expected=${expectedVersion} actual=${version}`);
      }
      options?.onSave?.(op, expectedVersion);
      events.push({ kind: 'savePendingOp', op });
      storedOp = op;
      version += 1;
      return version;
    },
    async clearPendingOp(expectedVersion) {
      if (expectedVersion !== version) {
        throw new Error(`VERSION_CONFLICT expected=${expectedVersion} actual=${version}`);
      }
      events.push({ kind: 'clearPendingOp' });
      storedOp = null;
      version += 1; // Mirrors PostgreSQL tombstone version bump.
      return version;
    },
    async callTool<T extends Record<string, unknown>>(tool: IntakeToolName, args: Record<string, unknown>): Promise<T> {
      events.push({ kind: 'callTool', tool, args });
      if (options?.onCall) {
        return options.onCall(tool, args) as T;
      }
      if (tool === 'route_intake_mode') {
        return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] } as unknown as T;
      }
      if (tool === 'preflight_intake_mode') {
        return { ready: true, blockers: [] } as unknown as T;
      }
      if (tool === 'start_intake_mode') {
        return {
          session_id: 'srv-sess-1',
          mode: args.mode,
          status: 'active',
          duration_minutes: 15,
          hard_cap_minutes: 15,
          remaining_seconds: 900,
          decimal_packs: ['d330'],
          workflow: '/brief',
          revision: 1,
          idempotent: false,
        } as unknown as T;
      }
      return {
        session_id: args.session_id,
        status: args.action === 'pause' ? 'paused' : args.action === 'park' ? 'parked' : 'active',
        revision: Number(args.expected_revision ?? 1) + 1,
        idempotent: false,
      } as unknown as T;
    },
    getActiveEnclave() {
      return options?.enclave ?? DEFAULT_INTAKE_ENCLAVE;
    },
  };

  return {
    backend,
    events,
    getStoredOp: () => storedOp,
    getVersion: () => version,
    seedPendingOp: (op: PendingIntakeOp) => {
      storedOp = op;
      version = Math.max(version, 1);
    },
  };
}

beforeEach(() => {
  authenticatedRequestMock.mockReset();
  configureIntakeSessionBackend(null);
  resetIntakeSessionStore();
});

afterEach(() => {
  configureIntakeSessionBackend(null);
  resetIntakeSessionStore();
});

describe('useIntakeSession crash-safe state machine', () => {
  // crash-safe-session-pill/REQ-032
  it('persists pendingIntakeOp before calling route -> preflight -> start', async () => {
    const fake = createFakeBackend({ enclave: 'research' });
    configureIntakeSessionBackend(fake.backend);
    setIntakeEnclave('research');

    const result = await submitIntakeStart({
      prompt: 'Morning brief across d330 macro watches',
      requestKey: 'req-start-032',
    });

    expect(result.status).toBe('started');
    expect(getActiveIntakeSession()?.sessionId).toBe('srv-sess-1');
    expect(getIntakeSessionRevision('srv-sess-1')).toBe(1);
    expect(fake.getStoredOp()).toBeNull();

    const saveIndex = fake.events.findIndex((e) => e.kind === 'savePendingOp');
    const firstCallIndex = fake.events.findIndex((e) => e.kind === 'callTool');
    expect(saveIndex).toBeGreaterThanOrEqual(0);
    expect(firstCallIndex).toBeGreaterThan(saveIndex);

    const saved = fake.events[saveIndex].op!;
    expect(saved.request_key).toBe('req-start-032');
    expect(saved.mode).toBe('awareness');
    expect(saved.prompt).toBe('Morning brief across d330 macro watches');
    expect(saved.enclave).toBe('research');

    const toolSequence = fake.events.filter((e) => e.kind === 'callTool').map((e) => e.tool);
    expect(toolSequence).toEqual(['route_intake_mode', 'preflight_intake_mode', 'start_intake_mode']);
  });

  // crash-safe-session-pill/REQ-032
  it('does not call POST /intake/call when persisting pendingIntakeOp fails', async () => {
    const fake = createFakeBackend({
      onSave: () => {
        throw new Error('PG_UNAVAILABLE');
      },
    });
    configureIntakeSessionBackend(fake.backend);

    const result = await submitIntakeStart({ prompt: 'Explore robotics' });

    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.error).toContain('PG_UNAVAILABLE');
    }
    expect(fake.events.some((e) => e.kind === 'callTool')).toBe(false);
    expect(getActiveIntakeSession()).toBeNull();
  });

  // crash-safe-session-pill/REQ-033
  it('opens preflight blocker state with remediation links and does not start when ready=false', async () => {
    const fake = createFakeBackend({
      onCall: (tool) => {
        if (tool === 'route_intake_mode') {
          return { mode: 'maintenance', workflow: '/audit-drift', decimal_packs: ['d070'] };
        }
        if (tool === 'preflight_intake_mode') {
          return {
            contract: 'noesis-intake-preflight-v2',
            modes: [
              {
                mode: 'maintenance',
                ready: false,
                blockers: [{ code: 'missing_scope', detail: 'needs reviews:write' }],
              },
            ],
          };
        }
        throw new Error(`start_intake_mode must not be called (got ${tool})`);
      },
    });
    configureIntakeSessionBackend(fake.backend);

    const result = await submitIntakeStart({ prompt: 'Audit drift across d070' });

    expect(result.status).toBe('blocked');
    expect(getActiveIntakeSession()).toBeNull();
    expect(fake.getStoredOp()).toBeNull();
    expect(fake.events.filter((e) => e.kind === 'callTool').map((e) => e.tool)).toEqual([
      'route_intake_mode',
      'preflight_intake_mode',
    ]);

    const blockers = getPreflightBlockers();
    expect(blockers).not.toBeNull();
    expect(blockers?.mode).toBe('maintenance');
    expect(blockers?.blockers[0].code).toBe('missing_scope');
    expect(blockers?.blockers[0].detail).toBe('needs reviews:write');
    expect(blockers?.remediation.length).toBeGreaterThan(0);
    expect(blockers?.remediation[0].href).toBe('/settings?section=integrations');
  });

  // crash-safe-session-pill/REQ-033
  it('synthesizes remediation links when evaluatePreflightReadiness receives top-level ready=false', () => {
    const evaluated = evaluatePreflightReadiness(
      { ready: false, blockers: ['feed_subscription_missing'] },
      'awareness',
      'research',
      'brief me',
      'req-pf-1',
    );
    expect(evaluated?.remediation[0].href).toBe('/information-intake?tab=feeds');
  });

  // crash-safe-session-pill/REQ-034
  it('keeps sessionStorage strictly as a <=60s UI tick mirror and excludes pendingIntakeOp', async () => {
    const fake = createFakeBackend({
      onCall: (tool, args) => {
        if (tool === 'route_intake_mode') return { mode: 'exploration', workflow: '/intake', decimal_packs: ['d330'] };
        if (tool === 'preflight_intake_mode') return { ready: true, blockers: [] };
        if (tool === 'start_intake_mode') {
          return {
            session_id: 'srv-tick-1',
            mode: 'exploration',
            status: 'active',
            duration_minutes: 90,
            remaining_seconds: 5400,
            revision: 1,
          };
        }
        throw new Error(`Unexpected ${tool} ${String(args.action)}`);
      },
    });
    configureIntakeSessionBackend(fake.backend);

    await submitIntakeStart({ prompt: 'Explore d330' });
    tickActiveIntakeSession(180); // Must clamp to TICK_MIRROR_MAX_SECONDS (60).

    const active = getActiveIntakeSession();
    expect(active?.remainingSeconds).toBe(5400 - TICK_MIRROR_MAX_SECONDS);

    const rawMirror = window.sessionStorage.getItem(STORAGE_KEY);
    expect(rawMirror).not.toBeNull();
    expect(rawMirror).not.toContain('pendingOp');
    expect(rawMirror).not.toContain('request_key');
  });

  // crash-safe-session-pill/REQ-034
  it('persists pending* before Pause, Resume, Extend, Promote, and Park with expected_revision', async () => {
    let serverRev = 1;
    const fake = createFakeBackend({
      onCall: (tool, args) => {
        if (tool !== 'command_intake_mode') return { ready: true };
        const action = String(args.action);
        serverRev += 1;
        if (action === 'promote') {
          return {
            session_id: 'srv-child-1',
            origin_session_id: args.session_id,
            origin_mode: 'awareness',
            mode: 'deep_research',
            status: 'active',
            duration_minutes: 120,
            remaining_seconds: 7200,
            revision: 1,
            parent_revision: serverRev,
          };
        }
        return {
          session_id: args.session_id,
          status: action === 'pause' ? 'paused' : action === 'park' ? 'parked' : 'active',
          revision: serverRev,
        };
      },
    });
    configureIntakeSessionBackend(fake.backend);
    startIntakeSession({
      sessionId: 'srv-parent-1',
      mode: 'awareness',
      durationMinutes: 15,
      decimalPacks: ['d070'],
    });

    const onParked = vi.fn();
    expect((await submitIntakeCommand('pause')).status).toBe('ok');
    expect((await submitIntakeCommand('resume')).status).toBe('ok');
    expect((await submitIntakeCommand('extend', { durationMinutes: 15 })).status).toBe('ok');
    expect((await submitIntakeCommand('promote', { targetMode: 'deep_research' })).status).toBe('ok');
    expect((await submitIntakeCommand('park', { onParked })).status).toBe('ok');
    expect(onParked).toHaveBeenCalledTimes(1);

    const commands = fake.events.filter((e) => e.kind === 'callTool' && e.tool === 'command_intake_mode');
    expect(commands.map((c) => c.args?.action)).toEqual(['pause', 'resume', 'extend', 'promote', 'park']);
    expect(commands.map((c) => c.args?.expected_revision)).toEqual([1, 2, 3, 4, 1]);

    // Every command saved pendingIntakeOp immediately before calling command_intake_mode.
    const saves = fake.events.filter((e) => e.kind === 'savePendingOp');
    expect(saves).toHaveLength(5);
    for (let i = 0; i < fake.events.length; i += 1) {
      if (fake.events[i].kind === 'callTool') {
        expect(fake.events[i - 1]?.kind).toBe('savePendingOp');
        expect(fake.events[i - 1]?.op?.request_key).toBe(fake.events[i].args?.request_key);
      }
    }
  });

  // crash-safe-session-pill/REQ-035
  it('keeps pendingIntakeOp on timeout and replays the same request_key idempotently on reload', async () => {
    let attempts = 0;
    const seenKeys: string[] = [];
    const fake = createFakeBackend({
      onCall: (tool, args) => {
        if (tool === 'route_intake_mode') return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] };
        if (tool === 'preflight_intake_mode') return { ready: true, blockers: [] };
        if (tool === 'start_intake_mode') {
          seenKeys.push(String(args.request_key));
          attempts += 1;
          if (attempts === 1) {
            throw new Error('Request timed out');
          }
          return {
            session_id: 'srv-idemp-1',
            mode: 'awareness',
            status: 'active',
            duration_minutes: 15,
            hard_cap_minutes: 15,
            remaining_seconds: 900,
            decimal_packs: ['d330'],
            workflow: '/brief',
            revision: 1,
            idempotent: true,
          };
        }
        throw new Error(`Unexpected tool ${tool}`);
      },
    });
    configureIntakeSessionBackend(fake.backend);

    const first = await submitIntakeStart({
      prompt: 'Morning brief d330',
      requestKey: 'req-replay-035',
    });
    expect(first.status).toBe('pending_retry');
    expect(getPendingIntakeOp()?.request_key).toBe('req-replay-035');
    expect(fake.getStoredOp()?.request_key).toBe('req-replay-035');
    expect(getActiveIntakeSession()).toBeNull();

    // Simulate full page reload: clear in-memory store, keep PostgreSQL plugin_state.
    reloadIntakeSessionFromStorageMirror();
    const replayed = await replayPendingIntakeOp();

    expect(replayed.status).toBe('replayed');
    if (replayed.status === 'replayed') {
      expect(replayed.idempotent).toBe(true);
      expect(replayed.session.sessionId).toBe('srv-idemp-1');
    }
    expect(seenKeys).toEqual(['req-replay-035', 'req-replay-035']);
    expect(fake.getStoredOp()).toBeNull();
    expect(getActiveIntakeSession()?.sessionId).toBe('srv-idemp-1');

    // Replaying again is a no-op and never duplicates the session.
    const secondReplay = await replayPendingIntakeOp();
    expect(secondReplay.status).toBe('none');
  });

  // crash-safe-session-pill/REQ-035
  it('replays a timed-out command_intake_mode with the exact request_key and expected_revision', async () => {
    let attempts = 0;
    const seen: Array<{ key: string; rev: number }> = [];
    const fake = createFakeBackend({
      onCall: (tool, args) => {
        if (tool !== 'command_intake_mode') return { ready: true };
        attempts += 1;
        seen.push({ key: String(args.request_key), rev: Number(args.expected_revision) });
        if (attempts === 1) throw new Error('Network connection reset');
        return {
          session_id: 'srv-cmd-1',
          mode: 'awareness',
          status: 'paused',
          revision: 2,
          idempotent: true,
        };
      },
    });
    configureIntakeSessionBackend(fake.backend);
    startIntakeSession({ sessionId: 'srv-cmd-1', mode: 'awareness', durationMinutes: 15 });

    const first = await submitIntakeCommand('pause', { requestKey: 'req-cmd-035' });
    expect(first.status).toBe('pending_retry');
    expect(fake.getStoredOp()?.request_key).toBe('req-cmd-035');

    reloadIntakeSessionFromStorageMirror();
    const replay = await replayPendingIntakeOp();

    expect(replay.status).toBe('replayed');
    if (replay.status === 'replayed') {
      expect(replay.idempotent).toBe(true);
      expect(replay.session.status).toBe('paused');
    }
    expect(seen).toEqual([
      { key: 'req-cmd-035', rev: 1 },
      { key: 'req-cmd-035', rev: 1 },
    ]);
    expect(getIntakeSessionRevision('srv-cmd-1')).toBe(2);
    expect(fake.getStoredOp()).toBeNull();
  });

  // crash-safe-session-pill/REQ-032
  it('uses PostgreSQL plugin_state REST API and X-Modulo-Enclave header via default backend', async () => {
    const httpCalls: Array<{ url: string; method: string; body?: string; enclave?: string | null }> = [];
    authenticatedRequestMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? init.body : undefined;
      httpCalls.push({ url, method, body, enclave: headers.get('X-Modulo-Enclave') });

      if (url.includes('/plugin-state/')) {
        if (method === 'GET') return new Response('', { status: 404 });
        if (method === 'PUT') return new Response(JSON.stringify({ version: 1 }), { status: 200 });
        if (method === 'DELETE') return new Response(JSON.stringify({ version: 2 }), { status: 200 });
      }
      if (url === INTAKE_CALL_ENDPOINT && body) {
        const parsed = JSON.parse(body) as { tool: string };
        if (parsed.tool === 'route_intake_mode') {
          return new Response(JSON.stringify({ mode: 'awareness', workflow: '/brief' }), { status: 200 });
        }
        if (parsed.tool === 'preflight_intake_mode') {
          return new Response(JSON.stringify({ ready: true, blockers: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({
          session_id: 'srv-http-1',
          mode: 'awareness',
          status: 'active',
          revision: 1,
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const result = await submitIntakeStart({ prompt: 'Brief d330', enclave: 'personal_vault' });
    expect(result.status).toBe('started');

    const put = httpCalls.find((c) => c.method === 'PUT');
    expect(put?.url).toBe(`/api/workspaces/personal/plugin-state/information-intake/${encodeURIComponent(PENDING_INTAKE_OP_KEY)}`);
    const putBody = JSON.parse(put!.body!) as { schemaId: string; expectedVersion: number; value: PendingIntakeOp };
    expect(putBody.schemaId).toBe(PENDING_INTAKE_OP_SCHEMA_ID);
    expect(putBody.expectedVersion).toBe(0);
    expect(putBody.value.enclave).toBe('personal_vault');

    const callPosts = httpCalls.filter((c) => c.url === INTAKE_CALL_ENDPOINT);
    expect(callPosts).toHaveLength(3);
    expect(callPosts.every((c) => c.enclave === 'personal_vault')).toBe(true);

    const del = httpCalls.find((c) => c.method === 'DELETE');
    expect(del?.url).toContain('expectedVersion=1');
  });
});
