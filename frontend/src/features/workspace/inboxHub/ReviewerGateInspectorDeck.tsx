import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Banknote,
  BookCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Cpu,
  FileCode2,
  GitBranch,
  KeyRound,
  Lock,
  Mail,
  MessageSquareWarning,
  RefreshCw,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  EmptyState,
  Input,
  Label,
  Progress,
  Separator,
  Textarea,
  cn,
} from '@/ui';
import {
  enclaveMetaFor,
  gateDescriptorFor,
  isOpsecAirlockGreen,
  type BoundaryItem,
  type CrmContact,
  type GateVerdict,
  type TlpLevel,
} from './inboxHubModel';
import { OpsecAirlockChecklist } from './OutboundOpsecAirlock';

export interface ArtifactDriftError {
  code?: number;
  message: string;
  expectedSha256?: string;
  actualSha256?: string;
  detectedAt?: string;
}

export interface GateDecisionRequest {
  item: BoundaryItem;
  verdict: GateVerdict;
  anchorRef?: string;
  comment?: string;
  waiverJustification?: string;
  dualCheckConfirmed?: boolean;
}

export interface ReviewerGateInspectorDeckProps {
  item: BoundaryItem | null;
  contact?: CrmContact | null;
  driftError?: ArtifactDriftError | null;
  onDecide?: (request: GateDecisionRequest) => Promise<void> | void;
  onScrubMetadata?: (item: BoundaryItem) => Promise<void> | void;
  onRefreshItem?: (itemId: string) => Promise<void> | void;
  onDismissDrift?: (itemId: string) => void;
  deciding?: boolean;
  scrubbing?: boolean;
  steerOpenTrigger?: number;
  className?: string;
}

function readStr(payload: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = payload[key];
    if (typeof val === 'string' && val.trim().length > 0) return val;
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return undefined;
}

