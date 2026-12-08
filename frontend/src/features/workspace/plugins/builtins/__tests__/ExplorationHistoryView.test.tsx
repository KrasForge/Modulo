import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceViewProps } from '../../types';
import { movedViewPath } from '../../../movedViews';
import type { ExplorationSession } from '../explorationTrail';
import { ExplorationHistoryView } from '../ExplorationHistoryView';

const at = Date.parse('2026-12-01T10:00:00Z');
const visit = (id: string, title: string, extra = {}) => ({ source_id: id, url: `https://example.org/${id}`, title, version: 1, saved: false, visit_id: `v:${id}`, visited_at_ms: at, ...extra });
const follow = { s: { decision: 'follow', anchor: { kind: 'x', id: 'x', version: 1 }, candidate: { kind: 'x', id: 'y', version: 1 }, shared_terms: ['cities'] } };
const sessions: ExplorationSession[] = [
  { session_id: 'heat', mode: 'Exploration', status: 'completed', duration_minutes: 60, created_at_ms: at, updated_at_ms: at, inputs: { intent: 'Why are cities hot?' }, data: { trail: [visit('a', 'Albedo'), visit('b', 'Heat islands', { saved: true })], suggestion_actions: follow } },
  { session_id: 'trees', mode: 'Exploration', status: 'paused', duration_minutes: 90, created_at_ms: at, updated_at_ms: at, inputs: { intent: 'Do street trees help?' }, data: { trail: [visit('b', 'Heat islands')], suggestion_actions: follow } },
];
vi.mock('../useExplorationHistory', () => {
  const outcomeOf = () => undefined; const marks = new Set<string>(); const reload = () => undefined;
  return {
    useIntakeNamespace: () => ({ namespace: 'research', ready: true, lastSessionId: undefined }),
    useExplorationSessions: () => ({ sessions, error: '', reload }), usePageOutcomes: () => outcomeOf, useDeadEnds: () => ({ marks }),
  };
});

const navigateView = vi.fn();
const Where = () => <output data-testid="search">{useLocation().search}</output>;
const open = (path = '/app/exploration-history') => render(<MemoryRouter initialEntries={[path]}><ExplorationHistoryView {...({ navigateView } as unknown as WorkspaceViewProps)} /><Where /></MemoryRouter>);
const card = (name: RegExp) => screen.queryByRole('button', { name, expanded: false }) ?? screen.queryByRole('button', { name, expanded: true });

describe('Exploration history', () => {
  beforeEach(() => { navigateView.mockClear(); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });

  it('lists sessions with recurring themes, and opens one', () => {
    open();
    expect(screen.getByText('2 explorations · 2 pages · 1 reached more than once')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Recurring themes' })).getByRole('button', { name: /cities/ }));
    expect(navigateView).toHaveBeenCalledTimes(1);
    fireEvent.click(card(/Why are cities hot/)!);
    expect(screen.getByRole('link', { name: 'Albedo' })).toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('?session=heat');
  });

  it('goes from a session to the map and back, keeping the filters', async () => {
    open('/app/exploration-history?session=heat');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search history' }), { target: { value: 'hot' } });
    expect(card(/street trees/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show on the map' }));
    const map = await screen.findByRole('img', { name: 'Map of your explorations' });
    expect(map.querySelectorAll('[data-node] rect')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    expect(card(/Why are cities hot/)).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('searchbox', { name: 'Search history' })).toHaveValue('hot');
  });

  it('hides outcomes and offers to clear filters that match nothing', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /^Visited/ }));
    expect(card(/Why are cities hot/)).not.toBeNull();
    expect(card(/street trees/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Saved/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(card(/street trees/)).not.toBeNull();
  });
});

describe('merged views', () => {
  it('sends old links to the same content', () => {
    expect(movedViewPath('exploration-log', '?session=a%20b')).toBe('exploration-history?session=a+b');
    expect(movedViewPath('exploration-map', '')).toBe('exploration-history?view=map');
    expect(movedViewPath('exploration-history', '?view=map')).toBeNull();
    expect(movedViewPath('toString', '')).toBeNull();
    expect(movedViewPath(undefined, '')).toBeNull();
  });
});
