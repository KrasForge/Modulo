import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HobbyStackView } from '../../../packs/hobbies/HobbyStackView';
import { emptyHobbyData, mergeDocumentedHobbyStack } from '../hobbies';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Hobby stack view', () => {
  it('groups lanes by stack, or by status on request', async () => {
    memory.current.seed('hobbies', 'data', mergeDocumentedHobbyStack(emptyHobbyData()), 'modulo.workspace.hobbies');
    const user = userEvent.setup();
    render(<HobbyStackView />);
    await settle();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent?.replace(/\d+$/, ''));
    expect(headings.slice(0, 2)).toEqual(['Deep-Tech & Systems', 'Audio & Music']);
    expect(headings).toContain('Repertory Cinema & Essay');
    await user.click(screen.getByRole('button', { name: 'By status' }));
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent?.replace(/\d+$/, ''))).toEqual(['Active', 'Trial']);
  });
});
