import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryWorkspace } from '../../../../__tests__/helpers/memoryWorkspaceState';
import { refreshTaskRuns } from '../../../praxis/taskRuns';
import { SweSpecsView } from '../SweSpecsView';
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

beforeEach(() => {
  memory.current = createMemoryWorkspace();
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
  request.mockImplementation(async (url: string, init?: { method?: string }) => {
    const path = url.split('?')[0];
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
      return { ok: true, status: 200, json: async () => ({ processes: [] }) };
    }
    if (path === '/api/swe-governance/board') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          repos: ['KrasForge/Modulo'],
          wip: {},
          packages: [],
          links: [],
          transitions: [],
          baselines: [],
          raid: [],
          daci: [],
          postmortems: [],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({ code: 'not_found' }) };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Software Engineering Specs View', () => {
  it('extracts title, headings, summary, and word count from Markdown', () => {
    const meta = extractSpecMeta(
      '# Event Bus v2\n\nZero-copy IPC routing across local workers.\n\n## Goals\n- Fast\n\n## Non-goals\n- Cloud',
      'event-bus.md',
    );
    expect(meta.title).toBe('Event Bus v2');
    expect(meta.summary).toContain('Zero-copy IPC routing');
    expect(meta.headings).toEqual(['Goals', 'Non-goals']);
    expect(meta.words).toBeGreaterThan(10);
  });

  it('imports a Markdown spec and sends an agent via TaskAgentButton with the full spec input', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SweSpecsView />
      </MemoryRouter>,
    );
    await settle();
    await act(async () => {
      await refreshTaskRuns();
    });

    const md = '# Payment Ledger v2\n\nDouble-entry settlement ledger.\n\n## Requirements\n- Atomic postings\n';
    const file = new File([md], 'payment-ledger.md', { type: 'text/markdown' });
    // JSDOM File.prototype.text polyfill safeguard
    if (typeof file.text !== 'function') {
      Object.defineProperty(file, 'text', { value: async () => md });
    }

    const input = screen.getByLabelText('Import Markdown spec file');
    fireEvent.change(input, { target: { files: [file] } });
    await settle();

    expect(await screen.findByDisplayValue('Payment Ledger v2')).toBeInTheDocument();
    expect(screen.getByText('Double-entry settlement ledger.')).toBeInTheDocument();

    // Click the header "Create plan" TaskAgentButton and start the agent
    const planBtn = await screen.findByRole('button', {
      name: /Let an agent do Create full plan from Payment Ledger v2/i,
    });
    await user.click(planBtn);
    await user.click(await screen.findByRole('button', { name: 'Start agent' }));

    await waitFor(() => {
      const post = request.mock.calls.find(
        ([url, init]) => url === '/api/praxis/processes' && init?.method === 'POST',
      );
      expect(post).toBeTruthy();
      const [, init] = post!;
      const body = JSON.parse(init.body as string);
      expect(body.inputs.spec).toBe(md);
      expect(body.enclave).toBe('internal_eng');
      expect(init.headers['Idempotency-Key']).toMatch(/^task:spec:/);
    });
  });
});
