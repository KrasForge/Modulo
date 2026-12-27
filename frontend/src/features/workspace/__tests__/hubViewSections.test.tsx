import { fireEvent, render, screen, within } from '@testing-library/react';
import { BookOpen, Gamepad2, GraduationCap, Music2, Theater, Tv } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { HubView } from '../plugins/HubView';
import { withTabGroups } from '../plugins/tabGroups';
import { ToolPage } from '../workspaceTools/ToolPage';
import type { ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';

vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => ({ preferences: undefined }) }));
vi.mock('../mobile/phoneScreen', () => ({ usePhoneScreen: () => false }));
vi.mock('../FlowCaptureProcessor', () => ({ FlowCaptureProcessor: () => null }));
vi.mock('../AwarenessAutoFlag', () => ({ AwarenessAutoFlag: () => null }));
vi.mock('../DecisionReviewDue', () => ({ DecisionReviewDue: () => null }));
vi.mock('../CitationWatch', () => ({ CitationWatch: () => null }));
vi.mock('../FlowControls', () => ({ IncomingButton: () => null }));
vi.mock('../../knowledge/IntakeSessionPill', () => ({
  IntakeSessionPill: () => <div data-testid="mock-intake-pill">Intake</div>,
}));

const MEDIA = { id: 'media', label: 'Media', icon: BookOpen, order: 30 } as ModeInfo;
const tab = (id: string, label: string, section: string, icon = BookOpen) =>
  ({ id, label, icon, order: 10, mode: 'media', section, component: () => null }) as unknown as ViewContribution;

function renderHub(tabs: ViewContribution[]) {
  render(<HubView mode={MEDIA} tabs={tabs} activeTab={tabs[0]} viewProps={{} as WorkspaceViewProps} onSelectTab={vi.fn()} />);
  return screen.getByRole('tablist', { name: 'Media views' });
}

