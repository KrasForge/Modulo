import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  ArrowRight,
  Check,
  Copy,
  Download,
  FileCheck2,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Separator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from '@/ui';
import {
  enclaveMetaFor,
  gateDescriptorFor,
  type CustodyEnclave,
  type GateVerdict,
  type LedgerEntry,
  type LedgerVerifyResult,
} from './inboxHubModel';

export interface DecisionLedgerViewProps {
  activeEnclave: CustodyEnclave;
  verification: LedgerVerifyResult | null;
  entries?: LedgerEntry[];
  verifying?: boolean;
  onReverify: () => Promise<void> | void;
  onExportBundle?: (entries: LedgerEntry[], verification: LedgerVerifyResult | null) => void;
}

type VerdictFilter = 'all' | GateVerdict;

const VERDICT_FILTERS: readonly { id: VerdictFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'approved_signed', label: 'approved_signed' },
  { id: 'waived_signed', label: 'waived_signed' },
  { id: 'changes_requested', label: 'changes_requested' },
  { id: 'quarantine_aborted', label: 'quarantine_aborted' },
  { id: 'enclave_purged', label: 'enclave_purged' },
] as const;

function verdictTone(verdict: GateVerdict): string {
  switch (verdict) {
    case 'approved_signed':
      return 'border-success/35 bg-success/15 text-success';
    case 'waived_signed':
      return 'border-warning/35 bg-warning/15 text-warning';
    case 'changes_requested':
      return 'border-info/35 bg-info/15 text-info';
    case 'quarantine_aborted':
    case 'enclave_purged':
      return 'border-destructive/35 bg-destructive/15 text-destructive';
  }
}

