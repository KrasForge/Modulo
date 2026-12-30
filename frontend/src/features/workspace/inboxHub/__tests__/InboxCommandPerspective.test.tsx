import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Inbox } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyPara, type ParaData } from '../../para';
import type { ViewContribution, WorkspaceViewProps } from '../../plugins/types';
import { InboxCommandPerspective } from '../InboxCommandPerspective';
import { inboxCards } from '../../../approvals/inboxCards';
import { localReviews } from '../../../approvals/localReviews';
import * as approvalService from '../../../approvals/approvalService';
import { praxisApi } from '../../../praxis/praxisApi';

let mockPara: ParaData = createEmptyPara();
let mockPhone = false;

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

vi.mock('../../inbox/useCaptures', () => ({
  useCaptures: () => ({
    captures: mockPara.inbox,
    ready: true,
    add: (item: ParaData['inbox'][number]) => {
      mockPara = { ...mockPara, inbox: [item, ...mockPara.inbox] };
    },
    file: (
      item: ParaData['inbox'][number],
      change: (data: ParaData) => ParaData = (d) => d,
    ) => {
      const before = mockPara;
      const next = change(mockPara);
      mockPara = {
        ...next,
        inbox: next.inbox.filter((entry) => entry.id !== item.id),
      };
      return () => {
        mockPara = before;
      };
    },
    route: vi.fn(),
  }),
}));

vi.mock('../../mobile/phoneScreen', () => ({
  usePhoneScreen: () => mockPhone,
}));

vi.mock('../../awareness/DailyBriefingView', () => ({
  default: () => <div data-testid="daily-briefing-embedded">Daily Briefing Loaded</div>,
}));

const INBOX_MODE = {
  id: 'inbox',
  label: 'Inbox',
  icon: Inbox,
  order: 2,
};

const TRIAGE_TAB = {
  id: 'triage',
  label: 'Inbox',
  icon: Inbox,
  order: 1,
  mode: 'inbox',
  component: () => null,
} as unknown as ViewContribution;

function makeViewProps(): WorkspaceViewProps {
  return {
    data: {
      notes: [],
      createNote: vi.fn().mockResolvedValue({ id: 77, title: 'Untitled', content: '' }),
      updateNote: vi.fn().mockResolvedValue(undefined),
      addTag: vi.fn().mockResolvedValue(true),
    },
    onOpenNote: vi.fn(),
    navigateView: vi.fn(),
    currentView: 'triage',
  } as unknown as WorkspaceViewProps;
}

beforeEach(() => {
  mockPhone = false;
  mockPara = {
    ...createEmptyPara(),
    projects: [
      {
        id: 'proj-1',
        name: 'Modulo',
        outcome: 'Clean Inbox',
        status: 'Active',
        areaIds: ['area-1'],
        priority: 'P1',
      },
    ],
    areas: [
      {
        id: 'area-1',
        name: 'Engineering',
        category: 'Work',
        focus: 'Core',
        health: 'Growing',
        vision: '',
      },
    ],
  };

  vi.spyOn(inboxCards, 'open').mockResolvedValue({ cards: [], outcomes: {} });
  vi.spyOn(localReviews, 'open').mockResolvedValue({
    proposals: [],
    layouts: [],
    simulations: [],
  });
  vi.spyOn(approvalService, 'listApprovals').mockResolvedValue([]);
  vi.spyOn(praxisApi, 'pendingApprovals').mockResolvedValue({
    approvals: [],
    complete: true,
    configured: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Modulo Inbox (Ground-Up Rework)', () => {
  it('renders minimal 4-item sidebar, always-visible capture bar, and zero enclave/TLP/Quiet clutter', async () => {
    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('inbox-zero-state')).toBeInTheDocument();
    });

    // Minimal 4-item sidebar
    expect(screen.getByTestId('inbox-nav-inbox')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-approvals')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-briefing')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-done')).toBeInTheDocument();

    // Always-visible capture bar at the top
    expect(screen.getByTestId('inbox-capture-bar')).toBeInTheDocument();

    // Zero Workspace / Enclave / TLP / Quiet / Airlock clutter
    expect(screen.queryByTestId('inbox-enclave-pill')).not.toBeInTheDocument();
    expect(screen.queryByTestId('inbox-quiet-toggle')).not.toBeInTheDocument();
    expect(screen.queryByText(/Outbound Airlock/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/TLP:/i)).not.toBeInTheDocument();
  });

  it('captures directly from top bar and expands inline to route into a PARA Task with Project, Area, and Priority', async () => {
    const { rerender } = render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Capture to inbox');
    fireEvent.change(input, { target: { value: 'Review Q2 architecture notes 2026-12-31' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('inbox-capture-bar'));
    });

    expect(mockPara.inbox).toHaveLength(1);

    // Re-render to reflect updated mockPara store
    rerender(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    // Click capture row to expand inline (no side drawer)
    const rowTitle = screen.getByText('Review Q2 architecture notes 2026-12-31');
    fireEvent.click(rowTitle);

    expect(screen.getByTestId('capture-inline-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'proj-1' } });
    fireEvent.change(screen.getByLabelText('Area'), { target: { value: 'area-1' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'P1' } });

    await act(async () => {
      fireEvent.click(screen.getByTestId('inline-route-submit-btn'));
    });

    expect(mockPara.inbox).toHaveLength(0);
    expect(mockPara.tasks).toHaveLength(1);
    expect(mockPara.tasks[0].projectId).toBe('proj-1');
    expect(mockPara.tasks[0].areaId).toBe('area-1');
    expect(mockPara.tasks[0].priority).toBe('P1');
    expect(mockPara.tasks[0].deadline).toBe('2026-12-31');
  });

  it('groups live system approvals and agent proposals at the top of Inbox and expands them in place', async () => {
    vi.spyOn(inboxCards, 'open').mockResolvedValue({
      cards: [
        {
          id: 'card-1',
          source: 'noesis',
          externalId: 'ext-1',
          kind: 'claim_conflict',
          title: 'Conflicting benchmark citation',
          summary: 'Two sources disagree on latency.',
          artifactRef: 'noesis://claim/1',
          artifactSha256: 'a'.repeat(64),
          payload: {},
          revision: 1,
          state: 'OPEN',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      outcomes: { claim_conflict: ['APPROVED', 'REJECTED'] },
    });
    vi.spyOn(localReviews, 'open').mockResolvedValue({
      proposals: [
        {
          id: 'prop-1',
          kind: 'note_create',
          target: {},
          payload: { title: 'Weekly summary' },
          summary: 'Create weekly summary note',
          agent: 'noesis-agent',
          status: 'pending',
          createdAt: new Date().toISOString(),
          artifactSha256: 'b'.repeat(64),
        },
      ],
      layouts: [],
      simulations: [],
    });

    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Conflicting benchmark citation')).toBeInTheDocument();
      expect(screen.getByText('Create weekly summary note')).toBeInTheDocument();
    });

    // Click proposal row to expand inline
    fireEvent.click(screen.getByText('Create weekly summary note'));
    expect(screen.getByTestId('expanded-decision-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();

    // Filter to Captures hides approvals cleanly
    fireEvent.click(screen.getByTestId('inbox-filter-captures'));
    expect(screen.queryByText('Conflicting benchmark citation')).not.toBeInTheDocument();
  });

  it('opens Modulo Daily Briefing directly from the Inbox sidebar', async () => {
    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('inbox-nav-briefing'));
    await waitFor(() => {
      expect(screen.getByTestId('daily-briefing-embedded')).toBeInTheDocument();
    });
  });
});
