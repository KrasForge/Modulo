import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryWorkspace } from '../../../../__tests__/helpers/memoryWorkspaceState';
import { refreshTaskRuns } from '../../../praxis/taskRuns';
import { SweSpecsView } from '../SweSpecsView';
import { deterministicPlanUuid, parseAgentPlanOutput } from '../swePlanImport';
import { extractSpecMeta } from '../sweSpecs';

const memory = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof createMemoryWorkspace>,
}));
const request = vi.hoisted(() => vi.fn());

vi.mock('../../plugins/pluginsContext', () => ({
  usePlugins: () => memory.current.api,
}));
vi.mock('../../../../services/authenticatedRequest', () => ({
  authenticatedRequest: request,
}));

const settle = () =>
  act(async () => {
    await memory.current.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

let processesList: Array<{
  processId: string;
  objective: string;
  executor: string;
  publishRequested: boolean;
  createdAt: string;
  task: string;
  active: boolean;
}> = [];
let inspectPayload: Record<string, unknown> = {};
let savedPackages: Array<{ id: string; repo: string; body: Record<string, unknown> }> = [];
let savedLinks: Array<{ id: string; body: Record<string, unknown> }> = [];
let savedRaid: Array<{ id: string; body: Record<string, unknown> }> = [];

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  processesList = [];
  inspectPayload = {};
  savedPackages = [];
  savedLinks = [];
  savedRaid = [];

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    setPointerCapture: () => undefined,
    releasePointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  });

  request.mockReset();
  request.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    const [path, query = ''] = url.split('?');
    const params = new URLSearchParams(query);
    if (path === '/api/praxis/status') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          configured: true,
          executors: { harness: {} },
          taskNetwork: true,
          taskWrites: true,
          taskDevices: false,
        }),
      };
    }
    if (path === '/api/praxis/processes' && init?.method === 'POST') {
      return { ok: true, status: 202, json: async () => ({ process_id: 'proc-spec-1' }) };
    }
    if (path === '/api/praxis/processes') {
      return { ok: true, status: 200, json: async () => ({ processes: processesList }) };
    }
    if (path.startsWith('/api/praxis/processes/')) {
      return { ok: true, status: 200, json: async () => inspectPayload };
    }
    if (path === '/api/swe-governance/board') {
      const repo = params.get('repo') ?? '';
      return {
        ok: true,
        status: 200,
        json: async () => ({
          repos: ['KrasForge/Modulo'],
          wip: {},
          packages: savedPackages
            .filter((p) => p.repo === repo)
            .map((p) => ({ package_id: p.id, repo: p.repo, ...p.body })),
          links: savedLinks,
          transitions: [],
          baselines: [],
          raid: savedRaid,
          daci: [],
          postmortems: [],
        }),
      };
    }
    if (path.startsWith('/api/swe-governance/packages/') && init?.method === 'PUT') {
      const id = path.split('/').pop()!;
      const repo = params.get('repo') ?? '';
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
      savedPackages.push({ id, repo, body });
      return { ok: true, status: 200, json: async () => ({ package_id: id, repo, ...body }) };
    }
    if (path.startsWith('/api/swe-governance/links/') && init?.method === 'PUT') {
      const id = path.split('/').pop()!;
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
      savedLinks.push({ id, body });
      return { ok: true, status: 200, json: async () => ({ link_id: id, ...body }) };
    }
    if (path.startsWith('/api/swe-governance/registers/raid/') && init?.method === 'PUT') {
      const id = path.split('/').pop()!;
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
      savedRaid.push({ id, body });
      return { ok: true, status: 200, json: async () => ({ raid_id: id, ...body }) };
    }
    return { ok: false, status: 404, json: async () => ({ code: 'not_found' }) };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Software Engineering Specs View & Plan Tab Sync', () => {
  it('extracts title, repository, headings, summary, and word count from Markdown', () => {
    const meta = extractSpecMeta(
      '# Event Bus v2\n\n**Repository:** `KrasForge/Modulo`\n\nZero-copy IPC routing across local workers.\n\n## Goals\n- Fast\n\n## Non-goals\n- Cloud',
      'event-bus.md',
    );
    expect(meta.title).toBe('Event Bus v2');
    expect(meta.repo).toBe('KrasForge/Modulo');
    expect(meta.headings).toEqual(['Goals', 'Non-goals']);
    expect(meta.words).toBeGreaterThan(10);
  });

  it('parses structured modulo.swe-plan-v1 JSON and deterministic UUIDs cleanly', () => {
    const uuidA = deterministicPlanUuid('proc-plan-1', 'KrasForge/Modulo', 'pkg', 0);
    const uuidB = deterministicPlanUuid('proc-plan-1', 'KrasForge/Modulo', 'pkg', 0);
    const uuidOtherRepo = deterministicPlanUuid('proc-plan-1', 'specs/other', 'pkg', 0);
    expect(uuidA).toBe(uuidB);
    expect(uuidA).not.toBe(uuidOtherRepo);
    expect(uuidA).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const parsed = parseAgentPlanOutput(
      'Summary\n```json\n{"schema":"modulo.swe-plan-v1","packages":[{"wbs_code":"1.1","title":"Build parser","depends_on":[]},{"wbs_code":"1","title":"Parser Epic"}]}\n```',
    );
    expect(parsed.packages.map((p) => p.wbs_code)).toEqual(['1', '1.1']);
  });

  it('imports a Markdown spec, sends structured plan_schema inputs, and materializes completed agent plans into the Plan tab', async () => {
    const user = userEvent.setup();
    const navigateView = vi.fn();
    render(
      <MemoryRouter>
        <SweSpecsView navigateView={navigateView} />
      </MemoryRouter>,
    );
    await settle();
    await act(async () => {
      await refreshTaskRuns();
    });

    const md =
      '# Payment Ledger v2\n\n**Repository:** `KrasForge/Modulo`\n\nDouble-entry settlement ledger.\n\n## Requirements\n- Atomic postings\n';
    const file = new File([md], 'payment-ledger.md', { type: 'text/markdown' });
    if (typeof file.text !== 'function') {
      Object.defineProperty(file, 'text', { value: async () => md });
    }

    const input = screen.getByLabelText('Import Markdown spec file');
    fireEvent.change(input, { target: { files: [file] } });
    await settle();

    expect(await screen.findByDisplayValue('Payment Ledger v2')).toBeInTheDocument();
    expect(screen.getByDisplayValue('KrasForge/Modulo')).toBeInTheDocument();

    const planBtn = await screen.findByRole('button', {
      name: /Let an agent do Create full plan from Payment Ledger v2/i,
    });
    await user.click(planBtn);
    await user.click(await screen.findByRole('button', { name: 'Start agent' }));

    let submittedSpecId = '';
    await waitFor(() => {
      const post = request.mock.calls.find(
        ([url, init]) => url === '/api/praxis/processes' && init?.method === 'POST',
      );
      expect(post).toBeTruthy();
      const [, init] = post!;
      const body = JSON.parse(init.body as string);
      expect(body.inputs.spec).toBe(md);
      expect(body.inputs.target_repo).toBe('KrasForge/Modulo');
      expect(body.inputs.plan_schema).toContain('modulo.swe-plan-v1');
      expect(body.enclave).toBe('internal_eng');
      const key = init.headers['Idempotency-Key'] as string;
      expect(key).toMatch(/^task:spec:/);
      submittedSpecId = key.split(':')[2];
    });

    // Simulate the Praxis planning agent finishing with a modulo.swe-plan-v1 output
    inspectPayload = {
      process_id: 'proc-spec-1',
      attempt_id: 'a-1',
      state: 'completed',
      parent_id: null,
      children: [],
      spec: { objective: 'Create full plan', executor: 'harness' },
      blocking_reason: null,
      result: {
        outcome: {
          stdout: [
            '```json',
            JSON.stringify({
              schema: 'modulo.swe-plan-v1',
              release_slice: 'v2.0',
              packages: [
                { wbs_code: '1', title: 'Ledger Core', pbs_component_ref: 'src/ledger', story_backbone_step: 'Core' },
                {
                  wbs_code: '1.1',
                  title: 'Add double-entry posting table',
                  pbs_component_ref: 'src/ledger/schema.sql',
                  story_backbone_step: 'Core',
                  acceptance_ears: [{ id: 'REQ-001', text: 'WHEN a posting commits, the system SHALL balance debits and credits.' }],
                },
                {
                  wbs_code: '1.2',
                  title: 'Add settlement reconciliation job',
                  pbs_component_ref: 'src/ledger/reconcile.ts',
                  story_backbone_step: 'Reconciliation',
                  depends_on: ['1.1'],
                  acceptance_ears: [{ id: 'REQ-002', text: 'WHEN reconciliation runs, the system SHALL flag unmatched entries.' }],
                },
              ],
              risks: [
                {
                  raid_kind: 'risk',
                  title: 'Hot account lock contention',
                  likelihood_1_5: 3,
                  impact_1_5: 4,
                  mitigation_or_test: 'Shard hot settlement accounts.',
                },
              ],
            }),
            '```',
          ].join('\n'),
        },
      },
      summary: {
        state: 'completed',
        executor: 'harness',
        finished: true,
        execution: { status: 'ok', reason: null },
        verification: { available: false, approved: null },
        publishable: false,
      },
      controls: {},
    };
    processesList = [
      {
        processId: 'proc-spec-1',
        objective: 'Create full plan',
        executor: 'harness',
        publishRequested: false,
        createdAt: new Date().toISOString(),
        task: `spec:${submittedSpecId}`,
        active: false,
      },
    ];

    await act(async () => {
      await refreshTaskRuns();
    });
    await settle();

    await waitFor(() => {
      expect(savedPackages).toHaveLength(3);
      expect(savedLinks).toHaveLength(1);
      expect(savedRaid).toHaveLength(1);
    });
    expect(savedPackages.map((p) => [p.repo, p.body.wbs_code, p.body.title])).toEqual([
      ['KrasForge/Modulo', '1', 'Ledger Core'],
      ['KrasForge/Modulo', '1.1', 'Add double-entry posting table'],
      ['KrasForge/Modulo', '1.2', 'Add settlement reconciliation job'],
    ]);
    expect(savedPackages[1].body.parent_id).toBe(savedPackages[0].id);

    const openPlanBtn = await screen.findByRole('button', { name: /Open in Plan \(3\)/i });
    await user.click(openPlanBtn);
    expect(navigateView).toHaveBeenCalledWith('swe-scope');
  });
});