function truncateHash(value?: string, head = 10, tail = 6): string {
  if (!value) return '—';
  if (value.length <= head + tail + 2) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function downloadEvidenceBundleJson(
  activeEnclave: CustodyEnclave,
  entries: LedgerEntry[],
  verification: LedgerVerifyResult | null,
) {
  const bundle = {
    schema: 'modulo.inbox_decision_evidence_bundle.v1',
    plugins: ['#054', '#081', '#129'],
    exportedAt: new Date().toISOString(),
    custodyTier: activeEnclave,
    verification: verification
      ? {
          status: verification.status,
          valid: verification.valid,
          totalEntries: verification.totalEntries,
          verifiedCount: verification.verifiedCount,
          latestMerkleRoot: verification.latestMerkleRoot,
          brokenSeqNo: verification.brokenSeqNo ?? null,
          brokenReason: verification.brokenReason ?? null,
        }
      : null,
    entries,
  };

  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateStamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `modulo-evidence-bundle-${activeEnclave}-${dateStamp}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function DecisionLedgerView({
  activeEnclave,
  verification,
  entries: entriesProp,
  verifying = false,
  onReverify,
  onExportBundle,
}: DecisionLedgerViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>('all');
  const [selectedSeqNo, setSelectedSeqNo] = useState<number | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const allEntries = useMemo(
    () => entriesProp ?? verification?.entries ?? [],
    [entriesProp, verification],
  );

  const status: 'VERIFIED' | 'MERKLE_CHAIN_BROKEN' | 'EMPTY' =
    verification?.status ?? (allEntries.length === 0 ? 'EMPTY' : 'VERIFIED');

  const verdictCounts = useMemo(() => {
    const counts: Record<VerdictFilter, number> = {
      all: allEntries.length,
      approved_signed: 0,
      waived_signed: 0,
      changes_requested: 0,
      quarantine_aborted: 0,
      enclave_purged: 0,
    };
    for (const entry of allEntries) {
      counts[entry.verdict] = (counts[entry.verdict] ?? 0) + 1;
    }
    return counts;
  }, [allEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEntries.filter((entry) => {
      if (verdictFilter !== 'all' && entry.verdict !== verdictFilter) return false;
      if (!q) return true;
      const descriptor = gateDescriptorFor(entry.gatePluginId);
      const haystack = [
        String(entry.seqNo),
        entry.receiptId,
        entry.gatePluginId,
        descriptor.pluginNumber,
        descriptor.title,
        entry.verdict,
        entry.artifactSha256,
        entry.signerKeyId,
        entry.entryMerkleRoot,
        entry.prevMerkleRoot,
        entry.boundaryItemId ?? '',
        JSON.stringify(entry.canonicalPayload),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allEntries, searchQuery, verdictFilter]);

  const selectedEntry = useMemo(() => {
    if (selectedSeqNo !== null) {
      const exact = filteredEntries.find((e) => e.seqNo === selectedSeqNo);
      if (exact) return exact;
    }
    return filteredEntries[0] ?? null;
  }, [filteredEntries, selectedSeqNo]);

  const enclaveMeta = enclaveMetaFor(activeEnclave);

  function handleExport() {
    if (onExportBundle) {
      onExportBundle(filteredEntries, verification);
      return;
    }
    downloadEvidenceBundleJson(activeEnclave, filteredEntries, verification);
  }

  function handleCopy(field: string, value: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1500);
    }
  }

  return (
    <div data-testid="decision-ledger-view" className="space-y-3">
      {/* Header Status Bar */}
      <div className="rounded-md border border-border bg-card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              {status === 'VERIFIED' ? (
                <ShieldCheck className="h-4 w-4 text-success shrink-0" />
              ) : status === 'MERKLE_CHAIN_BROKEN' ? (
                <ShieldAlert className="h-4 w-4 text-destructive shrink-0" />
              ) : (
                <ShieldOff className="h-4 w-4 text-muted-foreground shrink-0" />
              )}
              <h2 className="text-sm font-semibold text-foreground">
                Merkle Decision Ledger (#054)
              </h2>
              <Badge
                variant="outline"
                data-testid="ledger-status-badge"
                className={cn(
                  'font-mono text-[10px] font-semibold uppercase tracking-wide',
                  status === 'VERIFIED'
                    ? 'border-success/35 bg-success/15 text-success'
                    : status === 'MERKLE_CHAIN_BROKEN'
                      ? 'border-destructive/45 bg-destructive/15 text-destructive'
                      : 'border-border bg-surface text-muted-foreground',
                )}
              >
                {status}
              </Badge>
              <Badge
                variant="outline"
                className="border-border bg-surface font-mono text-[10px] text-muted-foreground"
              >
                {enclaveMeta.shortLabel}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
              <span>
                Entries: {verification?.verifiedCount ?? allEntries.length}/
                {verification?.totalEntries ?? allEntries.length}
              </span>
              {verification ? (
                <span>Today: {verification.todayReceiptsCount} receipts</span>
              ) : null}
              {verification?.latestMerkleRoot ? (
                <span>Head: {truncateHash(verification.latestMerkleRoot, 12, 6)}</span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="ledger-reverify-btn"
              disabled={verifying}
              onClick={() => {
                void onReverify();
              }}
              className="h-8 gap-1.5 text-xs"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', verifying && 'animate-spin')} />
              {verifying ? 'Verifying…' : 'Re-verify Chain (#081)'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              data-testid="ledger-export-btn"
              onClick={handleExport}
              className="h-8 gap-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              Export Evidence Bundle (#129)
            </Button>
          </div>
        </div>

        {/* Destructive Alert Banner on MERKLE_CHAIN_BROKEN */}
        {status === 'MERKLE_CHAIN_BROKEN' ? (
          <div
            role="alert"
            data-testid="merkle-chain-broken-banner"
            className="flex items-start gap-2.5 rounded-md border border-destructive/50 bg-destructive/15 p-3 text-destructive"
          >
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <div className="font-mono text-xs font-bold uppercase tracking-wide">
                MERKLE_CHAIN_BROKEN
                {verification?.brokenSeqNo !== undefined
                  ? ` · Sequence #${verification.brokenSeqNo}`
                  : ''}
              </div>
              <p className="text-xs text-destructive/90">
                {verification?.brokenReason ??
                  'Chain hash linkage or Ed25519 signature verification failed for a historical ledger row.'}
              </p>
            </div>
          </div>
        ) : null}

        <Separator />

        {/* Search & Verdict Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by verdict">
            {VERDICT_FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                data-testid={`ledger-filter-${filter.id}`}
                onClick={() => setVerdictFilter(filter.id)}
                className={cn(
                  'rounded border px-2 py-1 font-mono text-[10px] transition-colors',
                  verdictFilter === filter.id
                    ? 'border-primary/45 bg-primary/15 text-primary font-semibold'
                    : 'border-border bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                )}
              >
                {filter.label} ({verdictCounts[filter.id]})
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              data-testid="ledger-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search receipt, hash, signer, gate…"
              className="h-7 bg-surface pl-8 text-xs font-mono"
            />
          </div>
        </div>
      </div>

      {/* Master-Detail Ledger Table + Inline Detail Pane */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_24rem] items-start">
        <div className="min-w-0 rounded-md border border-border bg-card overflow-hidden">
          {filteredEntries.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<FileCheck2 className="h-5 w-5 text-muted-foreground" />}
                title={
                  allEntries.length === 0
                    ? 'No signed receipts in this enclave'
                    : 'No receipts match the current filter'
                }
                description={
                  allEntries.length === 0
                    ? 'Signed approvals, waivers, outbound releases, and enclave purges append here with tamper-evident Merkle proofs.'
                    : 'Clear the search query or switch the verdict filter to view ledger entries.'
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-surface hover:bg-surface">
                    <TableHead className="w-14 font-mono text-[10px] uppercase">Seq</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase">Receipt ID</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase">Gate</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase">Verdict</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase">Artifact SHA</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase">Signer</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase">Merkle Root</TableHead>
                    <TableHead className="font-mono text-[10px] uppercase text-right">
                      Signed At
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEntries.map((entry) => {
                    const descriptor = gateDescriptorFor(entry.gatePluginId);
                    const isSelected = selectedEntry?.seqNo === entry.seqNo;
                    const isBrokenRow =
                      status === 'MERKLE_CHAIN_BROKEN' &&
                      verification?.brokenSeqNo === entry.seqNo;

                    return (
                      <TableRow
                        key={`${entry.seqNo}-${entry.receiptId}`}
                        data-testid={`ledger-row-${entry.seqNo}`}
                        onClick={() => setSelectedSeqNo(entry.seqNo)}
                        className={cn(
                          'cursor-pointer text-xs transition-colors',
                          isBrokenRow
                            ? 'bg-destructive/15 hover:bg-destructive/20'
                            : isSelected
                              ? 'bg-primary/10 hover:bg-primary/15'
                              : 'hover:bg-surface-2',
                        )}
                      >
                        <TableCell className="font-mono text-xxs font-semibold">
                          <span className={cn(isBrokenRow && 'text-destructive')}>
                            #{entry.seqNo}
                          </span>
                        </TableCell>
                        <TableCell className="font-mono text-xxs text-foreground">
                          {entry.receiptId}
                        </TableCell>
                        <TableCell className="text-xxs">
                          <span className="font-mono text-primary mr-1">
                            {descriptor.pluginNumber}
                          </span>
                          <span className="text-muted-foreground">{entry.gatePluginId}</span>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn('font-mono text-[10px]', verdictTone(entry.verdict))}
                          >
                            {entry.verdict}
                          </Badge>
                        </TableCell>
                        <TableCell
                          className="font-mono text-xxs text-muted-foreground"
                          title={entry.artifactSha256}
                        >
                          {truncateHash(entry.artifactSha256, 8, 4)}
                        </TableCell>
                        <TableCell
                          className="font-mono text-xxs text-muted-foreground"
                          title={entry.signerKeyId}
                        >
                          {truncateHash(entry.signerKeyId, 8, 4)}
                        </TableCell>
                        <TableCell
                          className="font-mono text-xxs text-foreground"
                          title={entry.entryMerkleRoot}
                        >
                          {truncateHash(entry.entryMerkleRoot, 8, 4)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-[10px] text-muted-foreground whitespace-nowrap">
                          {formatTimestamp(entry.signedAt)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        {/* Inline Merkle Receipt Detail Pane */}
        <aside
          data-testid="ledger-detail-pane"
          className="w-full xl:w-[24rem] rounded-md border border-border bg-card overflow-hidden"
        >
          {!selectedEntry ? (
            <div className="p-4">
              <EmptyState
                icon={<Link2 className="h-5 w-5 text-muted-foreground" />}
                title="No receipt selected"
                description="Select a row from the ledger table to inspect its Merkle link, Ed25519 signature, and canonical payload."
              />
            </div>
          ) : (
            <div className="divide-y divide-border">
              <div className="bg-surface px-3.5 py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">
                    Receipt #{selectedEntry.seqNo}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn('font-mono text-[10px]', verdictTone(selectedEntry.verdict))}
                  >
                    {selectedEntry.verdict}
                  </Badge>
                </div>
                <div className="font-mono text-[11px] text-primary break-all">
                  {selectedEntry.receiptId}
                </div>
                <div className="font-mono text-[10px] text-muted-foreground">
                  {selectedEntry.gatePluginId} · {formatTimestamp(selectedEntry.signedAt)}
                </div>
              </div>

              <div className="p-3.5 space-y-3 text-xs">
                {/* Merkle Chain Link: prevMerkleRoot -> entryMerkleRoot */}
                <div
                  data-testid="ledger-merkle-link"
                  className={cn(
                    'rounded-md border p-2.5 space-y-2',
                    status === 'MERKLE_CHAIN_BROKEN' &&
                      verification?.brokenSeqNo === selectedEntry.seqNo
                      ? 'border-destructive/45 bg-destructive/10'
                      : 'border-border bg-surface',
                  )}
                >
                  <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <Link2 className="h-3.5 w-3.5 text-primary" />
                    Merkle Chain Link
                  </div>
                  <div className="space-y-1.5 font-mono text-[10px]">
                    <div>
                      <div className="text-muted-foreground">prevMerkleRoot</div>
                      <div className="rounded bg-surface-2 px-1.5 py-1 text-foreground break-all">
                        {selectedEntry.prevMerkleRoot}
                      </div>
                    </div>
                    <div className="flex items-center justify-center text-muted-foreground">
                      <ArrowRight className="h-3.5 w-3.5 rotate-90" />
                    </div>
                    <div>
                      <div className="text-muted-foreground">entryMerkleRoot</div>
                      <div className="rounded bg-surface-2 px-1.5 py-1 text-primary break-all">
                        {selectedEntry.entryMerkleRoot}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Artifact SHA & Signer Key */}
                <div className="space-y-1.5 font-mono text-[10px]">
                  <div>
                    <div className="text-muted-foreground">artifactSha256</div>
                    <div className="rounded border border-border bg-surface px-2 py-1 text-foreground break-all">
                      {selectedEntry.artifactSha256}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">signerKeyId (#188)</div>
                    <div className="rounded border border-border bg-surface px-2 py-1 text-foreground break-all">
                      {selectedEntry.signerKeyId}
                    </div>
                  </div>
                </div>

                {/* Ed25519 Signature */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase text-muted-foreground">
                      ed25519Signature
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('sig', selectedEntry.ed25519Signature)}
                      className="inline-flex items-center gap-1 font-mono text-[10px] text-primary hover:underline"
                    >
                      {copiedField === 'sig' ? (
                        <>
                          <Check className="h-3 w-3" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                  <div
                    data-testid="ledger-ed25519-signature"
                    className="rounded border border-border bg-surface px-2 py-1.5 font-mono text-[10px] text-foreground break-all"
                  >
                    {selectedEntry.ed25519Signature}
                  </div>
                </div>

                {/* Canonical Payload */}
                <div className="space-y-1">
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    canonicalPayload
                  </div>
                  <pre
                    data-testid="ledger-canonical-payload"
                    className="max-h-56 overflow-auto rounded border border-border bg-background p-2 font-mono text-[10px] text-muted-foreground whitespace-pre-wrap break-words"
                  >
                    {JSON.stringify(selectedEntry.canonicalPayload, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
