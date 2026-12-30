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

vi.mock('../../awareness/useAwareness', () => ({
  useAwarenessSignals: () => ({
    signals: [
      {
        id: 'sig-1',
        title: 'Rust 1.92 stabilizes async closures',
        source: 'Feeds' as const,
        origin: 'Inside Rust',
        date: new Date().toISOString(),
        ingestedAt: new Date().toISOString(),
        url: 'https://blog.rust-lang.org/',
        route: '/app/feeds-reading-inbox',
        body: 'Release notes summary',
      },
    ],
    newsletters: { value: { items: [] } },
    autoArchived: 0,
  }),
}));

vi.mock('../../useLifeCollection', () => ({
  useLifeCollection: () => [{ records: [] }, vi.fn(), true],
}));

vi.mock('../../awareness/DailyBriefingView', () => ({
  default: () => <div data-testid="daily-briefing-embedded">Daily Briefing Loaded</div>,
}));

vi.mock('../../awareness/NewsletterInboxView', () => ({
  default: () => <div data-testid="newsletters-embedded">Newsletters Loaded</div>,
}));

vi.mock('../../awareness/TopicWatchlistsView', () => ({
  default: () => <div data-testid="watchlists-embedded">Watchlists Loaded</div>,
}));

vi.mock('../../workspaceTools/BriefingsView', () => ({
  default: () => <div data-testid="changes-embedded">What Changed Loaded</div>,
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
      notes: [
        {
          id: 11,
          title: 'Q2 Roadmap',
          content: 'Key milestones',
          updatedAt: new Date().toISOString(),
        },
      ],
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
    tasks: [
      {
        id: 'task-wait-1',
        title: 'Wait for vendor review',
        status: 'Waiting',
        priority: 'P2',
        energy: 'Low',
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

describe('Modulo Inbox Hub', () => {
  it('renders live right context rail (Daily Briefing, Waiting & Due, Recent Notes) and real Briefings & Feeds sidebar with zero enclave/TLP clutter', async () => {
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
      expect(screen.getByTestId('inbox-right-rail')).toBeInTheDocument();
    });

    // Real live signals, waiting tasks, and recent notes populate the Inbox right rail
    expect(screen.getByText('Rust 1.92 stabilizes async closures')).toBeInTheDocument();
    expect(screen.getByText('Wait for vendor review')).toBeInTheDocument();
    expect(screen.getByText('Q2 Roadmap')).toBeInTheDocument();

    // Real sidebar views (Triage, Briefings & Feeds, Archive)
    expect(screen.getByTestId('inbox-nav-inbox')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-approvals')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-waiting')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-briefing')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-newsletters')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-watchlists')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-changes')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-done')).toBeInTheDocument();

    // Zero Workspace / Enclave / TLP / Quiet / Airlock clutter
    expect(screen.queryByTestId('inbox-enclave-pill')).not.toBeInTheDocument();
    expect(screen.queryByTestId('inbox-quiet-toggle')).not.toBeInTheDocument();
    expect(screen.queryByText(/TLP:/i)).not.toBeInTheDocument();
  });

  it('captures directly from top bar and expands inline to route into a PARA Task', async () => {
    const { rerender } = render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Capture to inbox'), {
      target: { value: 'Review Q2 architecture notes 2026-12-31' },
    });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('inbox-capture-bar'));
    });

    expect(mockPara.inbox).toHaveLength(1);

    rerender(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Review Q2 architecture notes 2026-12-31'));
    expect(screen.getByTestId('capture-inline-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'proj-1' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'P1' } });

    await act(async () => {
      fireEvent.click(screen.getByTestId('inline-route-submit-btn'));
    });

    expect(mockPara.inbox).toHaveLength(0);
    expect(mockPara.tasks.some((t) => t.projectId === 'proj-1' && t.priority === 'P1')).toBe(true);
  });

  it('groups live system approvals at top of Inbox and expands them inline', async () => {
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

    fireEvent.click(screen.getByText('Create weekly summary note'));
    expect(screen.getByTestId('expanded-decision-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
  });

  it('switches cleanly to Daily Briefing, Newsletters, Watchlists, What Changed, and Waiting & Due', async () => {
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

    fireEvent.click(screen.getByTestId('inbox-nav-newsletters'));
    await waitFor(() => {
      expect(screen.getByTestId('newsletters-embedded')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('inbox-nav-watchlists'));
    await waitFor(() => {
      expect(screen.getByTestId('watchlists-embedded')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('inbox-nav-changes'));
    await waitFor(() => {
      expect(screen.getByTestId('changes-embedded')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('inbox-nav-waiting'));
    expect(screen.getByTestId('waiting-due-view')).toBeInTheDocument();
    expect(screen.getByText('Wait for vendor review')).toBeInTheDocument();
  });
});
