import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  Check,
  Copy,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import {
  Button,
  Input,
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

const VERDICT_LABELS: Record<GateVerdict, string> = {
  approved_signed: 'Approved',
  waived_signed: 'Waived',
  changes_requested: 'Changes requested',
  quarantine_aborted: 'Aborted',
  enclave_purged: 'Purged',
};

function verdictTone(verdict: GateVerdict): string {
  switch (verdict) {
    case 'approved_signed':
      return 'text-success';
    case 'waived_signed':
      return 'text-warning';
    case 'changes_requested':
      return 'text-info';
    case 'quarantine_aborted':
    case 'enclave_purged':
      return 'text-destructive';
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

  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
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

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEntries.filter((entry) => {
      if (verdictFilter !== 'all' && entry.verdict !== verdictFilter) return false;
      if (!q) return true;
      const descriptor = gateDescriptorFor(entry.gatePluginId);
      const haystack = [
        String(entry.seqNo),
        entry.receiptId,
        descriptor.title,
        entry.verdict,
        entry.artifactSha256,
        entry.signerKeyId,
        entry.entryMerkleRoot,
        JSON.stringify(entry.canonicalPayload),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allEntries, searchQuery, verdictFilter]);

  const selectedEntry = useMemo(() => {
    if (selectedSeqNo !== null) {
      return filteredEntries.find((e) => e.seqNo === selectedSeqNo) ?? null;
    }
    return null;
  }, [filteredEntries, selectedSeqNo]);

  function handleCopy(field: string, value: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1500);
    }
  }

  return (
    <div data-testid="decision-ledger-view" className="space-y-4">
      {/* Integrity status bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {status === 'VERIFIED' ? (
              <ShieldCheck className="size-4 text-success" />
            ) : status === 'MERKLE_CHAIN_BROKEN' ? (
              <ShieldAlert className="size-4 text-destructive" />
            ) : (
              <ShieldOff className="size-4 text-muted-foreground" />
            )}
            <span className="text-sm font-medium text-foreground">Signed Decision Ledger</span>
            <span
              data-testid="ledger-status-badge"
              className={cn(
                'font-mono text-xs font-medium',
                status === 'VERIFIED'
                  ? 'text-success'
                  : status === 'MERKLE_CHAIN_BROKEN'
                    ? 'text-destructive'
                    : 'text-muted-foreground',
              )}
            >
              {status}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs text-muted-foreground">
            <span>
              {verification?.verifiedCount ?? allEntries.length}/
              {verification?.totalEntries ?? allEntries.length} verified
            </span>
            {verification && <span>{verification.todayReceiptsCount} today</span>}
            {verification?.latestMerkleRoot && (
              <span>Head {truncateHash(verification.latestMerkleRoot, 12, 6)}</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="ledger-reverify-btn"
            disabled={verifying}
            onClick={() => void onReverify()}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={cn('size-3.5', verifying && 'animate-spin')} />
            {verifying ? 'Verifying…' : 'Verify chain'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="ledger-export-btn"
            onClick={() =>
              onExportBundle
                ? onExportBundle(filteredEntries, verification)
                : downloadEvidenceBundleJson(activeEnclave, filteredEntries, verification)
            }
            className="h-8 gap-1.5 text-xs"
          >
            <Download className="size-3.5" />
            Export JSON
          </Button>
        </div>
      </div>

      {status === 'MERKLE_CHAIN_BROKEN' && (
        <div
          role="alert"
          data-testid="merkle-chain-broken-banner"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-destructive"
        >
          <AlertOctagon className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <div className="font-mono text-xs font-semibold">
              MERKLE_CHAIN_BROKEN
              {verification?.brokenSeqNo !== undefined ? ` · seq #${verification.brokenSeqNo}` : ''}
            </div>
            <p className="text-xs">
              {verification?.brokenReason ??
                'Chain hash linkage or Ed25519 signature verification failed.'}
            </p>
          </div>
        </div>
      )}

      {/* Search & verdict filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search receipt ID, hash, or gate…"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <select
          aria-label="Filter by verdict"
          value={verdictFilter}
          onChange={(e) => setVerdictFilter(e.target.value as VerdictFilter)}
          className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
        >
          <option value="all">All verdicts</option>
          {(Object.keys(VERDICT_LABELS) as GateVerdict[]).map((v) => (
            <option key={v} value={v}>
              {VERDICT_LABELS[v]}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      {filteredEntries.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
          No signed receipts recorded yet.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">#</TableHead>
                <TableHead>Gate</TableHead>
                <TableHead>Verdict</TableHead>
                <TableHead>Enclave</TableHead>
                <TableHead>Artifact SHA-256</TableHead>
                <TableHead className="text-right">Signed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredEntries.map((entry) => {
                const desc = gateDescriptorFor(entry.gatePluginId);
                const selected = selectedEntry?.seqNo === entry.seqNo;
                return (
                  <TableRow
                    key={`${entry.custodyTier}-${entry.seqNo}-${entry.receiptId}`}
                    onClick={() => setSelectedSeqNo(selected ? null : entry.seqNo)}
                    className={cn('cursor-pointer text-xs', selected && 'bg-primary/10')}
                  >
                    <TableCell className="font-mono text-muted-foreground">{entry.seqNo}</TableCell>
                    <TableCell className="font-medium text-foreground">{desc.title}</TableCell>
                    <TableCell className={cn('font-medium', verdictTone(entry.verdict))}>
                      {VERDICT_LABELS[entry.verdict] ?? entry.verdict}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {enclaveMetaFor(entry.custodyTier).shortLabel}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {truncateHash(entry.artifactSha256)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatTimestamp(entry.signedAt)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Selected receipt inspector */}
      {selectedEntry && (
        <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">
              Receipt #{selectedEntry.seqNo} · {selectedEntry.receiptId}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => setSelectedSeqNo(null)}
            >
              Close
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ['Artifact SHA-256', selectedEntry.artifactSha256],
                ['Entry Merkle Root', selectedEntry.entryMerkleRoot],
                ['Previous Root', selectedEntry.prevMerkleRoot],
                ['Ed25519 Signature', selectedEntry.ed25519Signature],
              ] as const
            ).map(([label, val]) => (
              <div key={label} className="rounded border border-border bg-surface p-2">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{label}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(label, val)}
                    className="inline-flex items-center gap-1 hover:text-foreground"
                  >
                    {copiedField === label ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                  </button>
                </div>
                <p className="mt-1 break-all font-mono text-[11px] text-foreground">{val}</p>
              </div>
            ))}
          </div>
          <pre className="max-h-48 overflow-auto rounded border border-border bg-surface p-2.5 font-mono text-[11px]">
            {JSON.stringify(selectedEntry.canonicalPayload, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
