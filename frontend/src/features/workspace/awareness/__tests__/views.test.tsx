import { useState } from 'react';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import NewsletterInboxView from '../NewsletterInboxView';
import DailyBriefingView from '../DailyBriefingView';
import TopicWatchlistsView from '../TopicWatchlistsView';
import type { WorkspaceViewProps } from '../../plugins/types';
import type { Signal } from '../model';
const { records, signals } = vi.hoisted(() => ({ records: {} as Record<string, any>, signals: [] as Signal[] }));
vi.mock('../../workspaceTools/shared', async importOriginal => ({ ...await importOriginal<object>(), useToolStore: (id: string, initial: unknown, validate: (value: unknown) => unknown) => {
  const [, refresh] = useState(0); records[id] ??= initial;
  return { value: records[id], ready: true, notice: null, save: async (update: any) => { records[id] = validate(typeof update === 'function' ? update(records[id]) : update); refresh(value => value + 1); } };
} }));
vi.mock('../../useLifeCollection', () => ({ useLifeCollection: () => [{ version: 1, records: [], occurrenceCompletions: [] }, () => true] }));
vi.mock('../GmailConnection', () => ({ GmailConnection: () => null }));
vi.mock('../useNewsletterStore', async () => { const shared = await import('../../workspaceTools/shared'); const model = await import('../model'); return { useNewsletterStore: () => shared.useToolStore('newsletter-inbox', model.EMPTY_NEWSLETTERS, model.validateNewsletters) }; });
vi.mock('../useAwareness', async importOriginal => ({ ...await importOriginal<object>(), useAwarenessSignals: () => ({ signals, newsletters: { notice: null } }),
  useAwarenessHistory: () => ({ history: [...signals], newsletters: { notice: null } }) }));
