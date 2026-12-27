import { fireEvent, render, screen } from '@testing-library/react';
import { BriefcaseBusiness, FolderKanban, Terminal } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyPara, type ParaData } from '../../para';
import type { ViewContribution, WorkspaceViewProps } from '../../plugins/types';
import { WorkProjectHub } from '../WorkProjectHub';

let mockPara: ParaData = createEmptyPara();
let mockMeta = { version: 1 as const, byProjectId: {} as Record<string, unknown> };

vi.mock('../../useParaStore', () => ({
  useParaStore: () => [
    mockPara,
    (updater: ParaData | ((prev: ParaData) => ParaData)) => {
      mockPara = typeof updater === 'function' ? updater(mockPara) : updater;
      return true;
    },
    true,
  ],
}));

vi.mock('../../useWorkspaceStore', () => ({
  useServerWorkspaceStore: () => [
    mockMeta,
    (updater: typeof mockMeta | ((prev: typeof mockMeta) => typeof mockMeta)) => {
      mockMeta = typeof updater === 'function' ? updater(mockMeta) : updater;
      return true;
    },
    true,
  ],
}));

vi.mock('../../mobile/phoneScreen', () => ({ usePhoneScreen: () => false }));

const FLIGHT_DECK_TAB = {
  id: 'flight-deck',
  label: 'Projects',
  icon: FolderKanban,
  order: 1,
  mode: 'work',
  component: () => null,
} as unknown as ViewContribution;

const WORKSPACES_TAB = {
  id: 'workspaces',
  label: 'Workspaces',
  icon: FolderKanban,
  order: 10,
  mode: 'work',
  component: () => <div>Workspaces View</div>,
} as unknown as ViewContribution;

const PROJECT_WORKSPACES_TAB = {
  id: 'project-workspaces',
  label: 'Project Workspaces',
  icon: FolderKanban,
  order: 20,
  mode: 'work',
  component: () => <div>Legacy Project Workspaces</div>,
} as unknown as ViewContribution;

const CONTEXTS_TAB = {
  id: 'contexts',
  label: 'Contexts',
  icon: FolderKanban,
  order: 30,
  mode: 'work',
  component: () => <div>Contexts</div>,
} as unknown as ViewContribution;

const SOFTWARE_TAB = {
  id: 'group-engineering-software',
  label: 'Software & Homelab',
  icon: Terminal,
  order: 20,
  mode: 'hobby-tech',
  component: () => <div>Software Workbench</div>,
} as unknown as ViewContribution;

const WORK_MODE = {
  id: 'work',
  label: 'Work & Missions',
  icon: BriefcaseBusiness,
  order: 3,
};

function makeViewProps(): WorkspaceViewProps {
  return {
    data: {
      notes: [],
      createNote: vi.fn().mockResolvedValue({ id: 42, title: 'Untitled', content: '' }),
      updateNote: vi.fn().mockResolvedValue(undefined),
    },
    onOpenNote: vi.fn(),
    navigateView: vi.fn(),
    currentView: 'flight-deck',
  } as unknown as WorkspaceViewProps;
}

beforeEach(() => {
  mockPara = createEmptyPara();
  mockMeta = { version: 1, byProjectId: {} };
});

