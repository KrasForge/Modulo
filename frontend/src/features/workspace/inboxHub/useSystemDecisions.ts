import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  listApprovals,
  type Approval,
} from '../../approvals/approvalService';
import {
  INBOX_DECIDED,
  KIND_LABELS,
  inboxCards,
  type CardOutcome,
  type InboxCard,
} from '../../approvals/inboxCards';
import { localReviews } from '../../approvals/localReviews';
import {
  PROPOSAL_NAMESPACE,
  describeTarget,
  type AgentProposal,
} from '../../approvals/agentProposals';
import {
  LAYOUT_REVIEW_NAMESPACE,
  type StoredReview,
} from '../../approvals/layoutReviews';
import {
  SIMULATION_CARD_NAMESPACE,
  type StoredCard,
} from '../../approvals/simulationCards';
import { praxisApi, type PendingPraxisApproval } from '../../praxis/praxisApi';
import { webSocketService } from '../../../services/websocket';

export type SystemDecisionItem =
  | {
      id: string;
      sourceKind: 'card';
      sourceLabel: string;
      kindLabel: string;
      title: string;
      summary: string;
      at: string;
      card: InboxCard;
      outcomes: CardOutcome[];
      praxisEffect?: PendingPraxisApproval;
    }
  | {
      id: string;
      sourceKind: 'agent_proposal';
      sourceLabel: string;
      kindLabel: string;
      title: string;
      summary: string;
      at: string;
      proposal: AgentProposal;
    }
  | {
      id: string;
      sourceKind: 'praxis';
      sourceLabel: string;
      kindLabel: string;
      title: string;
      summary: string;
      at: string;
      approval: PendingPraxisApproval;
    }
  | {
      id: string;
      sourceKind: 'workflow';
      sourceLabel: string;
      kindLabel: string;
      title: string;
      summary: string;
      at: string;
      approval: Approval;
    }
  | {
      id: string;
      sourceKind: 'layout';
      sourceLabel: string;
      kindLabel: string;
      title: string;
      summary: string;
      at: string;
      review: StoredReview;
    }
  | {
      id: string;
      sourceKind: 'simulation';
      sourceLabel: string;
      kindLabel: string;
      title: string;
      summary: string;
      at: string;
      review: StoredCard;
    };

export interface DecidedHistoryEntry {
  id: string;
  text: string;
  conflict: boolean;
  at: string;
}

const COLLECT_MS = 250;

function formatSourceName(source: string): string {
  const map: Record<string, string> = {
    praxis: 'Praxis',
    noesis: 'Noesis',
    metron: 'Metron',
    morphe: 'Morphe',
    'audit-core': 'Basanos',
    chora: 'Chora',
    alertmanager: 'Alerts',
    modulo: 'Modulo',
  };
  return map[source.toLowerCase()] ?? source;
}

/**
 * Unified hook for live backend reviewer cards (/api/inbox/cards), local reviews
 * (/api/inbox/reviews — MCP Agent Proposals, Layout Reviews, Chora Simulations),
 * Praxis pending approvals, and Workflow approvals.
 *
 * Gracefully degrades when any individual subsystem is unconfigured or offline,
 * and dispatches INBOX_DECIDED so the top-rail unread badge stays synchronized.
 */