function readNum(payload: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = payload[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function readBool(payload: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const val = payload[key];
    if (typeof val === 'boolean') return val;
  }
  return undefined;
}

function readStringArray(payload: Record<string, unknown>, ...keys: string[]): string[] {
  for (const key of keys) {
    const val = payload[key];
    if (Array.isArray(val)) {
      return val
        .map((entry) => {
          if (typeof entry === 'string') return entry;
          if (entry && typeof entry === 'object') {
            const obj = entry as Record<string, unknown>;
            const text = obj.text ?? obj.clause ?? obj.label ?? obj.name;
            if (typeof text === 'string') return text;
          }
          return null;
        })
        .filter((s): s is string => Boolean(s));
    }
  }
  return [];
}

interface ChecklistRow {
  label: string;
  passed: boolean;
}

function readChecklist(payload: Record<string, unknown>, ...keys: string[]): ChecklistRow[] {
  for (const key of keys) {
    const val = payload[key];
    if (!Array.isArray(val)) continue;
    const rows: ChecklistRow[] = [];
    for (const entry of val) {
      if (typeof entry === 'string') {
        rows.push({ label: entry, passed: true });
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const label =
          (typeof obj.clause === 'string' && obj.clause) ||
          (typeof obj.text === 'string' && obj.text) ||
          (typeof obj.name === 'string' && obj.name) ||
          (typeof obj.id === 'string' && obj.id) ||
          '';
        if (label) {
          const passed =
            typeof obj.passed === 'boolean'
              ? obj.passed
              : typeof obj.verified === 'boolean'
                ? obj.verified
                : typeof obj.done === 'boolean'
                  ? obj.done
                  : true;
          rows.push({ label, passed });
        }
      }
    }
    return rows;
  }
  return [];
}

function truncateDigest(hash?: string, head = 12, tail = 6): string {
  if (!hash) return '—';
  if (hash.length <= head + tail + 2) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

function tlpTone(tlp: TlpLevel): string {
  switch (tlp) {
    case 'TLP:RED':
      return 'border-destructive/35 bg-destructive/15 text-destructive';
    case 'TLP:AMBER':
      return 'border-warning/35 bg-warning/15 text-warning';
    case 'TLP:CLEAR':
    default:
      return 'border-success/35 bg-success/15 text-success';
  }
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function MetricTile({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'success' | 'warning' | 'destructive' | 'primary';
}) {
  const toneClass =
    tone === 'success'
      ? 'text-success'
      : tone === 'warning'
        ? 'text-warning'
        : tone === 'destructive'
          ? 'text-destructive'
          : tone === 'primary'
            ? 'text-primary'
            : 'text-foreground';

  return (
    <div className="rounded border border-border bg-surface px-2.5 py-1.5">
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className={cn('mt-0.5 font-mono text-xs font-semibold break-words', toneClass)}>
        {value}
      </div>
    </div>
  );
}

export function ReviewerGateInspectorDeck({
  item,
  contact = null,
  driftError = null,
  onDecide,
  onScrubMetadata,
  onRefreshItem,
  onDismissDrift,
  deciding = false,
  scrubbing = false,
  steerOpenTrigger,
  className,
}: ReviewerGateInspectorDeckProps) {
  const [detailsOpen, setDetailsOpen] = useState(Boolean(driftError));
  const [steerOpen, setSteerOpen] = useState(false);
  const [anchorRef, setAnchorRef] = useState('');
  const [steerComment, setSteerComment] = useState('');
  const [waiverJustification, setWaiverJustification] = useState('');
  const [financeDualChecked, setFinanceDualChecked] = useState(false);

  const itemId = item?.itemId ?? null;

  useEffect(() => {
    setSteerOpen(false);
    setAnchorRef('');
    setSteerComment('');
    setWaiverJustification('');
    setFinanceDualChecked(false);
    setDetailsOpen(Boolean(driftError));
  }, [itemId, driftError]);

  useEffect(() => {
    if (driftError) {
      setDetailsOpen(true);
    }
  }, [driftError]);

  useEffect(() => {
    if (steerOpenTrigger && steerOpenTrigger > 0 && item) {
      setSteerOpen(true);
    }
  }, [steerOpenTrigger, item]);

  if (!item) {
    return (
      <aside
        data-testid="reviewer-gate-inspector-deck"
        className={cn(
          'w-full xl:w-[24rem] rounded-md border border-border bg-card p-4',
          className,
        )}
      >
        <EmptyState
          icon={<Shield className="h-5 w-5 text-muted-foreground" />}
          title="No boundary item selected"
          description="Select a governance gate, outbound quarantine item, capture, or SLA clock to inspect details."
        />
      </aside>
    );
  }

  const descriptor = gateDescriptorFor(item.sourcePluginId);
  const enclaveMeta = enclaveMetaFor(item.custodyTier);
  const payload = item.gatePayload ?? {};
  const pluginNum = descriptor.pluginNumber;

  const isFinanceGate =
    item.sourcePluginId === 'inbox.financial_commitment_gate' || pluginNum === '#053';
  const isOutboundGate =
    item.streamKind === 'outbound_quarantine' ||
    item.sourcePluginId === 'inbox.outbound_comms_gate' ||
    pluginNum === '#052';
  const isDecisionItem =
    item.streamKind === 'reviewer_gate' || item.streamKind === 'outbound_quarantine';

  const airlockGreen = isOpsecAirlockGreen(item.opsecPreflight);
  const hasDrift = Boolean(driftError);
  const opsecBlocked = isOutboundGate && !airlockGreen;
  const financeDualBlocked = isFinanceGate && !financeDualChecked;

  const signDisabled = deciding || hasDrift || opsecBlocked || financeDualBlocked;

  let signBlockedReason: string | null = null;
  if (hasDrift) {
    signBlockedReason = 'Locked by 409 ArtifactDrift — verify updated digest before signing.';
  } else if (opsecBlocked) {
    signBlockedReason = 'Locked by OPSEC Airlock (#187 / #073 / #082) — clear blockers first.';
  } else if (financeDualBlocked) {
    signBlockedReason = 'Confirm #053 dual-check before signing financial commitment.';
  }

  const rawDiffText = readStr(payload, 'rawDiff', 'raw_diff', 'diff');

  async function handleSignRelease() {
    if (!item || !onDecide || signDisabled) return;
    const trimmedWaiver = waiverJustification.trim();
    const verdict: GateVerdict =
      pluginNum === '#045' && trimmedWaiver.length > 0 ? 'waived_signed' : 'approved_signed';
    await onDecide({
      item,
      verdict,
      waiverJustification: trimmedWaiver || undefined,
      dualCheckConfirmed: isFinanceGate ? financeDualChecked : undefined,
    });
  }

  async function handleSubmitSteer(e: React.FormEvent) {
    e.preventDefault();
    if (!item || !onDecide || !steerComment.trim() || deciding) return;
    await onDecide({
      item,
      verdict: 'changes_requested',
      anchorRef: anchorRef.trim() || undefined,
      comment: steerComment.trim(),
    });
    setSteerOpen(false);
    setAnchorRef('');
    setSteerComment('');
  }

  async function handleAbortHold() {
    if (!item || !onDecide || deciding) return;
    await onDecide({
      item,
      verdict: 'quarantine_aborted',
    });
  }

  function renderBespokeGateCard(currentItem: BoundaryItem) {
    switch (pluginNum) {
      case '#045': {
        const cvssVector = readStr(payload, 'cvssVector', 'cvss_vector', 'vector') ?? '—';
        const cvssScore = readStr(payload, 'cvssScore', 'cvss_score', 'score');
        const severity = readStr(payload, 'severity', 'proposedSeverity', 'proposed_severity');
        const pocState = (
          readStr(payload, 'pocReproduction', 'poc_reproduction', 'pocStatus', 'poc_status') ?? ''
        ).toLowerCase();
        const isReproduced = pocState === 'reproduced' || pocState === 'verified';
        const isChoraModel = pocState.includes('chora') || pocState.includes('model');
        const siblingHits = readNum(
          payload,
          'siblingSweepHits',
          'sibling_sweep_hits',
          'siblingHits',
        );

        return (
          <div data-testid="gate-card-045" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <ShieldAlert className="h-3.5 w-3.5 text-destructive" />
                Basanos Severity Judge
              </span>
              {severity ? (
                <Badge
                  variant="outline"
                  className="border-destructive/35 bg-destructive/15 font-mono text-[10px] uppercase text-destructive"
                >
                  {severity}
                  {cvssScore ? ` · ${cvssScore}` : ''}
                </Badge>
              ) : null}
            </div>

            <div className="rounded border border-border bg-surface px-2.5 py-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                CVSS 4.0 Vector
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-foreground break-all">
                {cvssVector}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded border border-border bg-surface px-2.5 py-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                  3-Gate PoC Status
                </div>
                <div className="mt-1">
                  <Badge
                    variant="outline"
                    className={cn(
                      'font-mono text-[10px]',
                      isReproduced
                        ? 'border-success/35 bg-success/15 text-success'
                        : isChoraModel
                          ? 'border-warning/35 bg-warning/15 text-warning'
                          : 'border-border bg-surface-2 text-muted-foreground',
                    )}
                  >
                    {isReproduced
                      ? 'reproduced'
                      : isChoraModel
                        ? 'Chora model_result'
                        : pocState || 'unverified'}
                  </Badge>
                </div>
              </div>
              <MetricTile
                label="Sibling-Sweep Hits"
                value={siblingHits !== undefined ? String(siblingHits) : '—'}
                tone={siblingHits && siblingHits > 0 ? 'warning' : 'default'}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="basanos-waiver-input" className="text-xxs text-muted-foreground">
                Phase-Waiver Justification (optional — records waived_signed)
              </Label>
              <Input
                id="basanos-waiver-input"
                data-testid="basanos-waiver-input"
                value={waiverJustification}
                onChange={(e) => setWaiverJustification(e.target.value)}
                placeholder="Document risk acceptance or phase waiver rationale…"
                className="h-7 bg-surface text-xs"
              />
            </div>
          </div>
        );
      }

      case '#046': {
        const p75NetEv = readStr(payload, 'p75NetEv', 'p75_net_ev', 'netEv', 'net_ev') ?? '—';
        const latencyDecay =
          readStr(payload, 'plusOneBlockDecay', 'plus_one_block_decay', 'latencyDecay', 'latency_decay') ??
          '—';
        const archiveRange =
          readStr(payload, 'archiveBlockRange', 'archive_block_range', 'blockRange', 'block_range') ??
          '—';
        const capsuleHash =
          readStr(payload, 'capsuleHash', 'capsule_hash', 'specHash', 'spec_hash') ??
          currentItem.artifactSha256;

        return (
          <div data-testid="gate-card-046" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <TrendingUp className="h-3.5 w-3.5 text-primary" />
              MEV Alpha Promoter
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile label="P75 Bribe-Haircut EV" value={p75NetEv} tone="success" />
              <MetricTile label="+1-Block Latency Decay" value={latencyDecay} tone="warning" />
            </div>
            <MetricTile label="Archive Block Range" value={archiveRange} />
            <div className="rounded border border-border bg-surface px-2.5 py-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                Air-Gapped Capsule Hash
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-primary break-all">
                {capsuleHash ?? '—'}
              </div>
            </div>
          </div>
        );
      }

      case '#047': {
        const tier = readStr(payload, 'blastRadiusTier', 'blast_radius_tier', 'tier') ?? 'Tier 2';
        const summary =
          readStr(payload, 'blastRadiusSummary', 'blast_radius_summary', 'blastRadius') ?? '—';
        const earsClauses = readChecklist(
          payload,
          'earsClauses',
          'ears_clauses',
          'specClauses',
          'spec_clauses',
        );
        const cpgSymbols = readNum(
          payload,
          'affectedCpgSymbols',
          'affected_cpg_symbols',
          'cpgSymbolsCount',
        );
        const worktrees = readNum(
          payload,
          'parallelWorktreeCount',
          'parallel_worktree_count',
          'parallelWorktrees',
          'worktreeCount',
        );

        return (
          <div data-testid="gate-card-047" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <GitBranch className="h-3.5 w-3.5 text-primary" />
                Change Capsule Approver
              </span>
              <Badge
                variant="outline"
                className="border-warning/35 bg-warning/15 font-mono text-[10px] text-warning"
              >
                {tier}
              </Badge>
            </div>

            <div className="rounded border border-border bg-surface px-2.5 py-1.5 text-xxs text-foreground">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground mb-0.5">
                Blast-Radius Summary
              </div>
              {summary}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label="Affected CPG Symbols"
                value={cpgSymbols !== undefined ? String(cpgSymbols) : '—'}
              />
              <MetricTile
                label="Parallel Worktrees"
                value={worktrees !== undefined ? String(worktrees) : '—'}
                tone="primary"
              />
            </div>

            <div className="rounded border border-border bg-surface px-2.5 py-2 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                EARS spec.md Clauses ({earsClauses.length})
              </div>
              {earsClauses.length === 0 ? (
                <div className="text-xxs text-muted-foreground">No EARS clauses attached.</div>
              ) : (
                <ul className="space-y-1">
                  {earsClauses.map((clause) => (
                    <li key={clause.label} className="flex items-start gap-1.5 text-xxs">
                      {clause.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                      ) : (
                        <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-destructive" />
                      )}
                      <span className="text-foreground">{clause.label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      }

      case '#048': {
        const funnelChecklist = readChecklist(
          payload,
          'funnelStages',
          'funnel_stages',
          'antiSlopFunnel',
          'anti_slop_funnel',
        );
        const passedCount =
          funnelChecklist.length > 0
            ? funnelChecklist.filter((s) => s.passed).length
            : (readNum(payload, 'antiSlopPassedStages', 'anti_slop_passed_stages') ?? 0);
        const totalStages = funnelChecklist.length > 0 ? funnelChecklist.length : 6;
        const callers = readNum(
          payload,
          'cpgTransitiveCallers',
          'cpg_transitive_callers',
          'transitiveCallers',
        );
        const p4Assumptions = readStringArray(
          payload,
          'challengedP4Assumptions',
          'challenged_p4_assumptions',
          'p4Assumptions',
        );
        const mutationRate = readNum(
          payload,
          'mutationKillRatePct',
          'mutation_kill_rate_pct',
          'mutationKillRate',
        );

        return (
          <div data-testid="gate-card-048" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Code2 className="h-3.5 w-3.5 text-primary" />
                Code Diff Arbitrator
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                Funnel {passedCount}/{totalStages}
              </span>
            </div>

            {/* 6-Stage Anti-Slop Funnel pass bar */}
            <div className="rounded border border-border bg-surface px-2.5 py-2 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                6-Stage Anti-Slop Funnel
              </div>
              <div className="grid grid-cols-6 gap-1">
                {Array.from({ length: 6 }, (_, idx) => {
                  const stage = funnelChecklist[idx];
                  const passed = stage ? stage.passed : idx < passedCount;
                  return (
                    <div
                      key={idx}
                      title={stage ? `${stage.label}: ${passed ? 'PASS' : 'FAIL'}` : `Stage ${idx + 1}`}
                      className={cn(
                        'h-2 rounded-sm',
                        passed ? 'bg-success' : 'bg-destructive/40',
                      )}
                    />
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label="CPG Transitive Callers"
                value={callers !== undefined ? String(callers) : '—'}
                tone={callers && callers > 25 ? 'warning' : 'default'}
              />
              <MetricTile
                label="Mutation Kill-Rate"
                value={mutationRate !== undefined ? `${mutationRate}%` : '—'}
                tone={
                  mutationRate === undefined
                    ? 'default'
                    : mutationRate >= 80
                      ? 'success'
                      : 'warning'
                }
              />
            </div>

            {mutationRate !== undefined ? (
              <Progress value={Math.min(100, Math.max(0, mutationRate))} className="h-1.5" />
            ) : null}

            <div className="rounded border border-border bg-surface px-2.5 py-1.5 space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                Challenged p4 Assumptions ({p4Assumptions.length})
              </div>
              {p4Assumptions.length === 0 ? (
                <div className="text-xxs text-success">0 challenged safety assumptions.</div>
              ) : (
                <ul className="space-y-0.5 text-xxs text-warning">
                  {p4Assumptions.map((assumption) => (
                    <li key={assumption} className="flex items-start gap-1">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{assumption}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      }

      case '#049': {
        const groundingPct = readNum(
          payload,
          'citationCoveragePct',
          'citation_coverage_pct',
          'groundingCoveragePct',
          'grounding_coverage',
        );
        const contradictions = readNum(
          payload,
          'unresolvedContradictions',
          'unresolved_contradictions',
          'contradictions',
        );
        const tlpClearOk =
          readBool(payload, 'tlpClearTransclusion', 'tlp_clear_transclusion') ??
          currentItem.tlp === 'TLP:CLEAR';

        return (
          <div data-testid="gate-card-049" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <BookCheck className="h-3.5 w-3.5 text-primary" />
              Epistemic Publish Gate
            </div>

            <div className="grid grid-cols-2 gap-2">
              <MetricTile
                label="Citation Grounding (INV-01)"
                value={groundingPct !== undefined ? `${groundingPct}%` : '—'}
                tone={
                  groundingPct === undefined
                    ? 'default'
                    : groundingPct >= 100
                      ? 'success'
                      : 'destructive'
                }
              />
              <MetricTile
                label="Bitemporal Contradictions"
                value={
                  contradictions !== undefined
                    ? `${contradictions} (0 req.)`
                    : '—'
                }
                tone={
                  contradictions === undefined
                    ? 'default'
                    : contradictions === 0
                      ? 'success'
                      : 'destructive'
                }
              />
            </div>

            <div
              className={cn(
                'flex items-center justify-between rounded border px-2.5 py-1.5 text-xxs',
                tlpClearOk
                  ? 'border-success/30 bg-success/10 text-success'
                  : 'border-destructive/35 bg-destructive/10 text-destructive',
              )}
            >
              <span className="font-medium">TLP:CLEAR Transclusion Check</span>
              <span className="inline-flex items-center gap-1 font-mono font-semibold">
                {tlpClearOk ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> PASS
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" /> BLOCKED
                  </>
                )}
              </span>
            </div>
          </div>
        );
      }

      case '#050': {
        const areaDelta = readStr(payload, 'areaDelta', 'area_delta') ?? '—';
        const powerDelta = readStr(payload, 'powerDelta', 'power_delta') ?? '—';
        const wns = readStr(payload, 'wnsSlack', 'wns_slack', 'wns') ?? '—';
        const tns = readStr(payload, 'tnsSlack', 'tns_slack', 'tns') ?? '—';
        const drcCount = readNum(payload, 'drcCount', 'drc_count', 'dedupDrcCount');
        const lvsCount = readNum(payload, 'lvsCount', 'lvs_count', 'dedupLvsCount');
        const irDroop = readStr(payload, 'irDroopMargin', 'ir_droop_margin', 'irDroop') ?? '—';
        const junctionTemp =
          readStr(payload, 'junctionTempMargin', 'junction_temp_margin', 'junctionTemp') ?? '—';

        return (
          <div data-testid="gate-card-050" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Cpu className="h-3.5 w-3.5 text-primary" />
              Morphe Layout Reviewer
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile label="Area PPA Delta" value={areaDelta} />
              <MetricTile label="Power PPA Delta" value={powerDelta} />
              <MetricTile label="OpenSTA WNS Slack" value={wns} />
              <MetricTile label="OpenSTA TNS Slack" value={tns} />
              <MetricTile
                label="Dedup DRC / LVS"
                value={
                  drcCount !== undefined || lvsCount !== undefined
                    ? `${drcCount ?? 0} DRC / ${lvsCount ?? 0} LVS`
                    : '—'
                }
                tone={
                  drcCount === 0 && lvsCount === 0
                    ? 'success'
                    : drcCount || lvsCount
                      ? 'destructive'
                      : 'default'
                }
              />
              <MetricTile label="Chora IR / Temp" value={`${irDroop} · ${junctionTemp}`} />
            </div>
          </div>
        );
      }

      case '#051': {
        const socketDelta =
          readStr(payload, 'socketDelta', 'socket_delta', 'policyReachabilityDiff', 'policy_reachability_diff') ??
          '—';
        const mountDelta = readStr(payload, 'mountDelta', 'mount_delta') ?? '—';
        const cgroupRamGb = readNum(payload, 'cgroupRamGb', 'cgroup_ram_gb', 'ramUsedGb');
        const budgetRamGb = readNum(
          payload,
          'physicalRamBudgetGb',
          'physical_ram_budget_gb',
          'ramBudgetGb',
        );
        const nixosGen =
          readStr(
            payload,
            'nixosGenerationHash',
            'nixos_generation_hash',
            'bootGenerationHash',
            'boot_generation',
          ) ?? '—';

        const ramPct =
          cgroupRamGb !== undefined && budgetRamGb && budgetRamGb > 0
            ? Math.min(100, Math.round((cgroupRamGb / budgetRamGb) * 100))
            : undefined;
        const ramOverBudget =
          cgroupRamGb !== undefined && budgetRamGb !== undefined && cgroupRamGb > budgetRamGb;

        return (
          <div data-testid="gate-card-051" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Server className="h-3.5 w-3.5 text-primary" />
              Oikos Rollout Gate
            </div>

            <div className="grid grid-cols-2 gap-2">
              <MetricTile label="Logos Socket Delta" value={socketDelta} />
              <MetricTile label="Logos Mount Delta" value={mountDelta} />
            </div>

            <div className="rounded border border-border bg-surface px-2.5 py-2 space-y-1.5">
              <div className="flex items-center justify-between text-xxs">
                <span className="font-mono uppercase text-[10px] text-muted-foreground">
                  4-Slice Cgroup RAM Budget
                </span>
                <span
                  className={cn(
                    'font-mono font-semibold',
                    ramOverBudget ? 'text-destructive' : 'text-success',
                  )}
                >
                  {cgroupRamGb !== undefined && budgetRamGb !== undefined
                    ? `${cgroupRamGb} / ${budgetRamGb} GiB`
                    : '—'}
                </span>
              </div>
              {ramPct !== undefined ? <Progress value={ramPct} className="h-1.5" /> : null}
            </div>

            <div className="rounded border border-border bg-surface px-2.5 py-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                nixos-rebuild boot Generation Hash
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-primary break-all">{nixosGen}</div>
            </div>
          </div>
        );
      }

      case '#052': {
        const recipient =
          readStr(payload, 'recipient', 'to', 'target') ??
          currentItem.opsecPreflight.recipientDomain ??
          '—';
        const pgpFp =
          currentItem.opsecPreflight.pgpFingerprint ??
          readStr(payload, 'pgpFingerprint', 'pgp_fingerprint');
        const recipientVerified = currentItem.opsecPreflight.recipientVerified;

        return (
          <div data-testid="gate-card-052" className="space-y-2.5">
            <div className="rounded-md border border-border bg-surface-2/60 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Mail className="h-3.5 w-3.5 text-primary" />
                  Recipient Verification
                </span>
                <Badge
                  variant="outline"
                  className={cn(
                    'font-mono text-[10px]',
                    recipientVerified
                      ? 'border-success/35 bg-success/15 text-success'
                      : 'border-warning/35 bg-warning/15 text-warning',
                  )}
                >
                  {recipientVerified ? 'Domain / PGP Verified' : 'Unverified Target'}
                </Badge>
              </div>
              <div className="font-mono text-xs text-foreground break-all">{recipient}</div>
              {pgpFp ? (
                <div className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                  <KeyRound className="h-3 w-3 text-primary" />
                  PGP {pgpFp}
                </div>
              ) : null}
            </div>

            <OpsecAirlockChecklist
              preflight={currentItem.opsecPreflight}
              tlp={currentItem.tlp}
              onScrubMetadata={onScrubMetadata ? () => onScrubMetadata(currentItem) : undefined}
              scrubbing={scrubbing}
            />
          </div>
        );
      }

      case '#053': {
        const payloadIban =
          readStr(payload, 'counterpartyIban', 'counterparty_iban', 'iban') ??
          currentItem.extractedEntities.ibans[0];
        const crmIban =
          contact?.iban ?? readStr(payload, 'crmVendorIban', 'crm_vendor_iban', 'expectedIban');
        const ibanComparable = Boolean(payloadIban && crmIban);
        const ibanMatches =
          ibanComparable &&
          payloadIban!.replace(/\s+/g, '').toUpperCase() ===
            crmIban!.replace(/\s+/g, '').toUpperCase();
        const budgetDelta =
          readStr(payload, 'budgetEnvelopeDelta', 'budget_envelope_delta', 'budgetDelta') ?? '—';
        const vatCheck =
          readStr(payload, 'vatCheck', 'vat_check', 'vatClassification', 'taxStatus') ?? '—';
        const amount =
          readStr(payload, 'amount', 'totalAmount', 'total_amount') ??
          currentItem.extractedEntities.amounts[0];

        return (
          <div data-testid="gate-card-053" className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Banknote className="h-3.5 w-3.5 text-primary" />
                Financial Commitment Gate
              </span>
              {amount ? (
                <Badge
                  variant="outline"
                  className="border-primary/35 bg-primary/10 font-mono text-[10px] text-primary"
                >
                  {amount}
                </Badge>
              ) : null}
            </div>

            <div className="rounded border border-border bg-surface p-2.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase text-muted-foreground">
                  Counterparty IBAN vs CRM (#148)
                </span>
                <Badge
                  variant="outline"
                  className={cn(
                    'font-mono text-[10px]',
                    ibanMatches
                      ? 'border-success/35 bg-success/15 text-success'
                      : ibanComparable
                        ? 'border-destructive/40 bg-destructive/15 text-destructive'
                        : 'border-warning/35 bg-warning/15 text-warning',
                  )}
                >
                  {ibanMatches ? 'IBAN MATCH' : ibanComparable ? 'IBAN MISMATCH' : 'NO CRM IBAN'}
                </Badge>
              </div>
              <div className="font-mono text-[11px] text-foreground break-all">
                Invoice: {payloadIban ?? '—'}
              </div>
              <div className="font-mono text-[11px] text-muted-foreground break-all">
                CRM Ref: {crmIban ?? '—'}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <MetricTile label="Budget Envelope Delta" value={budgetDelta} />
              <MetricTile label="VAT / Tax Check" value={vatCheck} />
            </div>

            <label className="flex items-start gap-2 rounded border border-border bg-surface px-2.5 py-2 cursor-pointer">
              <Checkbox
                data-testid="finance-dual-check-checkbox"
                checked={financeDualChecked}
                onCheckedChange={(checked) => setFinanceDualChecked(checked === true)}
                className="mt-0.5"
              />
              <span className="text-xxs text-foreground leading-snug">
                Dual-check confirmed: IBAN, budget envelope delta, and VAT classification verified
                for release (#053).
              </span>
            </label>
          </div>
        );
      }

      default: {
        // Non-gate stream items (raw_capture, comms_message, waiting_clock) or generic gate
        const entities = currentItem.extractedEntities;
        return (
          <div className="space-y-2.5 rounded-md border border-border bg-surface-2/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <FileCode2 className="h-3.5 w-3.5 text-primary" />
                {descriptor.title}
              </span>
              <Badge variant="outline" className="font-mono text-[10px]">
                {currentItem.streamKind}
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile label="Status" value={currentItem.status} />
              <MetricTile
                label="SLA / Deadline"
                value={currentItem.slaDueAt ? formatDateTime(currentItem.slaDueAt) : 'None'}
                tone={currentItem.slaDueAt ? 'warning' : 'default'}
              />
            </div>
            {entities.wikilinks.length > 0 ||
            entities.isoDates.length > 0 ||
            entities.amounts.length > 0 ||
            entities.ibans.length > 0 ? (
              <div className="rounded border border-border bg-surface px-2.5 py-2 space-y-1 text-xxs">
                <div className="font-mono text-[10px] uppercase text-muted-foreground">
                  Extracted Entities
                </div>
                {entities.wikilinks.length > 0 ? (
                  <div className="text-foreground">
                    Links: <span className="font-mono text-primary">{entities.wikilinks.join(', ')}</span>
                  </div>
                ) : null}
                {entities.isoDates.length > 0 ? (
                  <div className="text-foreground">
                    Dates: <span className="font-mono">{entities.isoDates.join(', ')}</span>
                  </div>
                ) : null}
                {entities.amounts.length > 0 ? (
                  <div className="text-foreground">
                    Amounts: <span className="font-mono">{entities.amounts.join(', ')}</span>
                  </div>
                ) : null}
                {entities.ibans.length > 0 ? (
                  <div className="text-foreground break-all">
                    IBANs: <span className="font-mono">{entities.ibans.join(', ')}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      }
    }
  }

  return (
    <aside
      data-testid="reviewer-gate-inspector-deck"
      className={cn(
        'w-full xl:w-[24rem] rounded-md border border-border bg-card flex flex-col overflow-hidden',
        className,
      )}
    >
      {/* Inspector Header */}
      <div className="border-b border-border bg-surface px-3.5 py-3 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xxs font-semibold text-primary">
              GATE {descriptor.pluginNumber}
            </span>
            <span className="text-subtle-foreground">•</span>
            <Badge variant="outline" className={cn('font-mono text-[10px]', tlpTone(item.tlp))}>
              {item.tlp}
            </Badge>
          </div>
          <span className="font-mono text-[10px] text-muted-foreground">
            {enclaveMeta.shortLabel}
          </span>
        </div>

        <h3 className="text-sm font-semibold text-foreground leading-snug">{item.title}</h3>
        {item.summaryPreview ? (
          <p className="text-xxs text-muted-foreground leading-relaxed">{item.summaryPreview}</p>
        ) : null}

        {item.slaDueAt || item.missionId || item.praxisBlockerCount > 0 ? (
          <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[10px] text-muted-foreground">
            {item.missionId ? <span>Mission: {item.missionId}</span> : null}
            {item.praxisBlockerCount > 0 ? (
              <span className="text-warning">Unblocks {item.praxisBlockerCount}</span>
            ) : null}
            {item.slaDueAt ? (
              <span className="inline-flex items-center gap-1 text-warning">
                <Clock className="h-3 w-3" />
                {formatDateTime(item.slaDueAt)}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Inspector Body */}
      <div className="p-3.5 space-y-3">
        {/* Prominent 409 ArtifactDrift Warning Banner */}
        {driftError ? (
          <div
            role="alert"
            data-testid="artifact-drift-banner"
            className="rounded-md border border-destructive/50 bg-destructive/15 p-3 space-y-2 text-destructive"
          >
            <div className="flex items-start gap-2">
              <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-mono text-xs font-bold uppercase tracking-wide">
                  409 ArtifactDrift Detected
                </div>
                <p className="mt-0.5 text-xxs text-destructive/90">{driftError.message}</p>
              </div>
            </div>
            {driftError.expectedSha256 || driftError.actualSha256 ? (
              <div className="rounded border border-destructive/30 bg-background/70 p-2 font-mono text-[10px] space-y-0.5 text-foreground">
                {driftError.expectedSha256 ? (
                  <div className="truncate">
                    Staged: <span className="text-muted-foreground">{driftError.expectedSha256}</span>
                  </div>
                ) : null}
                {driftError.actualSha256 ? (
                  <div className="truncate">
                    Current: <span className="text-destructive">{driftError.actualSha256}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
            {onRefreshItem || onDismissDrift ? (
              <div className="flex items-center gap-2">
                {onRefreshItem ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void onRefreshItem(item.itemId);
                    }}
                    className="h-7 gap-1 border-destructive/40 bg-background text-xxs text-foreground"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Reload Artifact
                  </Button>
                ) : null}
                {onDismissDrift ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onDismissDrift(item.itemId)}
                    className="h-7 text-xxs text-destructive hover:text-destructive"
                  >
                    Dismiss
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Bespoke Domain Gate Summary */}
        {renderBespokeGateCard(item)}

        {/* Guarantee OPSEC airlock visibility for any outbound_quarantine item using another plugin */}
        {item.streamKind === 'outbound_quarantine' && pluginNum !== '#052' ? (
          <OpsecAirlockChecklist
            preflight={item.opsecPreflight}
            tlp={item.tlp}
            onScrubMetadata={onScrubMetadata ? () => onScrubMetadata(item) : undefined}
            scrubbing={scrubbing}
          />
        ) : null}

        {/* Sender / CRM Dossier Snippet (#148) */}
        {contact ? (
          <div
            data-testid="inspector-crm-snippet"
            className="rounded-md border border-border bg-surface p-2.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <UserCheck className="h-3.5 w-3.5 text-primary" />
                Sender / CRM (#148)
              </span>
              {contact.reconnectCadenceDays ? (
                <span className="font-mono text-[10px] text-subtle-foreground">
                  {contact.reconnectCadenceDays}d cadence
                </span>
              ) : null}
            </div>
            <div className="text-xs font-semibold text-foreground">
              {contact.name}
              {contact.org ? (
                <span className="font-normal text-muted-foreground"> · {contact.org}</span>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-muted-foreground">
              {contact.email ? <span>{contact.email}</span> : null}
              {contact.matrixId ? <span>{contact.matrixId}</span> : null}
              {contact.pgpFingerprint ? (
                <span className="text-success">PGP {truncateDigest(contact.pgpFingerprint, 8, 4)}</span>
              ) : null}
            </div>
            {contact.sharedMissions.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {contact.sharedMissions.map((mission) => (
                  <Badge
                    key={mission}
                    variant="outline"
                    className="border-border bg-surface-2 font-mono text-[10px] text-foreground"
                  >
                    {mission}
                  </Badge>
                ))}
              </div>
            ) : null}
            {contact.touchpoints.length > 0 ? (
              <div className="border-t border-border pt-1 text-xxs text-muted-foreground">
                Last touch ({contact.touchpoints[0].date}): {contact.touchpoints[0].summary}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Collapsible Verification details & raw diff (auto-expands on 409 ArtifactDrift) */}
        <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              data-testid="verification-details-toggle"
              className="flex w-full items-center justify-between rounded border border-border bg-surface px-2.5 py-1.5 text-left text-xxs font-medium text-muted-foreground hover:bg-surface-2 hover:text-foreground transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                {detailsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Verification details &amp; raw diff
              </span>
              <span className="font-mono text-[10px] text-subtle-foreground">
                {truncateDigest(item.artifactSha256, 8, 4)}
              </span>
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div
              data-testid="verification-details-content"
              className="mt-1.5 rounded border border-border bg-surface p-2.5 space-y-2 text-[11px]"
            >
              <div className="space-y-1 font-mono text-[10px]">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">sourcePluginId</span>
                  <span className="text-foreground break-all text-right">
                    {item.sourcePluginId}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">tlp</span>
                  <span className="text-foreground">{item.tlp}</span>
                </div>
                <div className="space-y-0.5">
                  <div className="text-muted-foreground">artifactSha256</div>
                  <div className="rounded bg-surface-2 px-1.5 py-1 text-foreground break-all">
                    {item.artifactSha256 ?? '—'}
                  </div>
                </div>
              </div>

              {rawDiffText ? (
                <div className="space-y-1">
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    Raw Diff
                  </div>
                  <pre className="max-h-40 overflow-auto rounded border border-border bg-background p-2 font-mono text-[10px] text-foreground whitespace-pre-wrap break-words">
                    {rawDiffText}
                  </pre>
                </div>
              ) : null}

              <div className="space-y-1">
                <div className="font-mono text-[10px] uppercase text-muted-foreground">
                  Gate Payload JSON
                </div>
                <pre className="max-h-44 overflow-auto rounded border border-border bg-background p-2 font-mono text-[10px] text-muted-foreground whitespace-pre-wrap break-words">
                  {JSON.stringify(payload, null, 2)}
                </pre>
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Action Footer */}
      {isDecisionItem && onDecide ? (
        <div className="border-t border-border bg-surface px-3.5 py-3 space-y-2.5">
          {signBlockedReason ? (
            <div
              data-testid="gate-sign-locked-reason"
              className="flex items-start gap-1.5 rounded border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-xxs text-destructive"
            >
              <Lock className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{signBlockedReason}</span>
            </div>
          ) : null}

          <Button
            type="button"
            size="sm"
            data-testid="gate-sign-release-btn"
            disabled={signDisabled}
            onClick={() => {
              void handleSignRelease();
            }}
            className="w-full h-8 gap-1.5 text-xs font-semibold"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {deciding
              ? 'Signing Receipt (#044)…'
              : pluginNum === '#045' && waiverJustification.trim().length > 0
                ? '[s] Sign Waiver & Release (#044)'
                : '[s] Sign & Release (#044)'}
          </Button>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="gate-steer-toggle-btn"
              disabled={deciding}
              onClick={() => setSteerOpen((prev) => !prev)}
              className="h-7 gap-1 text-xxs"
            >
              <MessageSquareWarning className="h-3 w-3" />
              [Shift+R] Steer
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="gate-abort-hold-btn"
              disabled={deciding}
              onClick={() => {
                void handleAbortHold();
              }}
              className="h-7 gap-1 border-destructive/35 text-xxs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <XCircle className="h-3 w-3" />
              Abort / Hold
            </Button>
          </div>

          {/* Inline Line-Anchored Steering Composer */}
          {steerOpen ? (
            <form
              data-testid="gate-steer-composer"
              onSubmit={(e) => void handleSubmitSteer(e)}
              className="space-y-2 rounded-md border border-border-strong bg-card p-2.5"
            >
              <div className="text-xxs font-semibold text-foreground">
                Line-Anchored Steer / Request Changes
              </div>
              <div className="space-y-1">
                <Label htmlFor="steer-anchor-ref" className="text-[10px] text-muted-foreground">
                  Anchor Reference (file:line or clause ID)
                </Label>
                <Input
                  id="steer-anchor-ref"
                  data-testid="gate-steer-anchor-input"
                  value={anchorRef}
                  onChange={(e) => setAnchorRef(e.target.value)}
                  placeholder="e.g. spec.md:L42 or src/policy.rs:118"
                  className="h-7 bg-surface font-mono text-xxs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="steer-comment" className="text-[10px] text-muted-foreground">
                  Required Changes
                </Label>
                <Textarea
                  id="steer-comment"
                  data-testid="gate-steer-comment-input"
                  value={steerComment}
                  onChange={(e) => setSteerComment(e.target.value)}
                  rows={3}
                  placeholder="Specify exact changes required before re-submission…"
                  className="bg-surface text-xs"
                />
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSteerOpen(false)}
                  className="h-7 text-xxs"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  data-testid="gate-steer-submit-btn"
                  disabled={!steerComment.trim() || deciding}
                  className="h-7 gap-1 text-xxs"
                >
                  <Check className="h-3 w-3" />
                  Submit changes_requested
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : (
        <Separator />
      )}
    </aside>
  );
}
