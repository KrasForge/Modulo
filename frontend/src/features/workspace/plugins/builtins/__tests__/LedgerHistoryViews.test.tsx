import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceViewProps } from '../../types';
import { listIntakeModesPage } from '../noesisIntakeApi';
import { ProblemBoardView } from '../ProblemBoardView';
import { ExplorationHistoryView } from '../ExplorationHistoryView';

const mock = vi.hoisted(() => ({
  request: vi.fn(),
  preferences: { namespace: 'internal_eng' } as { namespace: string; enclave?: string; lastSessionId?: string },
}));

vi.mock('@/services/authenticatedRequest', () => ({
  authenticatedRequest: mock.request,
}));
vi.mock('../../usePluginState', () => ({
  usePluginState: () => ({
    value: mock.preferences,
    ready: true,
    pending: false,
    error: undefined,
    conflict: undefined,
    set: vi.fn(),
    retry: vi.fn(),
  }),
}));
vi.mock('../../../useLifeCollection', () => ({
  useLifeCollection: () => [{ records: [] }, vi.fn(), true],
}));
vi.mock('../../../useHandoffs', () => ({
  useHandoffs: () => ({ handoffs: [] }),
}));

type CapturedCall = {
  path: string;
  enclaveHeader: string | null;
  tool: string;
  args: Record<string, unknown>;
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function capturedCalls(): CapturedCall[] {
  return mock.request.mock.calls.map(([path, init]) => {
    const reqInit = (init ?? {}) as RequestInit;
    const headers = new Headers(reqInit.headers);
    const parsed = JSON.parse(String(reqInit.body ?? '{}')) as { tool: string; arguments: Record<string, unknown> };
    return {
      path: String(path),
      enclaveHeader: headers.get('X-Modulo-Enclave'),
      tool: parsed.tool,
      args: parsed.arguments,
    };
  });
}

const at = Date.parse('2026-12-01T10:00:00Z');
const problemSession = (id: string, symptom: string, offsetMs = 0) => ({
  session_id: id,
  status: 'active',
  created_at_ms: at + offsetMs,
  updated_at_ms: at + offsetMs,
  inputs: { symptom, environment: 'prod' },
  data: { problem_trail: [] },
});
const explorationSession = (id: string, intent: string, offsetMs = 0) => ({
  session_id: id,
  mode: 'Exploration',
  status: 'completed',
  duration_minutes: 30,
  created_at_ms: at + offsetMs,
  updated_at_ms: at + offsetMs,
  inputs: { intent },
  data: { trail: [] },
});

const navigateView = vi.fn();

describe('ledger-history-views cursor pagination and enclave scoping', () => {
  beforeEach(() => {
    mock.request.mockReset();
    navigateView.mockReset();
    mock.preferences = { namespace: 'personal_vault' };
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  });

  // ledger-history-views/REQ-037
  it('listIntakeModesPage queries list_intake_modes scoped to active enclave with cursor pagination', async () => {
    mock.request.mockResolvedValueOnce(jsonResponse({
      sessions: [explorationSession('s1', 'First')],
      next_cursor: 'cur-2',
      access_degraded: true,
    }));

    const page1 = await listIntakeModesPage({
      enclave: ' PERSONAL_VAULT ',
      mode: 'Exploration',
      limit: 50,
    });
    expect(page1.enclave).toBe('personal_vault');
    expect(page1.nextCursor).toBe('cur-2');
    expect(page1.accessDegraded).toBe(true);

    mock.request.mockResolvedValueOnce(jsonResponse({
      sessions: [explorationSession('s2', 'Second')],
      nextCursor: 'cur-3',
    }));
    const page2 = await listIntakeModesPage({
      enclave: 'personal_vault',
      mode: 'Exploration',
      limit: 50,
      cursor: 'cur-2',
    });
    expect(page2.nextCursor).toBe('cur-3');

    const calls = capturedCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      path: '/api/integrations/noesis/intake/call',
      enclaveHeader: 'personal_vault',
      tool: 'list_intake_modes',
      args: { namespace: 'personal_vault', mode: 'Exploration', limit: 50 },
    });
    expect(calls[0].args).not.toHaveProperty('offset');
    expect(calls[1].args).toEqual({
      namespace: 'personal_vault',
      mode: 'Exploration',
      limit: 50,
      cursor: 'cur-2',
    });
    expect(calls[1].args).not.toHaveProperty('offset');
  });

  // ledger-history-views/REQ-037
  it('listIntakeModesPage fails closed on invalid enclave, cursor, or limit', async () => {
    await expect(listIntakeModesPage({ enclave: 'evil_enclave' })).rejects.toThrow(/Invalid intake enclave/);
    await expect(listIntakeModesPage({ enclave: 'internal_eng', cursor: '   ' })).rejects.toThrow(/cursor/i);
    await expect(listIntakeModesPage({ enclave: 'internal_eng', limit: 0 })).rejects.toThrow(/limit/i);
    await expect(listIntakeModesPage({ enclave: 'internal_eng', limit: 101 })).rejects.toThrow(/limit/i);
    expect(mock.request).not.toHaveBeenCalled();
  });

  // ledger-history-views/REQ-037
  it('ProblemBoardView opens and paginates list_intake_modes scoped to active enclave using cursors', async () => {
    mock.preferences = { namespace: 'engagement_airgap', enclave: 'engagement_airgap' };
    mock.request
      .mockResolvedValueOnce(jsonResponse({
        sessions: [problemSession('p1', 'Cache stampede', 2000)],
        next_cursor: 'pb-cur-2',
        access_degraded: true,
      }))
      .mockResolvedValueOnce(jsonResponse({
        sessions: [
          problemSession('p1', 'Cache stampede', 2000),
          problemSession('p2', 'Retry storm', 1000),
        ],
        next_cursor: null,
      }));

    render(<MemoryRouter><ProblemBoardView /></MemoryRouter>);
    expect(await screen.findByText('Cache stampede')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('engagement_airgap');

    const loadMore = screen.getByRole('button', { name: 'Load more' });
    fireEvent.click(loadMore);

    expect(await screen.findByText('Retry storm')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

    const calls = capturedCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0].enclaveHeader).toBe('engagement_airgap');
    expect(calls[0].tool).toBe('list_intake_modes');
    expect(calls[0].args).toEqual({ namespace: 'engagement_airgap', mode: 'Problem-Solving', limit: 100 });
    expect(calls[0].args).not.toHaveProperty('offset');
    expect(calls[1].enclaveHeader).toBe('engagement_airgap');
    expect(calls[1].args).toEqual({
      namespace: 'engagement_airgap',
      mode: 'Problem-Solving',
      limit: 100,
      cursor: 'pb-cur-2',
    });
    expect(calls[1].args).not.toHaveProperty('offset');
  });

  // ledger-history-views/REQ-037
  it('ProblemBoardView halts pagination on a repeated cursor loop', async () => {
    mock.preferences = { namespace: 'pdk_nda_airgap' };
    mock.request
      .mockResolvedValueOnce(jsonResponse({
        sessions: [problemSession('p1', 'Timing closure')],
        next_cursor: 'loop-cursor',
      }))
      .mockResolvedValueOnce(jsonResponse({
        sessions: [problemSession('p2', 'Clock skew')],
        next_cursor: 'loop-cursor',
      }));

    render(<MemoryRouter><ProblemBoardView /></MemoryRouter>);
    expect(await screen.findByText('Timing closure')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Clock skew')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(/cursor repeated/i);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(mock.request).toHaveBeenCalledTimes(2);
  });

  // ledger-history-views/REQ-037
  it('ExplorationHistoryView opens and paginates with cursors, resets on enclave switch, and retries transient failures', async () => {
    mock.preferences = { namespace: 'research' };
    mock.request
      .mockResolvedValueOnce(jsonResponse({
        sessions: [explorationSession('e1', 'How do WAL checkpoints work?', 2000)],
        next_cursor: 'ex-cur-2',
      }))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'TEMPORARY_FAILURE', message: 'Upstream busy' } }, 503))
      .mockResolvedValueOnce(jsonResponse({
        sessions: [explorationSession('e2', 'Why use cursor pagination?', 1000)],
        next_cursor: null,
      }))
      .mockResolvedValueOnce(jsonResponse({
        sessions: [explorationSession('e3', 'Personal vault note', 3000)],
        next_cursor: null,
      }));

    const view = render(
      <MemoryRouter initialEntries={['/app/exploration-history']}>
        <ExplorationHistoryView {...({ navigateView } as unknown as WorkspaceViewProps)} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('How do WAL checkpoints work?')).toBeInTheDocument();

    // First pagination attempt fails transiently; cursor must remain retryable.
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Upstream busy');

    // Retry succeeds with the exact same cursor.
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Why use cursor pagination?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

    // Switching active enclave clears previous enclave sessions and re-queries from scratch.
    mock.preferences = { namespace: 'personal_vault', enclave: 'personal_vault' };
    view.rerender(
      <MemoryRouter initialEntries={['/app/exploration-history']}>
        <ExplorationHistoryView {...({ navigateView } as unknown as WorkspaceViewProps)} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Personal vault note')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('How do WAL checkpoints work?')).not.toBeInTheDocument();
    });

    const calls = capturedCalls();
    expect(calls).toHaveLength(4);
    expect(calls[0]).toEqual({
      path: '/api/integrations/noesis/intake/call',
      enclaveHeader: 'internal_eng',
      tool: 'list_intake_modes',
      args: { namespace: 'internal_eng', mode: 'Exploration', limit: 100 },
    });
    expect(calls[0].args).not.toHaveProperty('offset');
    expect(calls[1].args).toEqual({
      namespace: 'internal_eng',
      mode: 'Exploration',
      limit: 100,
      cursor: 'ex-cur-2',
    });
    expect(calls[2].args).toEqual({
      namespace: 'internal_eng',
      mode: 'Exploration',
      limit: 100,
      cursor: 'ex-cur-2',
    });
    expect(calls[3]).toEqual({
      path: '/api/integrations/noesis/intake/call',
      enclaveHeader: 'personal_vault',
      tool: 'list_intake_modes',
      args: { namespace: 'personal_vault', mode: 'Exploration', limit: 100 },
    });
  });

  // ledger-history-views/REQ-037
  it('ExplorationHistoryView fails closed when explicit enclave is invalid', async () => {
    mock.preferences = { namespace: 'research', enclave: 'unauthorized_enclave' };
    render(
      <MemoryRouter initialEntries={['/app/exploration-history']}>
        <ExplorationHistoryView {...({ navigateView } as unknown as WorkspaceViewProps)} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid intake enclave/);
    expect(mock.request).not.toHaveBeenCalled();
  });
});
