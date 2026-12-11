import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DailyBriefingView from '../DailyBriefingView';
import { excerpt, groupBy, storyTopic } from '../triage';
import type { WorkspaceViewProps } from '../../plugins/types';
import type { Signal, Story } from '../model';

const { records, signals, flow } = vi.hoisted(() => ({ records: {} as Record<string, { reviewed: Record<string, string> }>, signals: [] as Signal[], flow: { ready: true, send: vi.fn(), readLater: vi.fn(), flow: { handoffs: [] as unknown[] } } }));
vi.mock('../../workspaceTools/shared', async importOriginal => ({ ...await importOriginal<object>(), useToolStore: (id: string, initial: unknown, validate: (value: unknown) => unknown) => {
  const [, refresh] = useState(0); records[id] ??= initial as { reviewed: Record<string, string> };
  return { value: records[id], ready: true, notice: null, save: async (update: (previous: unknown) => unknown) => { records[id] = validate(update(records[id])) as { reviewed: Record<string, string> }; refresh(value => value + 1); } };
} }));
vi.mock('../../useLifeCollection', () => ({ useLifeCollection: () => [{ version: 1, records: [], occurrenceCompletions: [] }, () => true] }));
vi.mock('../../useFlowSend', () => ({ useFlowSend: () => flow }));
vi.mock('../useAwareness', async importOriginal => ({ ...await importOriginal<object>(), useAwarenessSignals: () => ({ signals, autoArchived: 0, newsletters: { notice: null } }) }));

const feed = (id: string, title: string, extra: Partial<Signal> = {}): Signal => ({ id, source: 'Feeds', title, body: '', url: `https://example.org/${id}`, date: '2026-12-07T08:00:00Z', ingestedAt: '2026-12-07T09:00:00Z', route: 'feeds-reading-inbox', origin: id, tier: '1', ...extra });
const story = (title: string, body = '', topic?: string): Story => ({ key: title, revision: '1', title, signals: [feed(title, title, { body, topic })] });
const reviewed = () => Object.keys(records['daily-briefing'].reviewed).sort();
const props = { navigateView: vi.fn() } as unknown as WorkspaceViewProps;
beforeEach(() => { for (const id of Object.keys(records)) delete records[id]; signals.length = 0; flow.send.mockReset().mockResolvedValue({}); flow.readLater.mockReset(); flow.flow.handoffs = []; });
afterEach(cleanup);

describe('Daily Briefing', () => {
  it('does not comment on a long Exploration queue', () => {
    flow.flow.handoffs = Array.from({ length: 37 }, () => ({ to: 'Exploration', status: 'waiting' }));
    signals.push(feed('a', 'Glacier survey'));
    render(<DailyBriefingView {...props} />);
    expect(screen.getByText('Glacier survey')).toBeTruthy();
    expect(screen.queryByText(/flagged for Exploration already/)).toBeNull();
  });
  it('works through the radar from the keyboard, with undo', async () => {
    signals.push(feed('a', 'Glacier survey', { date: '2026-12-07T08:03:00Z' }), feed('b', 'Tram budget', { date: '2026-12-07T08:02:00Z' }), feed('c', 'Compiler release', { date: '2026-12-07T08:01:00Z' }));
    render(<DailyBriefingView {...props} />);
    fireEvent.keyDown(document.body, { key: 'd' });
    expect(records['daily-briefing'].reviewed).toEqual({});
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(document.activeElement?.textContent).toContain('Glacier survey');
    fireEvent.keyDown(document.activeElement!, { key: 'd' });
    await waitFor(() => expect(screen.queryByText('Glacier survey')).toBeNull());
    expect(document.activeElement?.textContent).toContain('Tram budget');
    fireEvent.keyDown(document.activeElement!, { key: 'z' });
    await waitFor(() => expect(screen.getByText('Glacier survey')).toBeTruthy());
    fireEvent.keyDown(document.activeElement!, { key: 'l' });
    await waitFor(() => expect(reviewed()).toEqual(['https://example.org/b']));
    expect(flow.readLater).toHaveBeenCalledWith(expect.objectContaining({ title: 'Tram budget' }));
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
  it('keeps a story when flagging it fails', async () => {
    signals.push(feed('a', 'Glacier survey')); flow.send.mockRejectedValue(new Error('Offline'));
    render(<DailyBriefingView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Flag for Exploration: Glacier survey' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Offline');
    expect(screen.getByText('Glacier survey')).toBeTruthy();
    expect(reviewed()).toEqual([]);
  });
  it('groups headlines by topic and finishes one topic at a time', async () => {
    signals.push(feed('a', 'Glacier survey', { tier: '2', topic: 'Climate (EN)' }), feed('b', 'Tram budget', { tier: '2', topic: 'Cities' }), feed('c', 'Night buses return', { tier: '2', topic: 'Cities' }));
    render(<DailyBriefingView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Go to headlines (3)' }));
    expect(within(screen.getByRole('region', { name: 'Climate' })).getByText('Glacier survey')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done with 2 from Cities' }));
    await waitFor(() => expect(reviewed()).toEqual(['https://example.org/b', 'https://example.org/c']));
    expect(screen.queryByRole('region', { name: 'Cities' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done: Glacier survey' }));
    expect(await screen.findByText('Done for today')).toBeTruthy();
    expect(screen.getByText('You went through all 3 stories.')).toBeTruthy();
  });
});

describe('briefing helpers', () => {
  it('cuts the closing line feeds add, and nothing else', () => {
    expect(excerpt(story('Synthetic opioids emerge', 'A neighbour stopped by. The post Synthetic opioids emerge appeared first on Example.'))).toBe('A neighbour stopped by.');
    expect(excerpt(story('La gauche ou le déclin', 'Le programme. L’article La gauche ou le décl'))).toBe('Le programme.');
    expect(excerpt(story('Mail', 'The post office closed early.'))).toBe('The post office closed early.');
    expect(excerpt(story('Same', '<p>Same</p>'))).toBe('');
  });
  it('puts stories without a topic last', () => {
    expect(groupBy([story('a'), story('b'), story('c', '', 'Cities')], storyTopic).map(([name, items]) => [name, items.length])).toEqual([['Cities', 1], ['Other', 2]]);
  });
});
