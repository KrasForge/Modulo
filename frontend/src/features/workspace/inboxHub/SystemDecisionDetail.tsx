import { useState } from 'react';
import { Button, Label, Textarea } from '@/ui';
import { InboxCardItem } from '../../approvals/InboxCardItem';
import { BasanosFindingTriageCard } from '../../approvals/BasanosFindingTriageCard';
import { isBasanosTriageCard } from '../../approvals/basanosTriage';
import { DomainIAlphaReviewCard } from '../../approvals/DomainIAlphaReviewCard';
import { isDomainIAlphaReviewCard } from '../../approvals/domainIAlphaReview';
import { DomainIVSignoffCard } from '../../approvals/DomainIVSignoffCard';
import { isDomainIVSignoffCard } from '../../approvals/domainIVSignoff';
import { ChoraMissingParamsCard } from '../../approvals/ChoraMissingParamsCard';
import { isChoraMissingParamsCard } from '../../approvals/choraMissingParams';
import { CareerTakeoverCard } from '../../approvals/CareerTakeoverCard';
import { JobApplicationPreviewCard } from '../../approvals/JobApplicationPreviewCard';
import { isJobApplicationPreviewCard } from '../../approvals/jobApplicationPreview';
import { LayoutReviewItem } from '../../approvals/LayoutReviewItem';
import { SimulationCardItem } from '../../approvals/SimulationCardItem';
import { describeTarget, type AgentProposal } from '../../approvals/agentProposals';
import { InboxCardError } from '../../approvals/inboxCards';
import { localReviews } from '../../approvals/localReviews';
import { decideApproval, type Approval } from '../../approvals/approvalService';
import { praxisApi, PraxisError, type PendingPraxisApproval } from '../../praxis/praxisApi';
import type { SystemDecisionItem } from './useSystemDecisions';

export interface SystemDecisionDetailProps {
  item: SystemDecisionItem;
  onDecided: (text: string, conflict?: boolean) => void;
}

const FRESHNESS: Record<string, string> = {
  FRESH: 'Fresh',
  STALE: 'Stale: code changed since this proof',
  UNCHECKED: 'Unchecked for this code',
};

const PROOF_STATUS: Record<string, string> = {
  PROVEN_UNBOUNDED: 'proven',
  VERIFIED_BOUNDED: 'verified within bounds',
  REFUTED: 'refuted',
  UNKNOWN_OR_TIMEOUT: 'no result',
};

