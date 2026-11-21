import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { caldav, records, persist } = vi.hoisted(() => ({
  caldav: { saveInstance: vi.fn(), save: vi.fn() },
  records: { current: [] as Array<{ id: string; title: string; values: Record<string, string> }> },
  persist: vi.fn(),
}));
vi.mock('@/platform', () => ({ caldavServer: caldav }));
vi.mock('../useLifeCollection', () => ({ useLifeCollection: () => [{ records: records.current }, persist] }));
vi.mock('../useWorkspaceStore', () => ({ useServerWorkspaceStore: () => [{ caldavBlocksCalendar: 'http://radicale.zt/ik/blocks/' }, vi.fn()] }));

import { useDayBlockEditor } from '../dayBlockEditor';
import { dailyTemplate } from '../planner';
import type { WorkspaceData } from '../useCoreWorkspace';

function workspace(body = dailyTemplate('2026-11-24')) {
  const note = { id: 7, title: '2026-11-24', content: body, markdownContent: body };
  const updateNote = vi.fn(async (_id: number, update: { markdownContent: string }) => { note.markdownContent = update.markdownContent; return note; });
  const data = { notes: [note], createNote: vi.fn(), updateNote } as unknown as WorkspaceData;
  return { data, note, updateNote };
}
const occurrence = (title: string, start: string, end: string, extra: Record<string, string> = {}) => ({
  id: `${title}-1`, title, values: {
    remoteId: `${title}|x`, href: `http://radicale.zt/ik/blocks/${title}.ics`, etag: '"e1"', calendarUrl: 'http://radicale.zt/ik/blocks/',
    calendarName: '01 Time Blocks', startsAt: `2026-11-24T${start}:00+01:00`, endsAt: `2026-11-24T${end}:00+01:00`, recurring: 'true',
    recurrenceId: `2026-11-24T${start}:00+01:00`, writable: 'true', description: '', ...extra,
  },
});

describe('useDayBlockEditor', () => {
  beforeEach(() => {
    caldav.saveInstance.mockReset().mockResolvedValue({ href: 'h', uid: 'u', etag: '"e2"', mode: 'created' });
    caldav.save.mockReset().mockResolvedValue({ href: 'h', uid: 'u', etag: '"e2"' });
    persist.mockReset();
    records.current = [occurrence('Morning', '07:00', '09:00'), occurrence('Reset', '13:45', '14:30')];
  });

  it('takes a day’s times from the calendar, falling back to the defaults', () => {
    const { data } = workspace();
    const { result } = renderHook(() => useDayBlockEditor(data, '2026-11-24'));
    expect(result.current.times['morning-prime']).toEqual({ start: '07:00', end: '09:00' });
    expect(result.current.times['deep-work-a']).toEqual({ start: '08:45', end: '11:45' });
    expect(Object.keys(result.current.occurrences).sort()).toEqual(['morning-prime', 'reset']);
  });

  it('adds an item to the day’s note and to that day’s block in the calendar', async () => {
    const { data, note } = workspace();
    const { result } = renderHook(() => useDayBlockEditor(data, '2026-11-24'));
    await act(() => result.current.setItems('morning-prime', [{ text: 'Gym', done: false }]));
    expect(note.markdownContent).toContain('### Block 2: Morning Prime (07:00–09:00)\n_');
    expect(note.markdownContent).toMatch(/Morning Prime[^#]*- \[ \] Gym/);
    expect(caldav.saveInstance).toHaveBeenCalledWith(expect.objectContaining({
      href: 'http://radicale.zt/ik/blocks/Morning.ics', etag: '"e1"', recurrenceId: '2026-11-24T07:00:00+01:00', description: '[ ] Gym',
    }));
    // The new ETag is applied to every occurrence of the series.
    const updated = persist.mock.calls[0][0]({ records: records.current });
    expect(updated.records[0].values.etag).toBe('"e2"');
    expect(updated.records[0].values.description).toBe('[ ] Gym');
  });

  it('changes one day’s time in the note and the calendar', async () => {
    const { data, note } = workspace();
    const { result } = renderHook(() => useDayBlockEditor(data, '2026-11-24'));
    await act(() => result.current.setTime('reset', '14:00', '15:00'));
    expect(note.markdownContent).toContain('### Block 5: Reset (14:00–15:00)');
    expect(caldav.saveInstance).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceId: '2026-11-24T13:45:00+01:00', startsAt: '2026-11-24T14:00', endsAt: '2026-11-24T15:00',
    }));
  });

  it('keeps blocks without a calendar occurrence in the note only', async () => {
    const { data, note } = workspace();
    const { result } = renderHook(() => useDayBlockEditor(data, '2026-11-24'));
    await act(() => result.current.setTime('sleep', '23:30', '06:30'));
    expect(note.markdownContent).toContain('### Block 1: Sleep (23:30–06:30)');
    expect(caldav.saveInstance).not.toHaveBeenCalled();
    expect(caldav.save).not.toHaveBeenCalled();
  });

  it('rolls an end past midnight over to the next day', async () => {
    records.current = [occurrence('Wind-down', '20:30', '23:00')];
    const { data } = workspace();
    const { result } = renderHook(() => useDayBlockEditor(data, '2026-11-24'));
    await act(() => result.current.setTime('wind-down', '21:00', '00:15'));
    expect(caldav.saveInstance).toHaveBeenCalledWith(expect.objectContaining({ startsAt: '2026-11-24T21:00', endsAt: '2026-11-25T00:15' }));
  });

  it('reports calendar errors without losing the note change', async () => {
    caldav.saveInstance.mockRejectedValue(new Error('The event changed in the calendar since the last sync.'));
    const onError = vi.fn();
    const { data, note } = workspace();
    const { result } = renderHook(() => useDayBlockEditor(data, '2026-11-24', onError));
    await act(() => result.current.setItems('reset', [{ text: 'Walk', done: true }]));
    expect(note.markdownContent).toMatch(/Reset[^#]*- \[x\] Walk/);
    expect(onError).toHaveBeenCalledWith('The event changed in the calendar since the last sync.');
  });
});
