import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  Filter,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { Badge, Button, EmptyState, Input, Label, Separator, Textarea, cn } from '@/ui';
import {
  enclaveMetaFor,
  evaluateLocalOpsecPreflight,
  gateDescriptorFor,
  isOpsecAirlockGreen,
  scrubOpsecPayload,
  type BoundaryItem,
  type CrmContact,
  type CustodyEnclave,
  type OpsecPreflight,
  type TlpLevel,
} from './inboxHubModel';
import {
  ReviewerGateInspectorDeck,
  type ArtifactDriftError,
  type GateDecisionRequest,
} from './ReviewerGateInspectorDeck';

export type OutboundArtifactKind =
  | 'email'
  | 'cvd_advisory'
  | 'client_invoice'
  | 'posse_post'
  | 'spec_promotion';

export interface OutboundStageDraft {
  kind: OutboundArtifactKind;
  sourcePluginId: string;
  title: string;
  recipient: string;
  tlp: TlpLevel;
  body: string;
  custodyTier: CustodyEnclave;
  opsecPreflight: OpsecPreflight;
}

export interface OpsecAirlockChecklistProps {
  preflight?: OpsecPreflight;
  tlp?: TlpLevel;
  onScrubMetadata?: () => void | Promise<void>;
  scrubbing?: boolean;
  compact?: boolean;
  className?: string;
}

export interface OutboundStageComposerProps {
  activeEnclave: CustodyEnclave;
  bloomTokens?: string[];
  onStageOutbound: (
    draft: OutboundStageDraft,
  ) => Promise<BoundaryItem | void> | BoundaryItem | void;
  onCancel?: () => void;
  submitting?: boolean;
  defaultKind?: OutboundArtifactKind;
}

export interface ApprovalsOutboundViewProps {
  activeEnclave: CustodyEnclave;
  items: BoundaryItem[];
  selectedItemId: string | null;
  onSelectItem: (itemId: string) => void;
  contacts?: CrmContact[];
  bloomTokens?: string[];
  onStageOutbound: (
    draft: OutboundStageDraft,
  ) => Promise<BoundaryItem | void> | BoundaryItem | void;
  onDecide: (params: GateDecisionRequest) => Promise<void> | void;
  onScrubOutboundItem?: (item: BoundaryItem) => Promise<void> | void;
  driftErrorByItemId?: Record<string, ArtifactDriftError | undefined>;
  onDismissDrift?: (itemId: string) => void;
  onRefreshItem?: (itemId: string) => Promise<void> | void;
  decidingItemId?: string | null;
  scrubbingItemId?: string | null;
  stagingOutbound?: boolean;
  steerOpenTrigger?: number;
}

interface OutboundKindMeta {
  id: OutboundArtifactKind;
  label: string;
  pluginBadge: string;
  sourcePluginId: string;
  recipientLabel: string;
  recipientPlaceholder: string;
  titlePlaceholder: string;
}

const OUTBOUND_KINDS: readonly OutboundKindMeta[] = [
  {
    id: 'email',
    label: 'Email',
    pluginBadge: '#147',
    sourcePluginId: 'inbox.outbound_comms_gate',
    recipientLabel: 'Recipient Email',
    recipientPlaceholder: 'contact@partner-domain.org',
    titlePlaceholder: 'Subject line for outbound message',
  },
  {
    id: 'cvd_advisory',
    label: 'CVD Advisory',
    pluginBadge: '#078',
    sourcePluginId: 'inbox.outbound_comms_gate',
    recipientLabel: 'PSIRT / Vendor Contact',
    recipientPlaceholder: 'psirt@vendor-security.io',
    titlePlaceholder: 'CVD-2026-XX advisory summary',
  },
  {
    id: 'client_invoice',
    label: 'Client Invoice',
    pluginBadge: '#116',
    sourcePluginId: 'inbox.financial_commitment_gate',
    recipientLabel: 'Billing Counterparty',
    recipientPlaceholder: 'ap@client-org.eu',
    titlePlaceholder: 'Invoice reference & milestone',
  },
  {
    id: 'posse_post',
    label: 'POSSE Post',
    pluginBadge: '#152',
    sourcePluginId: 'inbox.outbound_comms_gate',
    recipientLabel: 'Syndication Target',
    recipientPlaceholder: 'blog@public-garden.org',
    titlePlaceholder: 'Post title or short note headline',
  },
  {
    id: 'spec_promotion',
    label: 'Spec Promotion',
    pluginBadge: '#046',
    sourcePluginId: 'inbox.mev_alpha_promoter',
    recipientLabel: 'Promotion Target Enclave',
    recipientPlaceholder: 'prod-runner@internal.mesh',
    titlePlaceholder: 'Capsule / spec promotion title',
  },
] as const;

