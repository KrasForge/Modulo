import {AuditReportArtifact} from '../packs/AuditPack';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Combobox } from '@/ui';
import { ApprovalError, decideApproval, getApproval, getApprovalEvidence, getDecisionSignature, listApprovals, type Approval } from './approvalService';
const field = 'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
import { signatureLabel } from './signatureLabel';
import { praxisApi, PraxisError, type PendingPraxisApproval } from '../praxis/praxisApi';
import { localReviews } from './localReviews';
import { describeTarget, PROPOSAL_NAMESPACE, type AgentProposal } from './agentProposals';
import { INBOX_DECIDED, InboxCardError, inboxCards, isAbout, type CardOutcome, type InboxCard } from './inboxCards';
import { InboxCardItem } from './InboxCardItem';
import { BasanosFindingTriageCard } from './BasanosFindingTriageCard';
import { isBasanosTriageCard } from './basanosTriage';
import { DomainIAlphaReviewCard } from './DomainIAlphaReviewCard';
import { isDomainIAlphaReviewCard } from './domainIAlphaReview';
import { DomainIVSignoffCard } from './DomainIVSignoffCard';
import { isDomainIVSignoffCard } from './domainIVSignoff';
import { ChoraMissingParamsCard } from './ChoraMissingParamsCard';
import { JobApplicationPreviewCard } from './JobApplicationPreviewCard';
import { CareerTakeoverCard } from './CareerTakeoverCard';
import { isJobApplicationPreviewCard } from './jobApplicationPreview';
import { isChoraMissingParamsCard } from './choraMissingParams';
import { LAYOUT_REVIEW_NAMESPACE, type StoredReview } from './layoutReviews';
import { LayoutReviewItem } from './LayoutReviewItem';
import { SIMULATION_CARD_NAMESPACE, type StoredCard } from './simulationCards';
import { SimulationCardItem } from './SimulationCardItem';
import { webSocketService } from '../../services/websocket';
const date = (value: string) => new Date(value).toLocaleString();
/** One inbox row, labeled with its source. */
type InboxItem = {source: 'workflow'; at: string; approval: Approval} | {source: 'praxis'; at: string; approval: PendingPraxisApproval}
  | {source: 'agent'; at: string; proposal: AgentProposal} | {source: 'card'; at: string; card: InboxCard}
  | {source: 'layout'; at: string; review: StoredReview} | {source: 'simulation'; at: string; review: StoredCard};