export function useSystemDecisions(enabled = true) {
  const [workflowApprovals, setWorkflowApprovals] = useState<Approval[]>([]);
  const [praxisApprovals, setPraxisApprovals] = useState<PendingPraxisApproval[]>([]);
  const [cards, setCards] = useState<InboxCard[]>([]);
  const [cardOutcomes, setCardOutcomes] = useState<Record<string, CardOutcome[]>>({});
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [layouts, setLayouts] = useState<StoredReview[]>([]);
  const [simulations, setSimulations] = useState<StoredCard[]>([]);
  const [recentDecisions, setRecentDecisions] = useState<DecidedHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);
  const liveReloadRef = useRef(false);

  const refresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const isLive = liveReloadRef.current;
    liveReloadRef.current = false;
    if (!isLive) {
      setLoading(true);
    }

    const nextNotices: string[] = [];

    const pWorkflow = listApprovals('PENDING', 0, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted && Array.isArray(found)) {
          setWorkflowApprovals(found);
        }
      })
      .catch(() => {
        // Optional subsystem; keep existing items on live reload or empty otherwise
      });

    const pPraxis = praxisApi
      .pendingApprovals()
      .then((result) => {
        if (controller.signal.aborted) return;
        setPraxisApprovals(Array.isArray(result.approvals) ? result.approvals : []);
        if (!result.complete) {
          nextNotices.push('Some Praxis tasks could not be checked for pending approvals.');
        }
      })
      .catch(() => {
        // Praxis may be unconfigured in local/test mode
      });

    const pCards = inboxCards
      .open(controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        setCards(found.cards);
        setCardOutcomes(found.outcomes);
      })
      .catch(() => {
        // /api/inbox/cards unavailable or unauthenticated
      });

    const pLocal = localReviews
      .open(controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        setProposals(found.proposals);
        setLayouts(found.layouts);
        setSimulations((prev) =>
          found.simulations.map(
            (card) =>
              prev.find(
                (old) => old.key === card.key && old.artifactSha256 === card.artifactSha256,
              ) ?? card,
          ),
        );
      })
      .catch(() => {
        // /api/inbox/reviews unavailable
      });

    void Promise.all([pWorkflow, pPraxis, pCards, pLocal]).finally(() => {
      if (!controller.signal.aborted) {
        setNotices(nextNotices);
        setLoading(false);
      }
    });

    return () => controller.abort();
  }, [enabled, refreshTick]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleLiveReload = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        liveReloadRef.current = true;
        setRefreshTick((n) => n + 1);
      }, COLLECT_MS);
    };

    const stopState = webSocketService.subscribeState((update) => {
      if (
        update.namespace === PROPOSAL_NAMESPACE ||
        update.namespace === LAYOUT_REVIEW_NAMESPACE ||
        update.namespace === SIMULATION_CARD_NAMESPACE
      ) {
        scheduleLiveReload();
      }
    });
    const stopPraxis = webSocketService.subscribePraxis((event) => {
      if (event.type.startsWith('effect.')) {
        scheduleLiveReload();
      }
    });

    return () => {
      clearTimeout(timer);
      stopState();
      stopPraxis();
    };
  }, [enabled]);

  const items = useMemo<SystemDecisionItem[]>(() => {
    const effectOf = (card: InboxCard) =>
      card.source === 'praxis'
        ? praxisApprovals.find((a) => a.effectId === card.externalId)
        : undefined;

    const unsignedPraxis = praxisApprovals.filter(
      (a) => !a.signed || !cards.some((card) => effectOf(card) === a),
    );

    const unified: SystemDecisionItem[] = [
      ...cards
        .filter((card) => !unsignedPraxis.some((a) => effectOf(card) === a))
        .map((card): SystemDecisionItem => ({
          id: `sys-card-${card.id}-${card.revision}`,
          sourceKind: 'card',
          sourceLabel: formatSourceName(card.source),
          kindLabel: KIND_LABELS[card.kind] ?? card.kind,
          title: card.title,
          summary: card.summary || card.artifactRef || '',
          at: card.updatedAt || card.createdAt,
          card,
          outcomes: cardOutcomes[card.kind] ?? [],
          praxisEffect: effectOf(card),
        })),
      ...proposals.map((proposal): SystemDecisionItem => ({
        id: `sys-agent-${proposal.id}`,
        sourceKind: 'agent_proposal',
        sourceLabel: proposal.agent || 'Agent',
        kindLabel: 'Agent proposal',
        title: proposal.summary,
        summary: describeTarget(proposal),
        at: proposal.createdAt,
        proposal,
      })),
      ...unsignedPraxis.map((approval): SystemDecisionItem => ({
        id: `sys-praxis-${approval.processId}-${approval.effectId}-${approval.version}-${approval.attemptId}`,
        sourceKind: 'praxis',
        sourceLabel: 'Praxis',
        kindLabel: 'Effect release',
        title: approval.title,
        summary: approval.summary || '',
        at: approval.requestedAt ?? approval.submittedAt ?? '',
        approval,
      })),
      ...workflowApprovals.map((approval): SystemDecisionItem => ({
        id: `sys-workflow-${approval.id}`,
        sourceKind: 'workflow',
        sourceLabel: 'Workflow',
        kindLabel: 'Workflow approval',
        title: approval.blueprintName || 'Blueprint approval',
        summary: `Requested by ${approval.requester}`,
        at: approval.createdAt,
        approval,
      })),
      ...layouts.map((review): SystemDecisionItem => ({
        id: `sys-layout-${review.key}`,
        sourceKind: 'layout',
        sourceLabel: 'Morphe',
        kindLabel: 'Layout review',
        title: review.value.title || 'Layout review',
        summary: review.value.card.scope || `${review.value.card.metrics.length} metrics`,
        at: review.value.createdAt,
        review,
      })),
      ...simulations.map((review): SystemDecisionItem => ({
        id: `sys-sim-${review.key}-${review.artifactSha256}`,
        sourceKind: 'simulation',
        sourceLabel: 'Chora',
        kindLabel: 'Failed simulation',
        title: review.value.title || 'Simulation card',
        summary: review.value.card.reason || review.value.card.scope || '',
        at: review.value.createdAt,
        review,
      })),
    ];

    return unified.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  }, [cards, cardOutcomes, layouts, praxisApprovals, proposals, simulations, workflowApprovals]);

  const recordDecisionOutcome = useCallback((text: string, conflict = false) => {
    setRecentDecisions((prev) => [
      {
        id: `dec-${Date.now().toString(36)}`,
        text,
        conflict,
        at: new Date().toISOString(),
      },
      ...prev.slice(0, 49),
    ]);
    setRefreshTick((n) => n + 1);
    window.dispatchEvent(new Event(INBOX_DECIDED));
  }, []);

  return {
    items,
    loading,
    notices,
    recentDecisions,
    refresh,
    recordDecisionOutcome,
  };
}
