import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

const { api } = vi.hoisted(() => ({ api: { status: vi.fn(), list: vi.fn() } }));
vi.mock('../../../praxis/praxisApi', async (original) => ({ ...(await original<object>()), praxisApi: api }));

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
  id: 'group-software-engineering',
  label: 'Software Engineering',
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
  api.status.mockResolvedValue({ configured: true, executors: { harness: [] } });
  api.list.mockResolvedValue([]);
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

  it('lets an agent do an open task of a project, and shows the answer on a finished one', async () => {
    const task = (id: string, title: string, status: 'Next' | 'Done') =>
      ({ id, title, status, priority: 'P2' as const, energy: 'Medium' as const, projectId: 'p-work' });
    mockPara = {
      ...createEmptyPara(),
      projects: [{ id: 'p-work', name: 'Kernel Audit', outcome: '', status: 'Active', areaIds: [], priority: 'P1', inWorkHub: true }],
      tasks: [task('t-1', 'List the risks', 'Next'), task('t-2', 'Name the owner', 'Done'), task('t-3', 'Pay the bill', 'Done')],
    };
    api.list.mockResolvedValue([{ processId: 'p-1', executor: 'harness', task: 'para:t-2', active: false }]);
    render(
      <MemoryRouter>
        <WorkProjectHub mode={WORK_MODE} tabs={[FLIGHT_DECK_TAB, WORKSPACES_TAB]} activeTab={FLIGHT_DECK_TAB} viewProps={makeViewProps()} onSelectTab={vi.fn()} />
      </MemoryRouter>,
    );
    fireEvent.click(within(screen.getByTestId('sidebar-work-projects-list')).getByText('Kernel Audit'));
    expect(await screen.findByRole('button', { name: 'Let an agent do List the risks' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Completed (2)'));
    expect(screen.getByRole('button', { name: 'Answer of the agent for Name the owner' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /agent.*Pay the bill/ })).toBeNull();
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

  it('replaces Tools on Project Overview with direct Plans & Artifacts links (URL, plan note, studio, PARA resources)', async () => {
    mockPara = {
      ...createEmptyPara(),
      projects: [
        {
          id: 'p-cad',
          name: 'Sensor Enclosure',
          outcome: 'Rev B ready for CNC',
          status: 'Active',
          areaIds: [],
          priority: 'P1',
          inWorkHub: true,
        },
      ],
      resources: [
        {
          id: 'r-bom',
          title: 'CNC Tolerance Sheet',
          type: 'Reference',
          status: 'Evergreen',
          url: 'https://docs.example.com/cnc-sheet',
          projectIds: ['p-cad'],
          areaIds: [],
        },
      ],
    };

    const groupedSoftwareTab = {
      ...SOFTWARE_TAB,
      groupMembers: [
        {
          id: 'hobby-full-stack',
          label: 'Software Specs',
          icon: Terminal,
          order: 1,
          mode: 'hobby-tech',
          component: () => null,
        },
      ],
    } as unknown as ViewContribution;

    const viewProps = makeViewProps();
    const { rerender } = render(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, groupedSoftwareTab]}
        activeTab={FLIGHT_DECK_TAB}
        viewProps={viewProps}
        onSelectTab={vi.fn()}
      />,
    );

    // Open project from dashboard
    fireEvent.click(screen.getByTestId('dashboard-project-card-p-cad'));

    // Tools tab and card are replaced by Plans & Artifacts
    expect(screen.queryByTestId('project-tab-tools')).not.toBeInTheDocument();
    expect(screen.getByTestId('project-tab-artifacts')).toHaveTextContent('Plans & Artifacts');
    expect(screen.getByTestId('project-overview-artifacts')).toBeInTheDocument();

    // Auto-surfaced PARA resource URL is directly clickable
    const paraLink = screen.getByRole('link', { name: /CNC Tolerance Sheet/i });
    expect(paraLink).toHaveAttribute('href', 'https://docs.example.com/cnc-sheet');

    // Add an external Plan URL inline on Overview
    fireEvent.click(screen.getByTestId('overview-add-artifact-toggle'));
    fireEvent.change(screen.getByLabelText('Artifact title'), {
      target: { value: 'Rev B Assembly Plan' },
    });
    fireEvent.change(screen.getByLabelText('Artifact URL or path'), {
      target: { value: 'https://example.com/rev-b-plan' },
    });
    fireEvent.submit(screen.getByTestId('overview-add-artifact-form'));

    rerender(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, groupedSoftwareTab]}
        activeTab={FLIGHT_DECK_TAB}
        viewProps={viewProps}
        onSelectTab={vi.fn()}
      />,
    );

    const addedPlan = screen.getByRole('link', { name: /Rev B Assembly Plan/i });
    expect(addedPlan).toHaveAttribute('href', 'https://example.com/rev-b-plan');

    // Add a direct Studio link via the inline form and click it to navigate straight to that studio
    fireEvent.click(screen.getByTestId('overview-add-artifact-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Studio' }));
    fireEvent.change(screen.getByLabelText('Artifact title'), {
      target: { value: 'Firmware Architecture Spec' },
    });
    fireEvent.change(screen.getByLabelText('Target studio or workbench'), {
      target: { value: 'hobby-full-stack' },
    });
    fireEvent.submit(screen.getByTestId('overview-add-artifact-form'));

    rerender(
      <WorkProjectHub
        mode={WORK_MODE}
        tabs={[FLIGHT_DECK_TAB, groupedSoftwareTab]}
        activeTab={FLIGHT_DECK_TAB}
        viewProps={viewProps}
        onSelectTab={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Firmware Architecture Spec/i }));
    expect(viewProps.navigateView).toHaveBeenCalledWith('hobby-full-stack');
  });
});