function PraxisChecks({ approval }: { approval: PendingPraxisApproval }) {
  const proofs = approval.verification?.proofs ?? [];
  const openProofs = proofs.filter((p) => !p.passed).length;

  return (
    <div className="mt-2 space-y-2">
      {approval.verification && (
        <p className="text-xs text-muted-foreground">
          Verification:{' '}
          <span className="font-medium text-foreground">
            {!approval.verification.available
              ? 'not available yet'
              : approval.verification.approved
                ? 'approved'
                : approval.verification.requiredFailures?.length
                  ? `not approved (${approval.verification.requiredFailures.join(', ')})`
                  : 'not approved'}
          </span>
        </p>
      )}
      {proofs.length > 0 && (
        <div className="rounded-md border border-border bg-surface p-2.5 text-xs">
          <p className="font-medium text-foreground">
            {openProofs > 0 ? 'Formal proofs need review' : 'Formal proofs hold'}
          </p>
          <dl className="mt-1.5 space-y-1">
            {proofs.map((proof) => (
              <div key={proof.id} className="flex flex-wrap gap-x-2 text-muted-foreground">
                <dt>
                  <code className="text-foreground">{proof.id}</code>
                </dt>
                <dd>
                  {FRESHNESS[proof.freshness] ?? 'Unchecked'} ·{' '}
                  {PROOF_STATUS[proof.status] ?? 'no result'}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

function AgentProposalDetail({
  proposal,
  onDecided,
}: {
  proposal: AgentProposal;
  onDecided: (text: string, conflict?: boolean) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(apply: boolean) {
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { value: result, receipt } = await localReviews.resolve<AgentProposal>(
        'agent_proposal',
        proposal.id,
        proposal.artifactSha256,
        apply,
        reason.trim(),
      );
      if (result.status === 'conflict') {
        onDecided(
          `Not applied: "${proposal.summary}" conflicted with a newer version (${result.outcome?.reason ?? 'conflict'}).`,
          true,
        );
      } else {
        onDecided(`${apply ? 'Applied' : 'Rejected'}: ${proposal.summary}${receipt ? ' (signed)' : ''}`);
      }
    } catch (e) {
      if (e instanceof InboxCardError && e.status === 409) {
        onDecided(`${proposal.summary}: ${e.message}`, true);
      } else {
        setError(e instanceof Error ? e.message : 'Unable to decide proposal.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          Agent proposal from <span className="font-medium text-foreground">{proposal.agent}</span>
        </p>
        <h3 className="text-base font-semibold text-foreground">{proposal.summary}</h3>
        <p className="text-xs text-muted-foreground">{describeTarget(proposal)}</p>
      </div>

      <div className="space-y-1">
        <span className="text-xs font-medium text-foreground">Proposed change</span>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-2.5 font-mono text-xs text-foreground">
          {JSON.stringify(proposal.payload, null, 2)}
        </pre>
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`agent-reason-${proposal.id}`} className="text-xs text-muted-foreground">
          Reason (required, recorded in signed decision)
        </Label>
        <Textarea
          id={`agent-reason-${proposal.id}`}
          rows={3}
          maxLength={2000}
          disabled={busy}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Why apply or reject this change?"
          className="text-xs"
        />
      </div>

      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || !reason.trim()} onClick={() => void submit(true)}>
          Apply
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !reason.trim()}
          onClick={() => void submit(false)}
        >
          Reject
        </Button>
      </div>
    </div>
  );
}

function PraxisApprovalDetail({
  approval,
  onDecided,
}: {
  approval: PendingPraxisApproval;
  onDecided: (text: string, conflict?: boolean) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(approved: boolean) {
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      await praxisApi.decide(
        approval.processId,
        {
          effect_id: approval.effectId,
          version: approval.version,
          attempt_id: approval.attemptId,
        },
        approved,
        reason.trim(),
      );
      onDecided(approved ? `Approved "${approval.title}" in Praxis.` : `Rejected "${approval.title}" in Praxis.`);
    } catch (e) {
      if (e instanceof PraxisError && e.status === 409) {
        onDecided(`Praxis refused decision on "${approval.title}": task moved on (${e.code}).`, true);
      } else {
        setError(e instanceof Error ? e.message : 'Unable to record decision.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          Praxis effect · {approval.reversible ? 'Reversible' : 'Not reversible'} · v{approval.version}
        </p>
        <h3 className="text-base font-semibold text-foreground">{approval.title}</h3>
        {approval.summary && <p className="text-xs text-muted-foreground">{approval.summary}</p>}
      </div>

      {approval.capability && (
        <div className="rounded-md border border-border bg-surface p-2.5 text-xs">
          Grants <code>{approval.capability.kind}</code> on <code>{approval.capability.target}</code>
          {approval.capability.irreversible ? ' (irreversible)' : ''}
        </div>
      )}

      <PraxisChecks approval={approval} />

      {approval.payloadPreview !== undefined && (
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-2.5 font-mono text-xs">
          {approval.payloadPreview}
        </pre>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`praxis-reason-${approval.effectId}`} className="text-xs text-muted-foreground">
          Reason (required, sent to Praxis)
        </Label>
        <Textarea
          id={`praxis-reason-${approval.effectId}`}
          rows={3}
          maxLength={2000}
          disabled={busy}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="text-xs"
        />
      </div>

      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || !reason.trim()} onClick={() => void submit(true)}>
          Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !reason.trim()}
          onClick={() => void submit(false)}
        >
          Reject
        </Button>
      </div>
    </div>
  );
}

function WorkflowApprovalDetail({
  approval,
  onDecided,
}: {
  approval: Approval;
  onDecided: (text: string, conflict?: boolean) => void;
}) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(outcome: 'APPROVE' | 'REJECT') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await decideApproval(approval, outcome, comment.trim(), crypto.randomUUID());
      onDecided(`${outcome === 'APPROVE' ? 'Approved' : 'Rejected'} ${approval.blueprintName || 'workflow'}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to record workflow decision.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          Workflow approval · Requested by {approval.requester}
        </p>
        <h3 className="text-base font-semibold text-foreground">
          {approval.blueprintName || 'Blueprint approval'}
        </h3>
        {approval.summary?.message && (
          <p className="text-xs text-muted-foreground">{approval.summary.message}</p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`wf-comment-${approval.id}`} className="text-xs text-muted-foreground">
          Comment
        </Label>
        <Textarea
          id={`wf-comment-${approval.id}`}
          rows={3}
          disabled={busy}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="text-xs"
        />
      </div>

      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || !approval.canDecide} onClick={() => void submit('APPROVE')}>
          Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !approval.canDecide}
          onClick={() => void submit('REJECT')}
        >
          Reject
        </Button>
      </div>
    </div>
  );
}

/**
 * Renders any live /api/inbox/* card, agent proposal, Praxis effect, workflow approval,
 * layout review, or Chora simulation inside the Inbox detail drawer.
 */
export function SystemDecisionDetail({ item, onDecided }: SystemDecisionDetailProps) {
  if (item.sourceKind === 'agent_proposal') {
    return <AgentProposalDetail proposal={item.proposal} onDecided={onDecided} />;
  }
  if (item.sourceKind === 'praxis') {
    return <PraxisApprovalDetail approval={item.approval} onDecided={onDecided} />;
  }
  if (item.sourceKind === 'workflow') {
    return <WorkflowApprovalDetail approval={item.approval} onDecided={onDecided} />;
  }
  if (item.sourceKind === 'layout') {
    return (
      <ul className="list-none p-0">
        <LayoutReviewItem review={item.review} onDecided={onDecided} />
      </ul>
    );
  }
  if (item.sourceKind === 'simulation') {
    return (
      <ul className="list-none p-0">
        <SimulationCardItem review={item.review} onDecided={onDecided} />
      </ul>
    );
  }

  const about = item.praxisEffect ? <PraxisChecks approval={item.praxisEffect} /> : undefined;
  return (
    <ul className="list-none p-0">
      {isBasanosTriageCard(item.card) ? (
        <BasanosFindingTriageCard
          card={item.card}
          about={about}
          outcomes={item.outcomes}
          onDecided={onDecided}
        />
      ) : isDomainIAlphaReviewCard(item.card) ? (
        <DomainIAlphaReviewCard
          card={item.card}
          about={about}
          outcomes={item.outcomes}
          onDecided={onDecided}
        />
      ) : isDomainIVSignoffCard(item.card) ? (
        <DomainIVSignoffCard
          card={item.card}
          about={about}
          outcomes={item.outcomes}
          onDecided={onDecided}
        />
      ) : item.card.kind === 'career_takeover' ? (
        <CareerTakeoverCard card={item.card} onDecided={onDecided} />
      ) : isJobApplicationPreviewCard(item.card) ? (
        <JobApplicationPreviewCard
          card={item.card}
          outcomes={item.outcomes}
          onDecided={onDecided}
        />
      ) : isChoraMissingParamsCard(item.card) ? (
        <ChoraMissingParamsCard
          card={item.card}
          about={about}
          outcomes={item.outcomes}
          onDecided={onDecided}
        />
      ) : (
        <InboxCardItem
          card={item.card}
          about={about}
          outcomes={item.outcomes}
          onDecided={onDecided}
        />
      )}
    </ul>
  );
}
