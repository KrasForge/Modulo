import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { Button, Input, Label, Textarea, cn } from '@/ui';
import {
  enclaveMetaFor,
  evaluateLocalOpsecPreflight,
  formatRelativeTime,
  isOpsecAirlockGreen,
  scrubOpsecPayload,
  type BoundaryItem,
  type CustodyEnclave,
  type OpsecPreflight,
  type TlpLevel,
} from './inboxHubModel';

export type OutboundArtifactKind =
  | 'email'
  | 'cvd_advisory'
  | 'client_invoice'
  | 'public_post'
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

export interface OutboundAirlockViewProps {
  activeEnclave: CustodyEnclave;
  items: BoundaryItem[];
  selectedItemId: string | null;
  searchQuery?: string;
  onSelectItem: (itemId: string) => void;
  bloomTokens: string[];
  onAddBloomToken: (token: string) => void;
  onRemoveBloomToken: (token: string) => void;
  onStageOutbound: (
    draft: OutboundStageDraft,
  ) => Promise<BoundaryItem | void> | BoundaryItem | void;
  stagingOutbound?: boolean;
}

interface OutboundKindMeta {
  id: OutboundArtifactKind;
  label: string;
  sourcePluginId: string;
  recipientLabel: string;
  recipientPlaceholder: string;
  titlePlaceholder: string;
}

const OUTBOUND_KINDS: readonly OutboundKindMeta[] = [
  {
    id: 'email',
    label: 'Email',
    sourcePluginId: 'inbox.outbound_comms_gate',
    recipientLabel: 'Recipient',
    recipientPlaceholder: 'contact@partner.org',
    titlePlaceholder: 'Subject line',
  },
  {
    id: 'cvd_advisory',
    label: 'CVD Advisory',
    sourcePluginId: 'inbox.outbound_comms_gate',
    recipientLabel: 'PSIRT / Vendor contact',
    recipientPlaceholder: 'psirt@vendor.io',
    titlePlaceholder: 'Advisory summary',
  },
  {
    id: 'client_invoice',
    label: 'Client Invoice',
    sourcePluginId: 'inbox.financial_commitment_gate',
    recipientLabel: 'Billing contact',
    recipientPlaceholder: 'ap@client.eu',
    titlePlaceholder: 'Invoice reference',
  },
  {
    id: 'public_post',
    label: 'Public Post',
    sourcePluginId: 'inbox.outbound_comms_gate',
    recipientLabel: 'Destination',
    recipientPlaceholder: 'blog / feed target',
    titlePlaceholder: 'Post title',
  },
  {
    id: 'spec_promotion',
    label: 'Artifact Promotion',
    sourcePluginId: 'inbox.mev_alpha_promoter',
    recipientLabel: 'Target enclave',
    recipientPlaceholder: 'prod-runner',
    titlePlaceholder: 'Promotion title',
  },
];

const TLP_LEVELS: readonly TlpLevel[] = ['TLP:CLEAR', 'TLP:AMBER', 'TLP:RED'];

