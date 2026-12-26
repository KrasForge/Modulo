import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Circle } from 'lucide-react';
import { hubTabs, viewSectionLabel } from '../modes';
import { TAB_GROUPS, withTabGroups } from '../tabGroups';
import type { ViewContribution, WorkspaceViewProps } from '../types';

const view = (id: string, order: number, mode: string): ViewContribution => ({ id, label: id, icon: Circle, order, mode, component: () => <p>{`content of ${id}`}</p> });

describe('tab groups', () => {
  it('folds installed members into one tab that renders the member the route names', async () => {
    const views = withTabGroups([
      view('ttrpg-campaigns', 20, 'ttrpg'), view('ttrpg-world', 30, 'ttrpg'), view('ttrpg-sessions', 40, 'ttrpg'),
      view('hobby-league', 140, 'hobby-stack-gaming'),
      // A group with one installed member stays a plain tab.
      view('hobby-cooking', 120, 'hobby-stack-visual'),
    ]);
    const tabs = ['work', 'life', 'media', 'knowledge'].flatMap((hub) => hubTabs(views, hub));
    expect(tabs.map((tab) => tab.id)).toEqual(['hobby-league', 'group-ttrpg', 'hobby-cooking']);
    expect(viewSectionLabel(tabs[1])).toBe('Hobby Studio');
    expect(views.find((item) => item.id === 'ttrpg-world')?.parentViewId).toBe('group-ttrpg');

    const navigateView = vi.fn();
    const Group = tabs[1].component;
    const props = { navigateView, currentView: 'ttrpg-world' } as unknown as WorkspaceViewProps;
    const { rerender } = render(<Group {...props} />);
    expect(screen.getByText('content of ttrpg-world')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ttrpg-world' })).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByRole('button', { name: 'ttrpg-sessions' }));
    expect(navigateView).toHaveBeenCalledWith('ttrpg-sessions');
    // On the group's own route the first member opens.
    rerender(<Group {...props} currentView="group-ttrpg" />);
    expect(screen.getByText('content of ttrpg-campaigns')).toBeInTheDocument();
  });

  it('never puts one view in two groups', () => {
    const members = TAB_GROUPS.flatMap((group) => group.members);
    expect(new Set(members).size).toBe(members.length);
  });
});