describe('HubView section headings', () => {
  it('labels single-tab sections once the hub shows headings, so they do not fall under the previous section', () => {
    const nav = renderHub([
      tab('media-movies', 'Movies', 'Watched', Tv),
      tab('media-tv', 'TV series', 'Watched', Tv),
      tab('media-albums', 'Albums', 'Listened', Music2),
      tab('media-songs', 'Songs', 'Listened', Music2),
      tab('media-video-games', 'Video games', 'Played', Gamepad2),
      tab('media-courses', 'Courses', 'Learned', GraduationCap),
      tab('media-live', 'Live performances', 'Live', Theater),
    ]);
    for (const heading of ['Watched', 'Listened', 'Played', 'Learned', 'Live']) {
      expect(within(nav).getByText(heading)).toBeInTheDocument();
    }
  });

  it('shows no headings in a hub where every section has a single tab', () => {
    const nav = renderHub([tab('a', 'Alpha', 'One'), tab('b', 'Beta', 'Two')]);
    expect(within(nav).queryByText('One')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Two')).not.toBeInTheDocument();
  });

  it('nests subsection headings under their section', () => {
    const sub = (id: string, label: string, subsection?: string) =>
      ({ ...tab(id, label, 'Threat Intelligence'), subsection }) as unknown as ViewContribution;
    const nav = renderHub([
      sub('graph', 'Graph'),
      sub('actors', 'Actors', 'Adversaries'),
      sub('campaigns', 'Campaigns', 'Adversaries'),
      sub('identities', 'Identities', 'Observables'),
      tab('albums', 'Albums', 'Listened'),
      tab('songs', 'Songs', 'Listened'),
    ]);
    const text = nav.textContent ?? '';
    expect(within(nav).getAllByText('Threat Intelligence')).toHaveLength(1);
    expect(within(nav).getAllByText('Adversaries')).toHaveLength(1);
    expect(text.indexOf('Threat Intelligence')).toBeLessThan(text.indexOf('Adversaries'));
    expect(text.indexOf('Adversaries')).toBeLessThan(text.indexOf('Actors'));
    expect(text.indexOf('Campaigns')).toBeLessThan(text.indexOf('Observables'));
    expect(text.indexOf('Observables')).toBeLessThan(text.indexOf('Listened'));
  });

  it('hides the lower view list when a multi-part hub sub-tab contains only one view', () => {
    const LIFE = { id: 'life', label: 'Life', icon: BookOpen, order: 6 } as ModeInfo;
    const journal = { id: 'journal-reflection', label: 'Journal', icon: BookOpen, order: 10, mode: 'journal', component: () => null } as unknown as ViewContribution;
    const health = { id: 'health-tracker', label: 'Health', icon: BookOpen, order: 20, mode: 'health', component: () => null } as unknown as ViewContribution;
    render(<HubView mode={LIFE} tabs={[journal, health]} activeTab={journal} viewProps={{} as WorkspaceViewProps} onSelectTab={vi.fn()} />);
    expect(screen.getByRole('navigation', { name: 'Parts of Life' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist', { name: 'Life views' })).not.toBeInTheDocument();
  });

  it('shows no section heading when a flat hub has only one section', () => {
    const nav = renderHub([
      tab('media-library', 'All media', 'Media'),
      tab('media-family-written', 'Written', 'Media'),
      tab('media-family-watched', 'Watched', 'Media'),
    ]);
    expect(within(nav).queryByText('Media')).not.toBeInTheDocument();
    expect(within(nav).getByRole('tab', { name: 'All media' })).toBeInTheDocument();
    expect(within(nav).getByRole('tab', { name: 'Written' })).toBeInTheDocument();
    expect(within(nav).getByRole('tab', { name: 'Watched' })).toBeInTheDocument();
  });

  it('keeps previously opened sections expanded when another section is opened', () => {
    const many = [
      ...Array.from({ length: 7 }, (_, i) => tab(`sec-a-${i}`, `Alpha ${i}`, 'Alpha')),
      ...Array.from({ length: 7 }, (_, i) => tab(`sec-b-${i}`, `Beta ${i}`, 'Beta')),
    ];
    const nav = renderHub(many);
    // Alpha starts open (active tab), Beta starts collapsed when > 12 views.
    expect(within(nav).getByRole('tab', { name: 'Alpha 0' })).toBeInTheDocument();
    expect(within(nav).queryByRole('tab', { name: 'Beta 0' })).not.toBeInTheDocument();
    // Opening Beta must NOT collapse Alpha.
    fireEvent.click(within(nav).getByRole('button', { name: 'Beta' }));
    expect(within(nav).getByRole('tab', { name: 'Alpha 0' })).toBeInTheDocument();
    expect(within(nav).getByRole('tab', { name: 'Beta 0' })).toBeInTheDocument();
    // Collapsing Alpha must NOT collapse Beta.
    fireEvent.click(within(nav).getByRole('button', { name: 'Alpha' }));
    expect(within(nav).queryByRole('tab', { name: 'Alpha 0' })).not.toBeInTheDocument();
    expect(within(nav).getByRole('tab', { name: 'Beta 0' })).toBeInTheDocument();
  });

  it('shows the minimal intake bar only on Intake Mode tabs and hides the stage guide strip', () => {
    const KNOWLEDGE = { id: 'knowledge', label: 'Knowledge', icon: BookOpen, order: 4 } as ModeInfo;
    const notesTab = { id: 'notes', label: 'Notes', icon: BookOpen, order: 10, mode: 'knowledge-tools', component: () => null } as unknown as ViewContribution;
    const intakeTab = { id: 'daily-briefing', label: 'Daily Briefing', icon: BookOpen, order: 1, mode: 'reading-capture', section: 'Awareness', component: () => null } as unknown as ViewContribution;

    const { rerender } = render(
      <HubView mode={KNOWLEDGE} tabs={[notesTab, intakeTab]} activeTab={notesTab} viewProps={{} as WorkspaceViewProps} onSelectTab={vi.fn()} />,
    );
    expect(screen.queryByTestId('mock-intake-pill')).not.toBeInTheDocument();
    expect(screen.queryByText(/Done when:/i)).not.toBeInTheDocument();

    rerender(
      <HubView mode={KNOWLEDGE} tabs={[notesTab, intakeTab]} activeTab={intakeTab} viewProps={{} as WorkspaceViewProps} onSelectTab={vi.fn()} />,
    );
    expect(screen.getByTestId('mock-intake-pill')).toBeInTheDocument();
    expect(screen.queryByText(/Done when:/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Awareness stage')).not.toBeInTheDocument();
  });

  it('hosts grouped intake sub-tabs and intake controls in one bar without duplicate ToolPage headers', () => {
    const KNOWLEDGE = { id: 'knowledge', label: 'Knowledge', icon: BookOpen, order: 4 } as ModeInfo;
    const members = [
      { id: 'information-intake', label: 'Explore', icon: BookOpen, order: 20, mode: 'research', section: 'Exploration', component: () => <ToolPage title="Explore" description="Trail"><p>Body</p></ToolPage> },
      { id: 'exploration-history', label: 'History', icon: BookOpen, order: 21, mode: 'research', section: 'Exploration', component: () => <ToolPage title="History"><p>Past</p></ToolPage> },
    ] as unknown as ViewContribution[];
    const grouped = withTabGroups(members);
    const groupTab = grouped.find((item) => item.id === 'group-exploration-session')!;
    const onSelectTab = vi.fn();

    const { container } = render(
      <HubView
        mode={KNOWLEDGE}
        tabs={[groupTab]}
        activeTab={groupTab}
        viewProps={{ currentView: 'information-intake', navigateView: onSelectTab } as unknown as WorkspaceViewProps}
        onSelectTab={onSelectTab}
      />,
    );

    // Exactly one sub-tab switcher (hosted by HubView, not duplicated by TabGroupSurface)
    expect(screen.getAllByRole('navigation', { name: 'Explore' })).toHaveLength(1);
    expect(screen.getByTestId('mock-intake-pill')).toBeInTheDocument();
    // ToolPage keeps its accessible heading inline instead of adding another pinned <header> bar
    expect(container.querySelectorAll('header')).toHaveLength(0);
    expect(screen.getByText('Body')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(onSelectTab).toHaveBeenCalledWith('exploration-history');
  });

  it('renders Work & Missions with a persistent Workspace tree, Pinned tools, and collapsed More tools catalog', () => {
    localStorage.clear();
    const WORK = { id: 'work', label: 'Work & Missions', icon: BookOpen, order: 3 } as ModeInfo;
    const overview = { id: 'workspaces', label: 'Workspaces', icon: BookOpen, order: 1, mode: 'builtin', component: () => <p>Workspaces</p> } as unknown as ViewContribution;
    const projects = { id: 'project-workspaces', label: 'Project Workspaces', icon: BookOpen, order: 2, mode: 'builtin', component: () => <p>Projects</p> } as unknown as ViewContribution;
    const audit = { id: 'findings', label: 'Finding Tracker', icon: BookOpen, order: 20, mode: 'audit', component: () => <p>Audit Body</p> } as unknown as ViewContribution;
    const studio = { id: 'music-track-lab', label: 'Track Lab', icon: BookOpen, order: 30, mode: 'creative', component: () => <p>Studio Body</p> } as unknown as ViewContribution;
    const runs = { id: 'missions', label: 'Missions', icon: BookOpen, order: 10, mode: 'builtin', component: () => <p>Missions</p> } as unknown as ViewContribution;
    const onSelectTab = vi.fn();
    const resume = vi.fn();
    const contexts = {
      state: {
        active: 1,
        limit: null,
        contexts: [
          {
            slot: 1,
            name: 'Uniswap v4 Audit',
            nextStep: '',
            leftAt: '',
            place: { path: '/app/findings', label: 'Finding Tracker', noteId: null, editMode: false, search: '', scroll: [], focus: null, drafts: [] },
            workspace: {
              id: 'ws-1',
              kit: {
                name: 'security_engagement',
                title: 'Security engagement',
                description: 'Audit',
                workspace_kind: 'engineering' as const,
                default_view: 'findings',
                plugins: ['findings'],
                areas: ['security'],
                missions: ['security-auditor'],
                inbox_queue: 'gates' as const,
                folders: ['Scope', 'Findings'],
              },
            },
          },
        ],
      },
      resume,
    } as never;

    render(
      <HubView
        mode={WORK}
        tabs={[overview, projects, audit, studio, runs]}
        activeTab={overview}
        viewProps={{} as WorkspaceViewProps}
        contexts={contexts}
        onSelectTab={onSelectTab}
      />,
    );

    // No top Parts sub-tab block; persistent sidebar stays visible
    expect(screen.queryByRole('navigation', { name: 'Parts of Work & Missions' })).not.toBeInTheDocument();
    const nav = screen.getByRole('tablist', { name: 'Work & Missions views' });
    expect(within(nav).getByRole('tab', { name: 'Workspaces' })).toBeInTheDocument();
    expect(within(nav).getByRole('tab', { name: 'Project Workspaces' })).toBeInTheDocument();

    // Workspace-first tree shows the active kit workspace with its resolved tool & mission
    expect(within(nav).getByText('Uniswap v4 Audit')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'security-auditor' })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Folders (2)' })).toBeInTheDocument();

    // Unpinned catalog tools start collapsed inside "More tools (2)"
    const moreBtn = within(nav).getByRole('button', { name: 'More tools (2)' });
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(moreBtn);
    expect(within(nav).getByRole('tab', { name: 'Track Lab' })).toBeInTheDocument();

    // Pinning promotes a tool to Pinned and shrinks More tools
    fireEvent.click(within(nav).getByRole('button', { name: 'Pin Track Lab' }));
    expect(within(nav).getByText('Pinned')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'More tools (1)' })).toBeInTheDocument();

    // Unpinning returns it to More tools
    fireEvent.click(within(nav).getByRole('button', { name: 'Unpin Track Lab' }));
    expect(within(nav).queryByText('Pinned')).not.toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'More tools (2)' })).toBeInTheDocument();
  });
});
