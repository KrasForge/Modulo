import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sync, state } = vi.hoisted(() => ({
  sync: vi.fn(),
  state: { records: [] as unknown[] },
}));
vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform')>()),
  caldavServer: { sync, setCredentials: vi.fn(), save: vi.fn(), remove: vi.fn(), retimeSeries: vi.fn(), saveInstance: vi.fn(), move: vi.fn() },
}));
vi.mock('../useLifeCollection', () => ({
  useLifeCollection: () => [{ records: state.records }, (update: (c: { records: unknown[] }) => { records: unknown[] }) => { state.records = update({ records: state.records }).records; }],
}));
vi.mock('../useWorkspaceStore', () => ({ useServerWorkspaceStore: () => [{ caldavUrl: 'http://radicale.zt/ik/' }, vi.fn()] }));

import { SelfHostedToolView } from '../SelfHostedToolView';
import { CALDAV_SYNC_PLUGIN_ID, selfHostedToolDefinition } from '../selfHostedTools';

const definition = selfHostedToolDefinition(CALDAV_SYNC_PLUGIN_ID)!;

describe('CalDAV agenda layout', () => {
  beforeEach(() => {
    state.records = [];
    sync.mockReset().mockResolvedValue({
      calendars: [{ url: 'http://radicale.zt/ik/a/', name: '01 Time Blocks', color: '#f00', writable: true },
        { url: 'http://radicale.zt/ik/b/', name: '02 Appointments', color: '#00f', writable: true }],
      events: [], from: '2026-11-07', to: '2026-02-19',
    });
  });

  it('shows a calendar selector in both views', () => {
    render(<SelfHostedToolView definition={definition} />);
    expect(screen.getByRole('combobox', { name: 'Calendar' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Day blocks' }));
    expect(screen.getByRole('combobox', { name: 'Day blocks calendar' })).toBeTruthy();
  });

  it('keeps one status line before and after a sync, so nothing above the list moves', async () => {
    const { container } = render(<SelfHostedToolView definition={definition} />);
    const before = container.querySelectorAll('[role="status"]').length;
    const status = screen.getByTestId('caldav-status');
    expect(status.className).toContain('h-9');
    const rowsBefore = status.parentElement!.children.length;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Sync/ })); });
    expect(sync).toHaveBeenCalledWith('http://radicale.zt/ik/', expect.objectContaining({ timezone: expect.any(String) }));
    expect(container.querySelectorAll('[role="status"]').length).toBe(before);
    expect(screen.getByTestId('caldav-status').parentElement!.children.length).toBe(rowsBefore);
    expect(screen.getByTestId('caldav-status').textContent).toContain('0 events from 2 calendars synchronized.');
  });
});