describe('WorkProjectHub', () => {
  it('shows Workspaces dashboard by default, excludes unpinned PARA projects from sidebar, and shows zero fake data', () => {
    mockPara = {
      ...createEmptyPara(),
      projects: [
        { id: 'p-life', name: 'Renovate Kitchen', outcome: 'Paint walls', status: 'Active', areaIds: [], priority: 'P3' },
        { id: 'p-work', name: 'Kernel Audit', outcome: 'Ship report', status: 'Active', areaIds: [], priority: 'P1', inWorkHub: true },
      ],
    };

    const { container } = render(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, WORKSPACES_TAB, PROJECT_WORKSPACES_TAB, CONTEXTS_TAB, SOFTWARE_TAB]}
        activeTab={WORKSPACES_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    expect(screen.getByTestId('workspaces-dashboard')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-top-workspaces-btn')).toHaveTextContent('Workspaces');
    expect(screen.getByTestId('sidebar-work-projects-list')).toHaveTextContent('Kernel Audit');
    expect(screen.getByTestId('sidebar-work-projects-list')).not.toHaveTextContent('Renovate Kitchen');
    expect(screen.queryByText('Project Workspaces')).not.toBeInTheDocument();
    expect(screen.queryByText('Contexts')).not.toBeInTheDocument();
    expect(container.textContent).not.toContain('Basanos');
  });

  it('creates real PARA work projects (inWorkHub=true) and tasks directly in useParaStore', () => {
    const { rerender } = render(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, SOFTWARE_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('toolbar-new-project-btn'));
    fireEvent.change(screen.getByTestId('new-project-name-input'), {
      target: { value: 'Compiler Rewrite' },
    });
    fireEvent.submit(screen.getByTestId('create-project-form'));

    expect(mockPara.projects).toHaveLength(1);
    expect(mockPara.projects[0].name).toBe('Compiler Rewrite');
    expect(mockPara.projects[0].inWorkHub).toBe(true);

    rerender(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, SOFTWARE_TAB]}
        activeTab={FLIGHT_DECK_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Compiler Rewrite' })).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('project-add-task-input'), {
      target: { value: 'Write lexer tests' },
    });
    fireEvent.click(screen.getByTestId('project-add-task-btn'));

    expect(mockPara.tasks).toHaveLength(1);
    expect(mockPara.tasks[0].title).toBe('Write lexer tests');
    expect(mockPara.tasks[0].projectId).toBe(mockPara.projects[0].id);
  });

  it('merges Missions, Praxis Tasks, Triggers, and Scheduled runs into Agent Runs and hides legacy Workflow runs', () => {
    const onSelectTab = vi.fn();
    const runTabs = [
      { id: 'missions', label: 'Missions', icon: Terminal, order: 10, mode: 'missions', component: () => null },
      { id: 'praxis-tasks', label: 'Praxis Tasks', icon: Terminal, order: 20, mode: 'automation', component: () => null },
      { id: 'executions', label: 'Workflow runs', icon: Terminal, order: 30, mode: 'automation', component: () => null },
      { id: 'triggers', label: 'Triggers', icon: Terminal, order: 40, mode: 'automation', component: () => null },
      { id: 'scheduled-runs', label: 'Scheduled runs', icon: Terminal, order: 50, mode: 'automation', component: () => null },
    ] as unknown as ViewContribution[];

    const { rerender } = render(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, WORKSPACES_TAB, ...runTabs]}
        activeTab={FLIGHT_DECK_TAB}
        viewProps={makeViewProps()}
        onSelectTab={onSelectTab}
      />,
    );

    expect(screen.getByTestId('sidebar-agent-runs-btn')).toHaveTextContent('Agent Runs');
    expect(screen.queryByText('Workflow runs')).not.toBeInTheDocument();
    expect(screen.queryByText('Praxis Tasks')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sidebar-agent-runs-btn'));
    expect(onSelectTab).toHaveBeenCalledWith('missions');

    rerender(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, WORKSPACES_TAB, ...runTabs]}
        activeTab={runTabs[0]}
        viewProps={makeViewProps()}
        onSelectTab={onSelectTab}
        drilledContent={<div>Missions body</div>}
      />,
    );

    expect(screen.getByTestId('agent-runs-tabbar')).toBeInTheDocument();
    expect(screen.getByTestId('agent-runs-tab-missions')).toHaveTextContent('Missions');
    expect(screen.getByTestId('agent-runs-tab-praxis-tasks')).toHaveTextContent('Live Runs');
    expect(screen.getByTestId('agent-runs-tab-triggers')).toHaveTextContent('Triggers');
    expect(screen.getByTestId('agent-runs-tab-scheduled-runs')).toHaveTextContent('Schedule');
  });
});
