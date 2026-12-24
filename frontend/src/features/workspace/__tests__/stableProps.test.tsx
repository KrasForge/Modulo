import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CoreNote } from '@modulo/core';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { useWorkspaceIndex } from '../useWorkspaceIndex';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
afterEach(() => vi.restoreAllMocks());

const notes: CoreNote[] = [{ id: 7, title: 'One', content: '', tags: [] }];

/** Lists that go to the frames of the plugins are copied and drawn again whenever they are new. */
describe('the search index', () => {
  it('stays the same list while nothing in it changes', async () => {
    memory.current = createMemoryWorkspace();
    const seen = new Set<unknown>();
    const { result, rerender } = renderHook(({ list }) => { const index = useWorkspaceIndex(list); seen.add(index); return index; }, { initialProps: { list: notes } });
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    await waitFor(() => expect(result.current.map((one) => one.uid)).toEqual(['core:notes:7']));
    rerender({ list: notes });
    expect(seen.size).toBe(1);
    rerender({ list: [...notes, { id: 8, title: 'Two', content: '', tags: [] }] });
    expect(result.current).toHaveLength(2);
  });
});
