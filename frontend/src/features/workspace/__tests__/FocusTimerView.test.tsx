import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { EMPTY_PARA, parsePara, type ParaData } from '../para';
import { FocusTimerView } from '../FocusTimerView';
import type { WorkspaceViewProps } from '../plugins/types';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));

const settle = () => act(async () => {
  await memory.current.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

const readPara = (): ParaData => parsePara(memory.current.value('para', 'data') ?? EMPTY_PARA);

const baseProps = (): WorkspaceViewProps => ({
  data: { notes: [], links: [], tags: [] } as unknown as WorkspaceViewProps['data'],
  selectedId: null,
  setSelectedId: vi.fn(),
  editMode: false,
  setEditMode: vi.fn(),
  searchQuery: '',
  setSearchQuery: vi.fn(),
  onNewNote: vi.fn(),
  onOpenNote: vi.fn(),
  graphLinks: [],
  navigateView: vi.fn(),
  currentView: 'focus',
  contributions: {} as WorkspaceViewProps['contributions'],
});

describe('FocusTimerView task integration', () => {
  beforeEach(() => {
    localStorage.clear();
    memory.current = createMemoryWorkspace();
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('pre-selects a task from ?task= and marks it done from the focus stage', async () => {
    memory.current.seed('para', 'data', parsePara({
      projects: [{ id: 'proj-1', name: 'Kernel v2', status: 'Active' }],
      tasks: [
        { id: 'task-1', title: 'Write verifier proofs', status: 'Next', priority: 'P1', projectId: 'proj-1' },
        { id: 'task-2', title: 'Review benchmarks', status: 'Next', priority: 'P2' },
      ],
    }), 'modulo.workspace.para');

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/app/focus?task=task-1']}>
        <FocusTimerView {...baseProps()} />
      </MemoryRouter>,
    );
    await settle();

    expect(screen.getAllByText('Write verifier proofs').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Kernel v2').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: /Complete/ }));
    await settle();

    expect(readPara().tasks.find((t) => t.id === 'task-1')?.status).toBe('Done');
  });
});