/** Live messages come in groups: connecting replays the past ones. One reload answers all of them. */
const COLLECT_MS = 250;
const newestFirst = (a: InboxItem, b: InboxItem) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0);
const STATUS_OPTIONS = [
  { value: 'PENDING', label: 'Pending' },
  { value: '', label: 'All history' },
  ...['APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'SUPERSEDED'].map(value => ({ value, label: value })),
];
const DECISION_OPTIONS = [
  { value: 'APPROVE', label: 'Approve' },
  { value: 'REJECT', label: 'Reject' },
];
export function ApprovalInbox() {
  const statusId = useId();
  const [params, setParams] = useSearchParams();
  const id = params.get('request');
  const artifact = params.get('artifact');
  const [state, setState] = useState('PENDING');
  const [page, setPage] = useState(0);
  const [items, setItems] = useState<Approval[]>([]);
  const [praxis, setPraxis] = useState<PendingPraxisApproval[]>([]);
  const [praxisNotice, setPraxisNotice] = useState('');
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [cards, setCards] = useState<InboxCard[]>([]);
  const [cardOutcomes, setCardOutcomes] = useState<Record<string, CardOutcome[]>>({});
  const [cardNotice, setCardNotice] = useState('');
  const [layouts, setLayouts] = useState<StoredReview[]>([]);
  const [layoutNotice, setLayoutNotice] = useState('');
  const [simulations, setSimulations] = useState<StoredCard[]>([]);
  // Survives the reload that follows a Praxis decision; the decided row itself is gone by then.
  const [outcome, setOutcome] = useState<{text: string; conflict: boolean}>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  // The next load was asked for by a live message, not by the reviewer, who may be typing a reason.
  const live = useRef(false);
  // Praxis approvals are pending by definition, so they join the pending filter on its first page.
  const withPraxis = state === 'PENDING' && page === 0;
  useEffect(() => {
    const controller = new AbortController();
    // A live reload replaces what is shown only by what it got, so that a failure hides no pending approval.
    if (!live.current) {setLoading(true); setError(''); setItems([]); setPraxis([]); setPraxisNotice(''); setProposals([]); setCards([]); setCardNotice(''); setLayouts([]); setLayoutNotice(''); setSimulations([]);}
    live.current = false;
    const workflow = listApprovals(state, page, controller.signal).then(found => {if (!controller.signal.aborted) {setItems(found); setError('');}}).catch(e => {if (!controller.signal.aborted) setError(e.message);});
    // Praxis never blocks workflow approvals: not configured is an empty list, a failure is a notice.
    const tasks = !withPraxis ? Promise.resolve() : praxisApi.pendingApprovals().then(result => {
      if (controller.signal.aborted) return;
      setPraxis(result.approvals);
      setPraxisNotice(result.complete ? '' : 'Some Praxis tasks could not be checked for approvals. Refresh to try again.');
    }).catch(e => {if (!controller.signal.aborted) setPraxisNotice(`Praxis approvals could not be loaded: ${e instanceof Error ? e.message : 'unknown error'}`);});
    const typed = !withPraxis ? Promise.resolve() : inboxCards.open(controller.signal)
      .then(found => {if (!controller.signal.aborted) {setCards(found.cards); setCardOutcomes(found.outcomes); setCardNotice('');}})
      .catch(() => {if (!controller.signal.aborted) setCardNotice('Cards of other systems could not be loaded. Refresh to try again.');});
    // What could not be loaded must not look like nothing waiting.
    const local = !withPraxis ? Promise.resolve() : localReviews.open(controller.signal)
      .then(found => {if (!controller.signal.aborted) {setProposals(found.proposals); setLayouts(found.layouts); setLayoutNotice('');
        // An unchanged card stays the same object, so that a live reload does not restart a run somebody has rewound.
        setSimulations(shown => found.simulations.map(card => shown.find(old => old.key === card.key && old.artifactSha256 === card.artifactSha256) ?? card));}})
      .catch(() => {if (!controller.signal.aborted) setLayoutNotice('Agent proposals, layout reviews and simulations could not be loaded. Refresh to try again.');});
    void Promise.all([workflow, tasks, typed, local]).finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [state, page, refresh, withPraxis]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => {timer ??= setTimeout(() => {timer = undefined; live.current = true; setRefresh(n => n + 1);}, COLLECT_MS);};
    // A proposal made or decided elsewhere (another device, the agent) arrives over the state queue.
    const stopState = webSocketService.subscribeState(update => {
      if (update.namespace === PROPOSAL_NAMESPACE || update.namespace === LAYOUT_REVIEW_NAMESPACE || update.namespace === SIMULATION_CARD_NAMESPACE) reload();
    });
    // Praxis staged an effect, or somebody decided about one.
    const stopPraxis = webSocketService.subscribePraxis(event => {if (event.type.startsWith('effect.')) reload();});
    return () => {clearTimeout(timer); stopState(); stopPraxis();};
  }, []);
  // A signed decision about an effect is made on its card, which also shows the checks of its task. Without a
  // signing key only Praxis itself can record the decision.
  const effectOf = (card: InboxCard) => card.source === 'praxis' ? praxis.find(approval => approval.effectId === card.externalId) : undefined;
  const unsigned = praxis.filter(approval => !approval.signed || !cards.some(card => effectOf(card) === approval));
  const everything: InboxItem[] = [
    ...items.map(approval => ({source: 'workflow' as const, at: approval.createdAt, approval})),
    ...unsigned.map(approval => ({source: 'praxis' as const, at: approval.requestedAt ?? approval.submittedAt ?? '', approval})),
    ...cards.filter(card => !unsigned.some(approval => effectOf(card) === approval)).map(card => ({source: 'card' as const, at: card.updatedAt, card})),
    ...proposals.map(proposal => ({source: 'agent' as const, at: proposal.createdAt, proposal})),
    ...layouts.map(review => ({source: 'layout' as const, at: review.value.createdAt, review})),
    ...simulations.map(review => ({source: 'simulation' as const, at: review.value.createdAt, review})),
  ].sort(newestFirst);
  const merged = artifact ? everything.filter(entry => entry.source === 'card' && isAbout(entry.card, artifact)) : everything;
  const decided = (text: string, conflict?: boolean) => {setOutcome({text, conflict: Boolean(conflict)}); setRefresh(n => n + 1); window.dispatchEvent(new Event(INBOX_DECIDED));};
  return <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
    <h1 className="text-xl font-semibold">Decisions</h1>
    {id ? <ApprovalDetail key={id} id={id} onBack={() => {setParams({}); setRefresh(n => n + 1);}} /> : <>
      <div className="my-5 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1 text-sm"><label htmlFor={statusId}>Status</label><Combobox id={statusId} className="min-w-40" options={STATUS_OPTIONS} value={state} onValueChange={next => {setState(next); setPage(0); setOutcome(undefined);}} /></div>
        <button className={field} onClick={() => setRefresh(n => n + 1)}>Refresh</button>
      </div>
      {artifact && <p className="my-2 flex flex-wrap items-center gap-3 text-sm"><span className="break-all">Only what is about {artifact}</span><button className={field} onClick={() => setParams({})}>Show everything</button></p>}
      {error && <p role="alert">{error}</p>}
      {outcome && <p role={outcome.conflict ? 'alert' : 'status'} className="my-2">{outcome.text}</p>}
      {praxisNotice && <p role="status" className="my-2 text-sm">{praxisNotice}</p>}
      {cardNotice && <p role="status" className="my-2 text-sm">{cardNotice}</p>}
      {layoutNotice && <p role="status" className="my-2 text-sm">{layoutNotice}</p>}
      {loading ? <p role="status">Loading approvals…</p> : !merged.length ? <p role="status">{artifact ? 'No open decision about this artifact.' : 'No approvals match this filter.'}</p> : <ul className="divide-y divide-border border-y border-border">
        {merged.map(entry => entry.source === 'card'
          ? (isBasanosTriageCard(entry.card)
            ? <BasanosFindingTriageCard key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} about={effectOf(entry.card) && <PraxisChecks approval={effectOf(entry.card)!} />} outcomes={cardOutcomes[entry.card.kind] ?? []} onDecided={decided} />
            : isDomainIAlphaReviewCard(entry.card)
            ? <DomainIAlphaReviewCard key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} about={effectOf(entry.card) && <PraxisChecks approval={effectOf(entry.card)!} />} outcomes={cardOutcomes[entry.card.kind] ?? []} onDecided={decided} />
            : isDomainIVSignoffCard(entry.card)
            ? <DomainIVSignoffCard key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} about={effectOf(entry.card) && <PraxisChecks approval={effectOf(entry.card)!} />} outcomes={cardOutcomes[entry.card.kind] ?? []} onDecided={decided} />
            : entry.card.kind === 'career_takeover'
            ? <CareerTakeoverCard key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} onDecided={decided} />
            : isJobApplicationPreviewCard(entry.card)
            ? <JobApplicationPreviewCard key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} outcomes={cardOutcomes[entry.card.kind] ?? []} onDecided={decided} />
            : isChoraMissingParamsCard(entry.card)
            ? <ChoraMissingParamsCard key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} about={effectOf(entry.card) && <PraxisChecks approval={effectOf(entry.card)!} />} outcomes={cardOutcomes[entry.card.kind] ?? []} onDecided={decided} />
            : <InboxCardItem key={`card-${entry.card.id}-${entry.card.revision}`} card={entry.card} about={effectOf(entry.card) && <PraxisChecks approval={effectOf(entry.card)!} />} outcomes={cardOutcomes[entry.card.kind] ?? []} onDecided={decided} />)
          : entry.source === 'layout'
          ? <LayoutReviewItem key={`layout-${entry.review.key}`} review={entry.review} onDecided={decided} />
          : entry.source === 'simulation'
          ? <SimulationCardItem key={`simulation-${entry.review.key}-${entry.review.artifactSha256}`} review={entry.review} onDecided={decided} />
          : entry.source === 'agent'
          ? <AgentProposalItem key={`agent-${entry.proposal.id}`} proposal={entry.proposal} onDecided={decided} />
          : entry.source === 'praxis'
          ? <PraxisApprovalItem key={`praxis-${entry.approval.processId}-${entry.approval.effectId}-${entry.approval.version}-${entry.approval.attemptId}`} approval={entry.approval} onDecided={decided} />
          : <li key={entry.approval.id} className="py-4"><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Workflow approval</p>
            <Link className="font-medium underline" to={`?request=${encodeURIComponent(entry.approval.id)}`}>{entry.approval.blueprintName || 'Blueprint approval'}</Link>
            <p className="mt-1 text-sm">{entry.approval.state} · Requested by user {entry.approval.requester}</p>
            <p className="text-sm text-muted-foreground">{Date.parse(entry.approval.expiresAt) <= Date.now() ? 'Expiry reached' : 'Due'}: <time dateTime={entry.approval.expiresAt}>{date(entry.approval.expiresAt)}</time></p>
          </li>)}
      </ul>}
      <nav aria-label="Approval pages" className="mt-4 flex flex-wrap items-center gap-3"><button className={field} disabled={page === 0 || loading} onClick={() => setPage(n => n - 1)}>Previous</button><span>Page {page + 1}</span><button className={field} disabled={items.length < 25 || loading} onClick={() => setPage(n => n + 1)}>Next</button></nav>
    </>}
  </main>;
}
/**
 * A pending Praxis approval, decided in place. The decision is bound to the effect's
 * version and the attempt it was proposed in; if the task moved on, Praxis answers 409
 * and the inbox reloads so the reviewer sees the current approval before deciding again.
 */