const TLP_LEVELS: readonly TlpLevel[] = ['TLP:CLEAR', 'TLP:AMBER', 'TLP:RED'];

type QueueFilter = 'all' | 'gates' | 'outbound' | 'blocked';

function tlpBadgeTone(tlp: TlpLevel): string {
  switch (tlp) {
    case 'TLP:RED':
      return 'bg-destructive/15 text-destructive border-destructive/30';
    case 'TLP:AMBER':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'TLP:CLEAR':
    default:
      return 'bg-success/15 text-success border-success/30';
  }
}

function formatShortTimestamp(iso?: string): string {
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

export function OpsecAirlockChecklist({
  preflight,
  tlp,
  onScrubMetadata,
  scrubbing = false,
  compact = false,
  className,
}: OpsecAirlockChecklistProps) {
  const airlockGreen = isOpsecAirlockGreen(preflight);
  const tlpPass = preflight?.tlpCeilingPass === true;
  const bloomClean = preflight?.bloomClean === true;
  const metadataClean = preflight?.metadataScrubbed === true;
  const bloomHits = preflight?.bloomHitCount ?? 0;
  const metadataIssues = preflight?.metadataIssues ?? [];

  return (
    <div
      data-testid="opsec-airlock-checklist"
      className={cn(
        'rounded-md border bg-surface text-foreground',
        airlockGreen ? 'border-success/35' : 'border-destructive/40',
        compact ? 'p-2.5' : 'p-3',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {airlockGreen ? (
            <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0 text-destructive" />
          )}
          <span className="font-mono text-xxs font-semibold uppercase tracking-wider text-muted-foreground truncate">
            Pre-Flight OPSEC Airlock
          </span>
        </div>
        <Badge
          variant="outline"
          data-testid="opsec-airlock-status-badge"
          className={cn(
            'font-mono text-[10px] uppercase tracking-wide shrink-0',
            airlockGreen
              ? 'bg-success/15 text-success border-success/30'
              : 'bg-destructive/15 text-destructive border-destructive/30',
          )}
        >
          {airlockGreen ? 'Airlock Green' : 'Blocked'}
        </Badge>
      </div>

      <div className="space-y-2 text-xs">
        {/* Stage 1: #187 TLP Ceiling */}
        <div
          data-testid="opsec-stage-tlp"
          className={cn(
            'flex items-start gap-2 rounded border px-2 py-1.5',
            tlpPass
              ? 'border-success/25 bg-success/5'
              : 'border-destructive/35 bg-destructive/10',
          )}
        >
          {tlpPass ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-medium text-foreground">
                <span className="font-mono text-xxs text-muted-foreground mr-1">#187</span>
                TLP Ceiling Check
              </span>
              {tlp ? (
                <span
                  className={cn(
                    'rounded border px-1 py-0.5 font-mono text-[10px]',
                    tlpBadgeTone(tlp),
                  )}
                >
                  {tlp}
                </span>
              ) : null}
            </div>
            <p
              className={cn(
                'mt-0.5 text-xxs',
                tlpPass ? 'text-muted-foreground' : 'text-destructive font-medium',
              )}
            >
              {preflight?.tlpCeilingDetail ??
                (tlpPass ? 'TLP ceiling verified' : 'Pending TLP ceiling verification')}
            </p>
          </div>
        </div>

        {/* Stage 2: #073 Airgap Bloom Filter */}
        <div
          data-testid="opsec-stage-bloom"
          className={cn(
            'flex items-start gap-2 rounded border px-2 py-1.5',
            bloomClean
              ? 'border-success/25 bg-success/5'
              : 'border-destructive/35 bg-destructive/10',
          )}
        >
          {bloomClean ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-medium text-foreground">
                <span className="font-mono text-xxs text-muted-foreground mr-1">#073</span>
                Airgap Bloom Filter
              </span>
              <span
                className={cn(
                  'font-mono text-[10px]',
                  bloomClean ? 'text-success' : 'text-destructive font-semibold',
                )}
              >
                {bloomClean ? '0 hits' : `${bloomHits} hit${bloomHits === 1 ? '' : 's'}`}
              </span>
            </div>
            <p
              className={cn(
                'mt-0.5 text-xxs',
                bloomClean ? 'text-muted-foreground' : 'text-destructive font-medium',
              )}
            >
              {bloomClean
                ? 'Zero engagement_airgap.bloom identifier leaks detected.'
                : `Blocked: ${bloomHits} restricted air-gap Bloom token${bloomHits === 1 ? '' : 's'} matched in outbound payload.`}
            </p>
          </div>
        </div>

        {/* Stage 3: #082 EXIF / GPS / Path Metadata Scrub */}
        <div
          data-testid="opsec-stage-metadata"
          className={cn(
            'flex items-start gap-2 rounded border px-2 py-1.5',
            metadataClean
              ? 'border-success/25 bg-success/5'
              : 'border-destructive/35 bg-destructive/10',
          )}
        >
          {metadataClean ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-medium text-foreground">
                <span className="font-mono text-xxs text-muted-foreground mr-1">#082</span>
                EXIF / GPS / Path Scrub
              </span>
              <span
                className={cn(
                  'font-mono text-[10px]',
                  metadataClean ? 'text-success' : 'text-destructive font-semibold',
                )}
              >
                {metadataClean ? 'Scrubbed' : `${metadataIssues.length || 1} issue(s)`}
              </span>
            </div>
            {metadataClean ? (
              <p className="mt-0.5 text-xxs text-muted-foreground">
                No EXIF/GPS tags, local host paths, or XMP author leaks found.
              </p>
            ) : (
              <div className="mt-1 space-y-1.5">
                {metadataIssues.length > 0 ? (
                  <ul className="space-y-0.5 text-xxs text-destructive">
                    {metadataIssues.map((issue) => (
                      <li key={issue} className="flex items-center gap-1">
                        <FileWarning className="h-3 w-3 shrink-0" />
                        <span>{issue}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xxs text-destructive font-medium">
                    Metadata verification has not passed yet.
                  </p>
                )}
                {onScrubMetadata ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="opsec-scrub-reverify-btn"
                    disabled={scrubbing}
                    onClick={() => {
                      void onScrubMetadata();
                    }}
                    className="h-7 gap-1.5 border-destructive/40 bg-background text-xxs text-foreground hover:bg-surface-2"
                  >
                    <Sparkles className={cn('h-3 w-3 text-primary', scrubbing && 'animate-spin')} />
                    {scrubbing ? 'Scrubbing…' : 'Scrub Metadata & Re-verify'}
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>

      {preflight?.checkedAt ? (
        <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-subtle-foreground">
          <span>INBOX-INV-03 Airlock</span>
          <span>Checked {formatShortTimestamp(preflight.checkedAt)}</span>
        </div>
      ) : null}
    </div>
  );
}

export function OutboundStageComposer({
  activeEnclave,
  bloomTokens = [],
  onStageOutbound,
  onCancel,
  submitting = false,
  defaultKind = 'email',
}: OutboundStageComposerProps) {
  const enclaveMeta = enclaveMetaFor(activeEnclave);
  const [kind, setKind] = useState<OutboundArtifactKind>(defaultKind);
  const [title, setTitle] = useState('');
  const [recipient, setRecipient] = useState('');
  const [tlp, setTlp] = useState<TlpLevel>(enclaveMeta.defaultTlp);
  const [body, setBody] = useState('');
  const [stagedFeedback, setStagedFeedback] = useState<{
    title: string;
    preflight: OpsecPreflight;
    tlp: TlpLevel;
  } | null>(null);

  const kindMeta = useMemo(
    () => OUTBOUND_KINDS.find((k) => k.id === kind) ?? OUTBOUND_KINDS[0],
    [kind],
  );

  const livePreflight = useMemo(
    () =>
      evaluateLocalOpsecPreflight({
        tlp,
        custodyTier: activeEnclave,
        body,
        recipient,
        bloomTokens,
      }),
    [tlp, activeEnclave, body, recipient, bloomTokens],
  );

  const canStage = title.trim().length > 0 && body.trim().length > 0 && !submitting;
  const liveGreen = isOpsecAirlockGreen(livePreflight);

  function handleScrubDraft() {
    setBody((prev) => scrubOpsecPayload(prev));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canStage) return;

    const draft: OutboundStageDraft = {
      kind,
      sourcePluginId: kindMeta.sourcePluginId,
      title: title.trim(),
      recipient: recipient.trim(),
      tlp,
      body,
      custodyTier: activeEnclave,
      opsecPreflight: livePreflight,
    };

    const staged = await onStageOutbound(draft);
    setStagedFeedback({
      title: staged?.title ?? draft.title,
      preflight: staged?.opsecPreflight ?? livePreflight,
      tlp: staged?.tlp ?? draft.tlp,
    });
    setTitle('');
    setRecipient('');
    setBody('');
  }

  return (
    <div
      data-testid="outbound-stage-composer"
      className="rounded-md border border-border-strong bg-card p-3.5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Lock className="h-4 w-4 text-primary shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-foreground">
              Stage Outbound to Quarantine Airlock
            </h3>
            <p className="text-xxs text-muted-foreground">
              Enclave: <span className="font-mono text-foreground">{enclaveMeta.label}</span> — all
              outbound traffic stages in quarantine before Ed25519 sign-off (#044).
            </p>
          </div>
        </div>
        {onCancel ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onCancel}
            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            aria-label="Close outbound stage composer"
          >
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>

      {/* Outbound artifact kind selector */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Outbound artifact type">
        {OUTBOUND_KINDS.map((option) => {
          const active = option.id === kind;
          return (
            <button
              key={option.id}
              type="button"
              data-testid={`outbound-kind-${option.id}`}
              onClick={() => setKind(option.id)}
              className={cn(
                'inline-flex items-center gap-1 rounded border px-2 py-1 text-xxs font-medium transition-colors',
                active
                  ? 'border-primary/50 bg-primary/15 text-primary'
                  : 'border-border bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              <span className="font-mono text-[10px] opacity-80">{option.pluginBadge}</span>
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="outbound-stage-title" className="text-xxs text-muted-foreground">
              Subject / Title
            </Label>
            <Input
              id="outbound-stage-title"
              data-testid="outbound-stage-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={kindMeta.titlePlaceholder}
              className="h-8 bg-surface text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="outbound-stage-recipient" className="text-xxs text-muted-foreground">
              {kindMeta.recipientLabel}
            </Label>
            <Input
              id="outbound-stage-recipient"
              data-testid="outbound-stage-recipient-input"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder={kindMeta.recipientPlaceholder}
              className="h-8 bg-surface text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xxs text-muted-foreground">TLP Classification (#187)</span>
          <div className="flex items-center gap-1">
            {TLP_LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                data-testid={`outbound-tlp-${level}`}
                onClick={() => setTlp(level)}
                className={cn(
                  'rounded border px-2 py-0.5 font-mono text-[10px] transition-colors',
                  tlp === level
                    ? tlpBadgeTone(level)
                    : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                )}
              >
                {level}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor="outbound-stage-body" className="text-xxs text-muted-foreground">
            Payload / Body (evaluated live against #187, #073, #082)
          </Label>
          <Textarea
            id="outbound-stage-body"
            data-testid="outbound-stage-body-input"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={4}
            placeholder="Draft outbound message, disclosure summary, invoice body, or promotion note..."
            className="bg-surface text-xs font-mono"
          />
        </div>

        <OpsecAirlockChecklist
          preflight={livePreflight}
          tlp={tlp}
          onScrubMetadata={handleScrubDraft}
          compact
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xxs text-muted-foreground">
            {liveGreen
              ? 'All 3 pre-flight checks pass — ready for Ed25519 sign-off once staged.'
              : 'Blockers active — will stage in quarantine with Sign & Release locked.'}
          </span>
          <Button
            type="submit"
            size="sm"
            data-testid="outbound-stage-submit-btn"
            disabled={!canStage}
            className="h-8 gap-1.5 text-xs"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? 'Staging…' : 'Stage into Quarantine'}
          </Button>
        </div>
      </form>

      {stagedFeedback ? (
        <div
          data-testid="outbound-post-stage-status"
          className="rounded-md border border-border bg-surface-2 p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xxs font-medium text-foreground">
              Staged in Quarantine:{' '}
              <span className="font-mono text-primary">{stagedFeedback.title}</span>
            </span>
            <button
              type="button"
              onClick={() => setStagedFeedback(null)}
              className="text-xxs text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
          <OpsecAirlockChecklist
            preflight={stagedFeedback.preflight}
            tlp={stagedFeedback.tlp}
            compact
          />
        </div>
      ) : null}
    </div>
  );
}

export function ApprovalsOutboundView({
  activeEnclave,
  items,
  selectedItemId,
  onSelectItem,
  contacts = [],
  bloomTokens = [],
  onStageOutbound,
  onDecide,
  onScrubOutboundItem,
  driftErrorByItemId = {},
  onDismissDrift,
  onRefreshItem,
  decidingItemId = null,
  scrubbingItemId = null,
  stagingOutbound = false,
  steerOpenTrigger,
}: ApprovalsOutboundViewProps) {
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);

  const actionableItems = useMemo(
    () =>
      items.filter(
        (item) =>
          item.streamKind === 'reviewer_gate' || item.streamKind === 'outbound_quarantine',
      ),
    [items],
  );

  const counts = useMemo(() => {
    let gates = 0;
    let outbound = 0;
    let blocked = 0;
    for (const item of actionableItems) {
      if (item.streamKind === 'reviewer_gate') gates += 1;
      if (item.streamKind === 'outbound_quarantine') {
        outbound += 1;
        if (!isOpsecAirlockGreen(item.opsecPreflight)) blocked += 1;
      }
    }
    return { total: actionableItems.length, gates, outbound, blocked };
  }, [actionableItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return actionableItems.filter((item) => {
      if (queueFilter === 'gates' && item.streamKind !== 'reviewer_gate') return false;
      if (queueFilter === 'outbound' && item.streamKind !== 'outbound_quarantine') return false;
      if (
        queueFilter === 'blocked' &&
        !(
          item.streamKind === 'outbound_quarantine' &&
          !isOpsecAirlockGreen(item.opsecPreflight)
        )
      ) {
        return false;
      }
      if (!q) return true;
      const descriptor = gateDescriptorFor(item.sourcePluginId);
      const haystack = [
        item.title,
        item.summaryPreview,
        item.sourcePluginId,
        descriptor.pluginNumber,
        descriptor.title,
        item.tlp,
        item.missionId ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [actionableItems, queueFilter, searchQuery]);

  const selectedItem = useMemo(() => {
    if (selectedItemId) {
      const exact = actionableItems.find((i) => i.itemId === selectedItemId);
      if (exact) return exact;
    }
    return filteredItems[0] ?? null;
  }, [actionableItems, filteredItems, selectedItemId]);

  const matchedContact = useMemo(() => {
    if (!selectedItem?.contactId) return null;
    return contacts.find((c) => c.id === selectedItem.contactId) ?? null;
  }, [contacts, selectedItem]);

  const enclaveMeta = enclaveMetaFor(activeEnclave);

  async function handleStageAndSelect(draft: OutboundStageDraft) {
    const created = await onStageOutbound(draft);
    if (created && created.itemId) {
      onSelectItem(created.itemId);
    }
    return created;
  }

  return (
    <div
      data-testid="approvals-outbound-view"
      className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_24rem] items-start"
    >
      {/* Left Queue Pane */}
      <div className="min-w-0 space-y-3">
        <div className="rounded-md border border-border bg-card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                <h2 className="text-sm font-semibold text-foreground">
                  Approvals &amp; Outbound Airlock
                </h2>
                <Badge
                  variant="outline"
                  className="font-mono text-[10px] border-border bg-surface text-muted-foreground"
                >
                  {enclaveMeta.shortLabel}
                </Badge>
              </div>
              <p className="mt-0.5 text-xxs text-muted-foreground">
                Governance gates (#045–#053) and outbound OPSEC quarantine (#187 / #073 / #082).
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant={composerOpen ? 'secondary' : 'primary'}
              data-testid="toggle-stage-outbound-btn"
              onClick={() => setComposerOpen((prev) => !prev)}
              className="h-8 gap-1.5 text-xs"
            >
              {composerOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {composerOpen ? 'Close Composer' : '+ Stage Outbound'}
            </Button>
          </div>

          <Separator />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1" role="tablist">
              {(
                [
                  { id: 'all', label: `All (${counts.total})` },
                  { id: 'gates', label: `Gates (${counts.gates})` },
                  { id: 'outbound', label: `Outbound (${counts.outbound})` },
                  { id: 'blocked', label: `Airlock Blocked (${counts.blocked})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={queueFilter === tab.id}
                  onClick={() => setQueueFilter(tab.id)}
                  className={cn(
                    'rounded border px-2 py-1 text-xxs font-medium transition-colors',
                    queueFilter === tab.id
                      ? 'border-primary/45 bg-primary/15 text-primary'
                      : 'border-border bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter gates & outbound…"
                className="h-7 bg-surface pl-8 text-xs"
                aria-label="Filter approvals and outbound items"
              />
            </div>
          </div>
        </div>

        {composerOpen ? (
          <OutboundStageComposer
            activeEnclave={activeEnclave}
            bloomTokens={bloomTokens}
            onStageOutbound={handleStageAndSelect}
            onCancel={() => setComposerOpen(false)}
            submitting={stagingOutbound}
          />
        ) : null}

        {filteredItems.length === 0 ? (
          <EmptyState
            icon={<Filter className="h-5 w-5 text-muted-foreground" />}
            title={
              actionableItems.length === 0
                ? 'No pending gates or outbound items'
                : 'No matching queue items'
            }
            description={
              actionableItems.length === 0
                ? 'Stage an outbound communication above or await domain gates in this enclave.'
                : 'Adjust the filter chips or search query to inspect queued items.'
            }
          />
        ) : (
          <div className="space-y-1.5" role="listbox" aria-label="Approvals and Outbound Queue">
            {filteredItems.map((item) => {
              const descriptor = gateDescriptorFor(item.sourcePluginId);
              const isSelected = selectedItem?.itemId === item.itemId;
              const isOutbound = item.streamKind === 'outbound_quarantine';
              const airlockGreen = isOpsecAirlockGreen(item.opsecPreflight);
              const hasDrift = Boolean(driftErrorByItemId[item.itemId]);

              return (
                <button
                  key={item.itemId}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`approvals-row-${item.itemId}`}
                  onClick={() => onSelectItem(item.itemId)}
                  className={cn(
                    'w-full rounded-md border px-3 py-2.5 text-left transition-colors',
                    isSelected
                      ? 'border-primary/50 bg-primary/10'
                      : 'border-border bg-card hover:border-border-strong hover:bg-surface-2',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'h-2 w-2 rounded-full shrink-0',
                            hasDrift || (isOutbound && !airlockGreen)
                              ? 'bg-destructive'
                              : item.praxisBlockerCount > 0
                                ? 'bg-warning'
                                : 'bg-primary',
                          )}
                        />
                        <span className="font-mono text-[11px] font-semibold text-primary">
                          [{descriptor.pluginNumber}]
                        </span>
                        <span className="truncate text-xs font-semibold text-foreground">
                          {item.title}
                        </span>
                      </div>

                      {item.summaryPreview ? (
                        <p className="line-clamp-2 text-xxs text-muted-foreground">
                          {item.summaryPreview}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <Badge
                          variant="outline"
                          className={cn('font-mono text-[10px]', tlpBadgeTone(item.tlp))}
                        >
                          {item.tlp}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="border-border bg-surface text-[10px] text-muted-foreground"
                        >
                          {isOutbound ? 'Outbound Airlock' : descriptor.shortLabel}
                        </Badge>
                        {isOutbound ? (
                          <Badge
                            variant="outline"
                            className={cn(
                              'font-mono text-[10px]',
                              airlockGreen
                                ? 'border-success/30 bg-success/10 text-success'
                                : 'border-destructive/35 bg-destructive/10 text-destructive',
                            )}
                          >
                            {airlockGreen ? 'OPSEC Clean' : 'Airlock Blocked'}
                          </Badge>
                        ) : null}
                        {hasDrift ? (
                          <Badge
                            variant="outline"
                            className="border-destructive/40 bg-destructive/15 font-mono text-[10px] text-destructive"
                          >
                            <AlertTriangle className="mr-1 h-2.5 w-2.5" />
                            409 Drift
                          </Badge>
                        ) : null}
                        {item.praxisBlockerCount > 0 ? (
                          <span className="font-mono text-[10px] text-warning">
                            Unblocks {item.praxisBlockerCount}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono text-[10px] text-subtle-foreground space-y-0.5">
                      <div>Rank #{item.clingoPriorityRank}</div>
                      {item.slaDueAt ? (
                        <div className="text-warning">
                          SLA {formatShortTimestamp(item.slaDueAt)}
                        </div>
                      ) : null}
                      {decidingItemId === item.itemId ? (
                        <div className="inline-flex items-center gap-1 text-primary">
                          <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                          Signing
                        </div>
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right 24rem Inspector Deck */}
      <ReviewerGateInspectorDeck
        item={selectedItem}
        contact={matchedContact}
        driftError={selectedItem ? driftErrorByItemId[selectedItem.itemId] ?? null : null}
        onDecide={onDecide}
        onScrubMetadata={onScrubOutboundItem}
        onRefreshItem={onRefreshItem}
        onDismissDrift={onDismissDrift}
        deciding={Boolean(selectedItem && decidingItemId === selectedItem.itemId)}
        scrubbing={Boolean(selectedItem && scrubbingItemId === selectedItem.itemId)}
        steerOpenTrigger={steerOpenTrigger}
      />
    </div>
  );
}