vi.mock('../../FlowControls', () => ({ HandOffMenu: () => null }));
vi.mock('../../useParaStore', () => ({ useParaStore: () => [{ areas: [{ id: 'health', name: 'Health' }] }] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView ??= () => undefined;
const props = { navigateView: vi.fn() } as unknown as WorkspaceViewProps;
beforeEach(() => { for (const id of Object.keys(records)) delete records[id]; signals.length = 0; });
afterEach(cleanup);
describe('Awareness plugin journeys', () => {
  it('captures a pasted newsletter and archives it', async () => {
    render(<NewsletterInboxView />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste newsletter' }));
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Morning issue' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Today in climate research' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add newsletter' }));
    await waitFor(() => expect(screen.getByText('Morning issue')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(records['newsletter-inbox'].items[0].status).toBe('Archived'));
    expect(screen.queryByText('Morning issue')).toBeNull();
  });
  it('dismisses a deduplicated story and can restore it', async () => {
    signals.push({ id: 'f', source: 'Feeds', title: 'One story', body: 'News', url: 'https://example.org/story', date: '2026-09-13', route: 'feeds-reading-inbox', tier: '1', triageReason: 'Slow feed' });
    render(<DailyBriefingView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Done: One story' }));
    await waitFor(() => expect(screen.queryByText('One story')).toBeNull());
    fireEvent.click(screen.getByLabelText('Include reviewed'));
    expect(screen.getByText('One story')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore: One story' }));
    await waitFor(() => expect(Object.keys(records['daily-briefing'].reviewed)).toHaveLength(0));
  });
  it('shows only the latest day of headlines, with earlier days behind a switch; the radar keeps everything', async () => {
    const feed = (id: string, ingestedAt: string, tier: '1' | '2'): Signal => ({ id, source: 'Feeds', title: `Story ${id}`, body: '', url: `https://example.org/${id}`, date: ingestedAt, ingestedAt, route: 'feeds-reading-inbox', tier, triageReason: 'Slow feed' });
    signals.push(feed('radar-old', '2026-11-28T05:09:00Z', '1'), feed('today', '2026-12-02T05:09:00Z', '2'), feed('old', '2026-11-30T05:09:00Z', '2'));
    render(<DailyBriefingView {...props} />);
    expect(screen.getByText('Story radar-old')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Headlines/ }));
    expect(screen.getByText('Story today')).toBeTruthy();
    expect(screen.queryByText('Story old')).toBeNull();
    fireEvent.click(screen.getByLabelText('Earlier days (1)'));
    expect(screen.getByText('Story old')).toBeTruthy();
  });
  it('saves a watchlist linked to an Area and finds matching intake', async () => {
    signals.push({ id: 'f', source: 'Feeds', title: 'Sleep research', body: 'Recovery improves', url: '', date: '', route: 'feeds-reading-inbox' });
    render(<TopicWatchlistsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add watchlist' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Recovery' } });
    fireEvent.change(screen.getByLabelText('Keywords or phrases (comma-separated)'), { target: { value: 'sleep, recovery' } });
    fireEvent.click(screen.getByLabelText('PARA Area'));
    fireEvent.click(screen.getByRole('option', { name: 'Health' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save watchlist' }));
    await waitFor(() => expect(records['topic-watchlists'].items[0]?.areaId).toBe('health'));
    expect(screen.getByRole('heading', { name: 'Sleep research' })).toBeTruthy();
    expect(screen.getAllByText((_, element) => element?.tagName === 'MARK').map((mark) => mark.textContent)).toEqual(['Sleep', 'Recovery']);
  });
  it('previews what the keywords find while they are typed', async () => {
    signals.push({ id: 'a', source: 'Feeds', title: 'Claude gets faster', body: '', url: 'https://example.org/a', date: '', route: 'feeds-reading-inbox' },
      { id: 'b', source: 'Feeds', title: 'Reading Jean-Claude Passeron', body: '', url: 'https://example.org/b', date: '', route: 'feeds-reading-inbox' });
    render(<TopicWatchlistsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add watchlist' }));
    const preview = screen.getByRole('region', { name: 'Preview' });
    fireEvent.change(screen.getByLabelText('Keywords or phrases (comma-separated)'), { target: { value: 'Claude, Gemini' } });
    await waitFor(() => expect(preview.textContent).toContain('2 mentions in 2 items'));
    expect(preview.querySelector('ul')?.textContent).toBe('Claude 2Gemini 0');
    fireEvent.change(screen.getByLabelText('Exclude keywords'), { target: { value: 'Jean-Claude' } });
    await waitFor(() => expect(preview.textContent).toContain('1 mention in 2 items, 1 excluded'));
    expect(preview.textContent).not.toContain('Passeron');
    expect(records['topic-watchlists'].items).toHaveLength(0);
  });
  it('keeps mentions new until marked seen, lists silent topics, and deletes after confirmation', async () => {
    const list = (id: string, name: string, term: string) => ({ id, name, terms: [term], exclude: [], areaId: '', enabled: true });
    records['topic-watchlists'] = { items: [list('a', 'Databases', 'PostgreSQL'), list('b', 'Hardware', 'FPGA')] };
    signals.push({ id: 'f', source: 'Feeds', title: 'PostgreSQL 19 released', body: '', url: 'https://example.org/pg', date: new Date().toISOString(), route: 'feeds-reading-inbox', filed: 'Archived' });
    render(<TopicWatchlistsView {...props} />);
    expect(screen.getByText('1 new mention')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'No mentions' }).closest('section')?.textContent).toContain('Hardware');
    fireEvent.click(screen.getByRole('button', { name: 'Mark all seen' }));
    await waitFor(() => expect(screen.getByText('Nothing new')).toBeTruthy());
    expect(records['topic-watchlists'].seen).toEqual(['https://example.org/pg']);
    fireEvent.click(screen.getByRole('button', { name: 'Hardware' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(records['topic-watchlists'].items).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(records['topic-watchlists'].items.map((item: { id: string }) => item.id)).toEqual(['a']));
    expect(records['topic-watchlists'].seen).toEqual(['https://example.org/pg']);
  });
  it('sorts the briefing into radar, headlines and a per-feed digest, with bulk done and undo', async () => {
    const feed = (id: string, origin: string, extra: Partial<Signal>): Signal => ({ id, source: 'Feeds', title: `Story ${id}`, body: '', url: `https://example.org/${id}`, date: '2026-11-23T08:00:00Z', route: 'feeds-reading-inbox', origin, ...extra });
    signals.push(
      // One event in two feeds, clustered by the server: one radar card with both sources.
      feed('icj1', 'Just Security', { title: 'Gambia v. Myanmar judgment', tier: '1', triageReason: '2 sources', clusterId: 'icj1' }),
      feed('icj2', 'Opinio Juris', { title: 'The ICJ and genocide', tier: '1', triageReason: '2 sources', clusterId: 'icj1', date: '2026-11-23T10:00:00Z' }),
      feed('h1', 'The Diplomat', { title: 'Mongolia rethinks its third neighbor policy', tier: '2' }),
      feed('new', 'Netzpolitik', { title: 'Bundestag debattiert Chatkontrolle' }),
      feed('d1', 'Jungle World', { title: 'Der Star und die Falken', tier: '2', digest: true }), feed('d2', 'Jungle World', { title: 'Kolumne zur Mietpreisbremse', tier: '2', digest: true }),
      feed('d3', 'Nature Materials', { title: 'Nanostructures strengthen titanium alloys', tier: '2', digest: true }),
    );
    render(<DailyBriefingView {...props} />);
    expect(screen.getByText('6 stories left')).toBeTruthy();
    expect(screen.getByText('Gambia v. Myanmar judgment')).toBeTruthy();
    expect(screen.getByText('2 sources')).toBeTruthy();
    expect(screen.queryByText('Mongolia rethinks its third neighbor policy')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Headlines/ }));
    expect(screen.getByText('Mongolia rethinks its third neighbor policy')).toBeTruthy();
    // Not triaged yet (synced by hand since the last pass): a headline.
    expect(screen.getByText('Bundestag debattiert Chatkontrolle')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Digest/ }));
    expect(screen.getByText('Jungle World')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done with 2 from Jungle World' }));
    await waitFor(() => expect(Object.keys(records['daily-briefing'].reviewed).sort()).toEqual(['https://example.org/d1', 'https://example.org/d2']));
    expect(screen.queryByText('Jungle World')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(Object.keys(records['daily-briefing'].reviewed)).toHaveLength(0));
    fireEvent.click(screen.getByRole('button', { name: 'Done with all 3' }));
    await waitFor(() => expect(Object.keys(records['daily-briefing'].reviewed)).toHaveLength(3));
  });
});