function PraxisApprovalItem({approval, onDecided}: {approval: PendingPraxisApproval; onDecided: (text: string, conflict?: boolean) => void}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reasonId = `praxis-reason-${approval.processId}-${approval.effectId}`;
  async function decide(approved: boolean) {
    if (busy || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      await praxisApi.decide(approval.processId, {effect_id: approval.effectId, version: approval.version, attempt_id: approval.attemptId}, approved, reason.trim());
      const signed = approval.signed ? ' The signed decision is kept with the task as evidence.' : '';
      onDecided((approved ? 'Approved in Praxis.' : 'Rejected in Praxis.') + signed);
    } catch (e) {
      if (e instanceof PraxisError && e.status === 409) {
        onDecided(`Praxis refused the decision on "${approval.title}" because the task moved on since it was loaded (${e.code}). ${e.message} Review the refreshed approval before deciding again.`, true);
      } else setError(e instanceof Error ? e.message : 'Unable to record decision.');
    } finally {setBusy(false);}
  }
  return <li className="py-4">
    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Praxis task approval</p>
    <p className="font-medium">{approval.title}</p>
    {approval.summary && <p className="mt-1 text-sm">Task: {approval.summary}</p>}
    <p className="text-sm text-muted-foreground">{approval.reversible ? 'Reversible' : 'Not reversible'} · version {approval.version}
      {approval.requestedAt && <> · Requested <time dateTime={approval.requestedAt}>{date(approval.requestedAt)}</time></>}
      {approval.signed && <> · Decision signed by Modulo</>}</p>
    {approval.capability && <p className="mt-1 text-sm">Grants: one <code>{approval.capability.kind}</code> to <code>{approval.capability.target}</code>{approval.capability.irreversible ? ' (cannot be undone)' : ''}</p>}
    <PraxisChecks approval={approval} />
    {approval.payloadPreview !== undefined && <details className="mt-2 max-w-xl">
      <summary className="cursor-pointer text-sm">Payload{approval.payloadTruncated ? ' (shortened)' : ''}</summary>
      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">{approval.payloadPreview}</pre>
    </details>}
    {error && <p role="alert" className="my-2">{error}</p>}
    <label htmlFor={reasonId} className="mt-2 block text-sm">Reason (required, sent to Praxis)</label>
    <textarea id={reasonId} className={`${field} min-h-16 w-full max-w-xl`} value={reason} maxLength={2000} disabled={busy} onChange={e => setReason(e.target.value)} />
    <div className="mt-2 flex gap-2">
      <button className={field} disabled={busy || !reason.trim()} onClick={() => void decide(true)}>Approve</button>
      <button className={field} disabled={busy || !reason.trim()} onClick={() => void decide(false)}>Reject</button>
    </div>
  </li>;
}
/** What a reviewer has to know about the task behind an effect. */
function PraxisChecks({approval}: {approval: PendingPraxisApproval}) {
  return <>
    {approval.verification && <p className="mt-1 text-sm">Result verification: {verificationLabel(approval.verification)}</p>}
    {Boolean(approval.verification?.proofs?.length) && <ProofFreshness proofs={approval.verification!.proofs!} />}
  </>;
}
type Proof = NonNullable<NonNullable<PendingPraxisApproval['verification']>['proofs']>[number];
const FRESHNESS: Record<string, string> = {FRESH:'Fresh', STALE:'Stale: the code changed since this proof', UNCHECKED:'Not confirmed for this code'};
const PROOF_STATUS: Record<string, string> = {PROVEN_UNBOUNDED:'proven', VERIFIED_BOUNDED:'verified within bounds', REFUTED:'refuted', UNKNOWN_OR_TIMEOUT:'no result (unknown or timed out)'};
/** What Logos said about the formal proofs behind the task. Praxis approves nothing by itself without them. */
function ProofFreshness({proofs}: {proofs: Proof[]}) {
  const open = proofs.filter(proof => !proof.passed).length;
  return <section aria-label="Formal proofs" className="mt-2 max-w-xl rounded border p-2 text-sm">
    <p className="font-medium">{open ? 'Formal proofs need your judgement' : 'Formal proofs are fresh and hold'}</p>
    <dl className="mt-1">{proofs.map(proof => <div key={proof.id} className="flex flex-wrap gap-x-2">
      <dt><code>{proof.id}</code></dt>
      <dd>{FRESHNESS[proof.freshness] ?? 'Not confirmed for this code'} · {PROOF_STATUS[proof.status] ?? 'no result (unknown or timed out)'}
        {proof.receipt && <> · receipt <code title={proof.receipt}>{proof.receipt.slice(7, 19)}</code></>}</dd>
    </div>)}</dl>
  </section>;
}
function verificationLabel(verification: NonNullable<PendingPraxisApproval['verification']>): string {
  if (!verification.available) return 'not available yet';
  if (verification.approved) return 'approved';
  const failures = verification.requiredFailures ?? [];
  return failures.length ? `not approved (${failures.join(', ')})` : 'not approved';
}
/**
 * A change an agent proposed through modulo_mcp. Applying writes it only if its target is still
 * at the version the agent read; otherwise the server records a conflict and nothing is overwritten.
 */
