import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { ParaTasksView } from '../ParaTasksView';
import { parsePara, type ParaData } from '../../../features/workspace/para';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../../../features/workspace/plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));

const settle = () => act(async () => {
  await memory.current.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
const writePara = (data: ParaData) => memory.current.seed('para', 'data', data, 'modulo.workspace.para');

beforeEach(() => {
  localStorage.clear();
  memory.current = createMemoryWorkspace();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('filters PARA tasks via the compact tag Combobox and scopes status counts to the tag', async () => {
  writePara(parsePara({
    tasks: [
      { id: 'desktop', title: 'Desktop action', status: 'Next', priority: 'P2', energy: 'Medium', tags: ['device:desktop'] },
      { id: 'pi', title: 'Pi action', status: 'Next', priority: 'P2', energy: 'Medium', tags: ['device:pi5'] },
      { id: 'both', title: 'Shared action', status: 'Next', priority: 'P2', energy: 'Medium', tags: ['device:desktop', 'device:pi5', 'ops', 'infra'] },
    ],
  }));
  const user = userEvent.setup();
  render(<ParaTasksView />);
  await settle();

  expect(screen.getByText('Desktop action')).toBeInTheDocument();
  expect(screen.getByText('Pi action')).toBeInTheDocument();
  expect(screen.getByText('Shared action')).toBeInTheDocument();
  // Overflow tags collapse into a +N pill instead of flooding the row
  expect(screen.getByText('+2')).toBeInTheDocument();

  await user.click(screen.getByRole('combobox', { name: 'Filter by tag' }));
  await user.click(await screen.findByRole('option', { name: 'Pi 5 (2)' }));

  expect(screen.queryByText('Desktop action')).not.toBeInTheDocument();
  expect(screen.getByText('Pi action')).toBeInTheDocument();
  expect(screen.getByText('Shared action')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Filter tasks' })).getByRole('button', { name: 'Open 2' })).toBeInTheDocument();
});

it('supports inline quick-add and persists task completion back to the server-backed workspace record', async () => {
  writePara(parsePara({
    tasks: [
      { id: 'desktop', title: 'Desktop action', status: 'Next', priority: 'P2', energy: 'Medium', tags: ['device:desktop'] },
    ],
  }));
  const user = userEvent.setup();
  render(<ParaTasksView />);
  await settle();

  await user.type(screen.getByLabelText('Quick add task'), 'Ship clean tasks UI{enter}');
  await settle();
  expect(screen.getByText('Ship clean tasks UI')).toBeInTheDocument();

  await user.click(screen.getByRole('checkbox', { name: 'Complete Desktop action' }));
  await settle();

  const saved = parsePara(memory.current.value('para', 'data')).tasks;
  expect(saved.find((t) => t.id === 'desktop')).toMatchObject({
    id: 'desktop',
    status: 'Done',
    tags: ['device:desktop'],
  });
  expect(saved.some((t) => t.title === 'Ship clean tasks UI')).toBe(true);
});