function tlpTextTone(tlp: TlpLevel): string {
  if (tlp === 'TLP:RED') return 'text-destructive';
  if (tlp === 'TLP:AMBER') return 'text-warning';
  return 'text-muted-foreground';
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
        'rounded-lg border bg-surface text-foreground',
        airlockGreen ? 'border-border' : 'border-destructive/40',
        compact ? 'p-2.5' : 'p-3',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          {airlockGreen ? (
            <ShieldCheck className="size-4 text-success" />
          ) : (
            <ShieldAlert className="size-4 text-destructive" />
          )}
          <span>OPSEC Pre-Flight</span>
        </div>
        <span
          data-testid="opsec-airlock-status-badge"
          className={cn(
            'text-xs font-medium',
            airlockGreen ? 'text-success' : 'text-destructive',
          )}
        >
          {airlockGreen ? 'Ready to release' : 'Blocked'}
        </span>
      </div>

      <div className="divide-y divide-border/60 text-xs">
        {/* Stage 1: TLP Ceiling */}
        <div data-testid="opsec-stage-tlp" className="flex items-start gap-2 py-2">
          {tlpPass ? (
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">TLP ceiling</span>
              {tlp && <span className={cn('font-mono text-[11px]', tlpTextTone(tlp))}>{tlp}</span>}
            </div>
            <p className={cn('mt-0.5 text-[11px]', tlpPass ? 'text-muted-foreground' : 'text-destructive')}>
              {preflight?.tlpCeilingDetail ?? (tlpPass ? 'Verified' : 'Blocked by TLP ceiling')}
            </p>
          </div>
        </div>

        {/* Stage 2: Airgap Bloom Filter */}
        <div data-testid="opsec-stage-bloom" className="flex items-start gap-2 py-2">
          {bloomClean ? (
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">Airgap leak scan</span>
              <span className={cn('font-mono text-[11px]', bloomClean ? 'text-success' : 'text-destructive')}>
                {bloomClean ? '0 hits' : `${bloomHits} hit${bloomHits === 1 ? '' : 's'}`}
              </span>
            </div>
            <p className={cn('mt-0.5 text-[11px]', bloomClean ? 'text-muted-foreground' : 'text-destructive')}>
              {bloomClean
                ? 'No restricted airgap keywords detected.'
                : `${bloomHits} restricted airgap keyword${bloomHits === 1 ? '' : 's'} matched.`}
            </p>
          </div>
        </div>

        {/* Stage 3: Metadata Scrub */}
        <div data-testid="opsec-stage-metadata" className="flex items-start gap-2 pt-2">
          {metadataClean ? (
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
          ) : (
            <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">Metadata &amp; paths</span>
              <span className={cn('font-mono text-[11px]', metadataClean ? 'text-success' : 'text-destructive')}>
                {metadataClean ? 'Clean' : `${metadataIssues.length} issue${metadataIssues.length === 1 ? '' : 's'}`}
              </span>
            </div>
            {metadataClean ? (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                No EXIF/GPS tags, local host paths, or PDF author fields detected.
              </p>
            ) : (
              <div className="mt-1 space-y-1.5">
                <ul className="list-disc pl-4 text-[11px] text-destructive">
                  {metadataIssues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                {onScrubMetadata && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="opsec-scrub-metadata-btn"
                    disabled={scrubbing}
                    onClick={() => void onScrubMetadata()}
                    className="h-7 gap-1 text-xs"
                  >
                    <Sparkles className="size-3" />
                    {scrubbing ? 'Scrubbing…' : 'Scrub metadata'}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function OutboundAirlockView({
  activeEnclave,
  items,
  selectedItemId,
  searchQuery = '',
  onSelectItem,
  bloomTokens,
  onAddBloomToken,
  onRemoveBloomToken,
  onStageOutbound,
  stagingOutbound = false,
}: OutboundAirlockViewProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const [newToken, setNewToken] = useState('');

  // Composer state
  const [kind, setKind] = useState<OutboundArtifactKind>('email');
  const [title, setTitle] = useState('');
  const [recipient, setRecipient] = useState('');
  const [tlp, setTlp] = useState<TlpLevel>(enclaveMetaFor(activeEnclave).defaultTlp);
  const [body, setBody] = useState('');

  const kindMeta = OUTBOUND_KINDS.find((k) => k.id === kind) ?? OUTBOUND_KINDS[0];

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

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summaryPreview.toLowerCase().includes(q) ||
        String(item.gatePayload?.recipient ?? '')
          .toLowerCase()
          .includes(q)
      );
    });
  }, [items, searchQuery]);

  async function handleStageSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || stagingOutbound) return;
    await onStageOutbound({
      kind,
      sourcePluginId: kindMeta.sourcePluginId,
      title: title.trim(),
      recipient: recipient.trim(),
      tlp,
      body,
      custodyTier: activeEnclave,
      opsecPreflight: livePreflight,
    });
    setTitle('');
    setRecipient('');
    setBody('');
    setComposerOpen(false);
  }

  return (
    <div data-testid="outbound-airlock-view" className="mx-auto w-full max-w-4xl space-y-4 p-5">
      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Outbound messages and advisories are checked for TLP ceiling, airgap keywords, and host metadata before release.
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setTokensOpen((v) => !v)}
            className="h-8 gap-1.5 text-xs"
          >
            <ShieldAlert className="size-3.5" />
            Blocked keywords ({bloomTokens.length})
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setComposerOpen((v) => !v)}
            className="h-8 gap-1.5 text-xs"
          >
            <Plus className="size-3.5" />
            Stage outbound
          </Button>
        </div>
      </div>

      {/* Collapsible Airgap Bloom Tokens manager */}
      {tokensOpen && (
        <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">
              Airgap keywords blocked from outbound release
            </span>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => setTokensOpen(false)}
              aria-label="Close blocked keywords"
            >
              <X className="size-3.5" />
            </Button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newToken.trim().length >= 4) {
                onAddBloomToken(newToken.trim());
                setNewToken('');
              }
            }}
            className="flex gap-2"
          >
            <Input
              value={newToken}
              onChange={(e) => setNewToken(e.target.value)}
              placeholder="Add client codename or canary string (min 4 chars)…"
              className="h-8 flex-1 text-xs"
            />
            <Button type="submit" size="sm" variant="outline" disabled={newToken.trim().length < 4} className="h-8 text-xs">
              Add
            </Button>
          </form>

          {bloomTokens.length === 0 ? (
            <p className="text-xs text-muted-foreground">No custom keywords configured yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {bloomTokens.map((tok) => (
                <span
                  key={tok}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-xs text-foreground"
                >
                  {tok}
                  <button
                    type="button"
                    aria-label={`Remove ${tok}`}
                    onClick={() => onRemoveBloomToken(tok)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Collapsible Outbound Stage Composer */}
      {composerOpen && (
        <form
          onSubmit={(e) => void handleStageSubmit(e)}
          className="space-y-3 rounded-lg border border-border bg-card p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">Stage outbound item</h3>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => setComposerOpen(false)}
              aria-label="Close composer"
            >
              <X className="size-3.5" />
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="outbound-kind" className="text-xs text-muted-foreground">
                Type
              </Label>
              <select
                id="outbound-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as OutboundArtifactKind)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              >
                {OUTBOUND_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="outbound-recipient" className="text-xs text-muted-foreground">
                {kindMeta.recipientLabel}
              </Label>
              <Input
                id="outbound-recipient"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={kindMeta.recipientPlaceholder}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="outbound-tlp" className="text-xs text-muted-foreground">
                TLP Marking
              </Label>
              <select
                id="outbound-tlp"
                value={tlp}
                onChange={(e) => setTlp(e.target.value as TlpLevel)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono"
              >
                {TLP_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="outbound-title" className="text-xs text-muted-foreground">
              Title / Subject
            </Label>
            <Input
              id="outbound-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={kindMeta.titlePlaceholder}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="outbound-body" className="text-xs text-muted-foreground">
              Payload
            </Label>
            <Textarea
              id="outbound-body"
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Paste outbound body or advisory text for pre-flight scanning…"
              className="text-xs"
            />
          </div>

          <OpsecAirlockChecklist
            preflight={livePreflight}
            tlp={tlp}
            compact
            onScrubMetadata={() => setBody((cur) => scrubOpsecPayload(cur))}
          />

          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setComposerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!title.trim() || stagingOutbound}>
              {stagingOutbound ? 'Staging…' : 'Stage for review'}
            </Button>
          </div>
        </form>
      )}

      {/* Staged Outbound Queue */}
      {filteredItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-12 text-center">
          <Send className="mx-auto size-5 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">No staged outbound items</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Stage an email, CVD advisory, or release to run pre-flight OPSEC checks.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {filteredItems.map((item) => {
            const green = isOpsecAirlockGreen(item.opsecPreflight);
            const active = selectedItemId === item.itemId;
            const to = String(item.gatePayload?.recipient ?? '');
            return (
              <button
                key={item.itemId}
                type="button"
                data-testid={`outbound-row-${item.itemId}`}
                onClick={() => onSelectItem(item.itemId)}
                className={cn(
                  'flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors',
                  active ? 'bg-primary/10' : 'hover:bg-muted/40',
                )}
              >
                {green ? (
                  <ShieldCheck className="size-4 shrink-0 text-success" />
                ) : (
                  <ShieldAlert className="size-4 shrink-0 text-destructive" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {item.title}
                    </span>
                    {to && <span className="truncate text-xs text-muted-foreground">to {to}</span>}
                  </div>
                  {item.summaryPreview && (
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                      {item.summaryPreview}
                    </p>
                  )}
                </div>
                <span
                  className={cn(
                    'shrink-0 text-xs font-medium',
                    green ? 'text-success' : 'text-destructive',
                  )}
                >
                  {green ? 'Ready' : 'Blocked'}
                </span>
                <span className={cn('shrink-0 font-mono text-[11px]', tlpTextTone(item.tlp))}>
                  {item.tlp}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatRelativeTime(item.createdAt)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