function AgentProposalItem({proposal, onDecided}: {proposal: AgentProposal; onDecided: (text: string, conflict?: boolean) => void}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reasonId = `proposal-reason-${proposal.id}`;
  async function decide(apply: boolean) {
    if (busy || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      const {value: result, receipt} = await localReviews.resolve<AgentProposal>('agent_proposal', proposal.id, proposal.artifactSha256, apply, reason.trim());
      if (result.status === 'conflict') {
        onDecided(`Not applied: "${proposal.summary}" was proposed for an older version and the target has changed since (${result.outcome?.reason ?? 'conflict'}). Nothing was overwritten.`, true);
      } else onDecided(`${apply ? 'Applied' : 'Rejected'}: ${proposal.summary}${receipt ? ' (signed)' : ''}`);
    } catch (e) {
      if (e instanceof InboxCardError && e.status === 409) onDecided(`${proposal.summary}: ${e.message}`, true);
      else setError(e instanceof Error ? e.message : 'Unable to decide the proposal.');
    } finally {setBusy(false);}
  }
  return <li className="py-4">
    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Agent proposal</p>
    <p className="font-medium">{proposal.summary}</p>
    <p className="mt-1 text-sm">{describeTarget(proposal)}</p>
    <p className="text-sm text-muted-foreground">From {proposal.agent} · <time dateTime={proposal.createdAt}>{date(proposal.createdAt)}</time></p>
    <details className="mt-2 max-w-xl">
      <summary className="cursor-pointer text-sm">Proposed change</summary>
      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">{JSON.stringify(proposal.payload, null, 2)}</pre>
    </details>
    {error && <p role="alert" className="my-2">{error}</p>}
    <label htmlFor={reasonId} className="mt-2 block text-sm">Reason (required, part of the signed decision)</label>
    <textarea id={reasonId} className={`${field} min-h-16 w-full max-w-xl`} value={reason} maxLength={2000} disabled={busy} onChange={e => setReason(e.target.value)} />
    <div className="mt-2 flex gap-2">
      <button className={field} disabled={busy || !reason.trim()} onClick={() => void decide(true)}>Apply</button>
      <button className={field} disabled={busy || !reason.trim()} onClick={() => void decide(false)}>Reject</button>
    </div>
  </li>;
}
function ApprovalDetail({id,onBack}: {id: string; onBack: () => void}) {
  const decisionId = useId();
  const [request, setRequest] = useState<Approval>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [evidence, setEvidence] = useState<{digest: string; summary: Approval['summary']}>();
  const [outcome, setOutcome] = useState('APPROVE');
  const [comment, setComment] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const submission = useRef(false);
  const receipt = useRef<{payload: string; key: string}>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    getApproval(id, controller.signal).then(setRequest).catch(e => {if (!controller.signal.aborted) setError(e.message);});
    const interval = window.setInterval(() => {getApproval(id, controller.signal).then(setRequest).catch(e => {if (!controller.signal.aborted && e instanceof ApprovalError && e.status === 404) {setRequest(undefined); setError(e.message);}});}, 10000);
    heading.current?.focus();
    return () => {controller.abort(); window.clearInterval(interval);};
  }, [id]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!request || !confirmed || submission.current) return;
    submission.current = true; setBusy(true); setError('');
    const payload = JSON.stringify([request.revision,outcome,comment]);
    if (receipt.current?.payload !== payload) receipt.current = {payload,key:crypto.randomUUID()};
    try {
      const decision = await decideApproval(request,outcome,comment,receipt.current.key);
      setNotice(`Decision recorded: ${decision.state}. Workflow continuation is queued.`); setConfirmed(false);
      setRequest(await getApproval(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to record decision.');
      if (e instanceof ApprovalError && [404,409].includes(e.status)) {
        setConfirmed(false);
        try {setRequest(await getApproval(id));} catch {setRequest(undefined);}
      }
    } finally {submission.current = false; setBusy(false);}
  }
  async function exportSignature(decision: string) {
    try {
      const envelope = await getDecisionSignature(id, decision);
      const url = URL.createObjectURL(new Blob([JSON.stringify(envelope,null,2)],{type:'application/json'}));
      const link = document.createElement('a'); link.href=url; link.download=`approval-${decision}.json`;link.click();
      window.setTimeout(() => URL.revokeObjectURL(url),1000);
      setNotice('Signature exported. Verify it locally with the approval verifier and a trusted key fingerprint.');
    } catch (e) {setError(e instanceof Error ? e.message : 'Unable to export signature.');}
  }
  const bytes = new TextEncoder().encode(comment.normalize('NFC')).length;
  return <section className="mt-4">
    <button className={field} onClick={onBack}>Back to approvals</button>
    <h2 ref={heading} tabIndex={-1} className="my-4 text-lg font-medium">{request?.blueprintName || 'Approval request'}</h2>
    {error && <p role="alert" className="my-3">{error}</p>}{notice && <p role="status" className="my-3">{notice}</p>}
    {!request ? !error && <p role="status">Loading request…</p> : <>
      <dl className="grid grid-cols-1 gap-2 border-y border-border py-4 sm:grid-cols-2">
        <div><dt className="text-sm text-muted-foreground">Status</dt><dd>{request.state}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Workflow</dt><dd aria-live="polite">{request.runState || "Unavailable"}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Requester</dt><dd>User {request.requester}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Expires</dt><dd><time dateTime={request.expiresAt}>{date(request.expiresAt)}</time></dd></div>
        <div><dt className="text-sm text-muted-foreground">Reviewer</dt><dd>User {request.reviewer}</dd></div>
      </dl>
      <h3 className="mt-5 font-medium">Allowed context</h3><p className="my-2 break-words">{request.summary.message}</p>
      <p className="text-sm text-muted-foreground">Omitted: {request.summary.omissions?.join(', ') || 'Raw input values and note contents'}.</p>
      <details className="my-3"><summary className="cursor-pointer underline">Evidence digest</summary><code className="block break-all py-2 text-xs">{request.evidenceDigest}</code><p className="text-sm">This digest identifies the evidence. It is not a cryptographic signature.</p></details>
      <button className="text-sm underline" onClick={() => {getApprovalEvidence(id).then(setEvidence).catch(e => setError(e.message));}}>Open safe evidence summary</button>
      {evidence && <section aria-label="Safe evidence summary" className="my-3 border-l-2 border-border pl-3"><p>{evidence.summary.message}</p><p className="break-all text-xs">{evidence.digest}</p><p>Raw values and note contents omitted.</p></section>}
      {request.hasReport&&<AuditReportArtifact requestId={id}/>}
      {request.runId && <p className="mt-2"><Link className="underline" to={`/app/executions?run=${encodeURIComponent(request.runId)}`}>View workflow run</Link></p>}
      {request.canDecide ? <form onSubmit={submit} className="mt-6 max-w-xl space-y-4">
        <fieldset disabled={busy} className="space-y-4"><legend className="font-medium">Your decision</legend>
          <div className="flex flex-col gap-1"><label htmlFor={decisionId}>Decision</label><Combobox id={decisionId} disabled={busy} className="w-full" options={DECISION_OPTIONS} value={outcome} onValueChange={next => {setOutcome(next); setConfirmed(false);}} /></div>
          <label className="flex flex-col gap-1">Reason {outcome === 'REJECT' ? '(required)' : '(optional)'}<textarea className={`${field} min-h-24 w-full`} value={comment} required={outcome === 'REJECT'} aria-describedby="comment-limit" onChange={e => {setComment(e.target.value); setConfirmed(false);}} /></label>
          <p id="comment-limit" className="text-sm">{bytes} / 4096 bytes. Your reason becomes part of the decision history.</p>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I confirm this {outcome === 'APPROVE' ? 'approval' : 'rejection'} for this request.</label>
          <button className={field} disabled={!confirmed || bytes > 4096 || (outcome === 'REJECT' && !comment.trim())} type="submit">{busy ? 'Recording decision…' : 'Record decision'}</button>
        </fieldset>
      </form> : <p role="status" className="my-5">{request.state === 'PENDING' ? 'This request is not currently available for your decision.' : 'This request is resolved. Further decisions are disabled.'}</p>}
      <h3 className="mt-6 font-medium">Decision history</h3>
      {request.decisions.length ? <ul className="divide-y divide-border">{request.decisions.map(decision => <li key={decision.id} className="py-3"><p>{decision.outcome} by user {decision.actor_ref} · {date(decision.decided_at)}</p><p className="whitespace-pre-wrap break-words">{decision.comment_text}</p><p className="text-sm">{signatureLabel(decision.signature_state)} · Not anchored</p><button className="text-sm underline" onClick={() => exportSignature(decision.id)}>Export decision signature</button></li>)}</ul> : <p className="mt-2 text-sm">No human decision recorded.</p>}
      <h3 className="mt-5 font-medium">Request history</h3><ol className="mt-2 space-y-2 text-sm">{request.events.map((event,index) => <li key={index}>{event.state} · {date(event.created_at)}{event.actor_ref && ` · User ${event.actor_ref}`}</li>)}</ol>
    </>}
  </section>;
}
