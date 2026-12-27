import { useState } from 'react';
import { Clock, KeyRound, Lock, Plus, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Badge, Button, Input, Textarea, cn } from '@/ui';
import {
  ENCLAVE_PROFILES,
  type CustodyEnclave,
  type EnclaveProjectedView,
} from './workMissionsModel';
import type { GateSignErrorBanner } from './FlightDeckAltitude';

type MobileThumbTab = 'sign_offs' | 'now' | 'capture';

export interface MobileWorkCompanionProps {
  projected: EnclaveProjectedView;
  signingBusy: boolean;
  gateSignError: GateSignErrorBanner | null;
  onSignReviewerGate: (gateId: string) => void;
  onStartDeepWorkFocus: (taskId: string) => void;
  onQuickCaptureNote: (title: string, body: string) => void;
  onRequestSwitchEnclave: (target: CustodyEnclave) => void;
}

const HATCHED_BG_STYLE: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, rgba(148,163,184,0.16) 0px, rgba(148,163,184,0.16) 6px, transparent 6px, transparent 12px)',
};

/**
 * Android / `< 768 px` Mobile Companion (§6.2, `#193`):
 * Three thumb-zone bottom tabs (`Sign-Offs`, `Now`, `Capture`) avoiding cramped multi-pane DAGs.
 */
export function MobileWorkCompanion({
  projected,
  signingBusy,
  gateSignError,
  onSignReviewerGate,
  onStartDeepWorkFocus,
  onQuickCaptureNote,
  onRequestSwitchEnclave,
}: MobileWorkCompanionProps) {
  const [tab, setTab] = useState<MobileThumbTab>('sign_offs');
  const [capTitle, setCapTitle] = useState('');
  const [capBody, setCapBody] = useState('');
  const [capturedToast, setCapturedToast] = useState<string | null>(null);

  return (
    <div
      data-testid="mobile-work-companion"
      data-plugin-id="core_ops.mobile_offline_crdt_sync"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {tab === 'sign_offs' && (
          <section aria-label="Mobile Sign-Offs" className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Blocker-Sorted Sign-Offs (#043 + #044)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                {projected.rankedReviewerGates.length} waiting
              </Badge>
            </div>
            {gateSignError && (
              <Alert variant="destructive">
                <AlertTitle className="text-xs">409 ArtifactDrift</AlertTitle>
                <AlertDescription className="text-xs">{gateSignError.message}</AlertDescription>
              </Alert>
            )}
            {projected.rankedReviewerGates.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                All Praxis runs unblocked in {projected.activeEnclave}.
              </p>
            ) : (
              projected.rankedReviewerGates.map((g) => (
                <div
                  key={g.id}
                  className="space-y-2 rounded-lg border border-border bg-surface/30 p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold text-amber-500">
                      #{g.plugin_number} • Unblocks {g.downstream_praxis_blocked_count} cells
                    </span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {g.tlp}
                    </Badge>
                  </div>
                  <div className="font-semibold">{g.title}</div>
                  <div className="truncate font-mono text-[10px] text-muted-foreground">
                    sha256:{g.artifact_sha256}
                  </div>
                  <Button
                    size="sm"
                    disabled={signingBusy}
                    onClick={() => onSignReviewerGate(g.id)}
                    className="min-h-11 w-full gap-1.5 text-xs"
                  >
                    <KeyRound className="size-3.5" />
                    <span>Sign Ed25519 Passkey Unblock</span>
                  </Button>
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'now' && (
          <section aria-label="Mobile Now Timeline" className="space-y-2.5">
            <div className="text-xs font-semibold">Current & Next Timeblocks (#032 + #034)</div>
            {projected.humanTasks.slice(0, 3).map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface/30 p-3 text-xs"
              >
                <div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {t.start_hhmm} · {t.duration_min}m
                  </div>
                  <div className="font-semibold">{t.title}</div>
                </div>
                <Button size="sm" onClick={() => onStartDeepWorkFocus(t.id)} className="min-h-10 text-xs">
                  Focus
                </Button>
              </div>
            ))}
            {projected.opaqueCapacityBlocks.map((op) => (
              <button
                key={op.slot_hmac}
                type="button"
                style={HATCHED_BG_STYLE}
                onClick={() => onRequestSwitchEnclave(op.custody_tier)}
                className="flex min-h-11 w-full items-center justify-between rounded-lg border border-border px-3 py-2 font-mono text-xs"
              >
                <span>
                  {op.start_hhmm}–{op.end_hhmm}
                </span>
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Lock className="size-3" />[{ENCLAVE_PROFILES[op.custody_tier].shortTag} •{' '}
                  {(op.duration_min / 60).toFixed(1)}h Busy]
                </span>
              </button>
            ))}
          </section>
        )}

        {tab === 'capture' && (
          <form
            aria-label="Mobile Enclave Capture"
            onSubmit={(e) => {
              e.preventDefault();
              if (!capTitle.trim() && !capBody.trim()) return;
              onQuickCaptureNote(
                capTitle.trim() || 'Mobile Enclave Capture',
                capBody.trim(),
              );
              setCapTitle('');
              setCapBody('');
              setCapturedToast(`Captured into ${projected.activeEnclave} (${projected.enclaveProfile.defaultTlp})`);
            }}
            className="space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between font-semibold">
              <span>Vault Enclave Capture (#007)</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                {projected.activeEnclave} • {projected.enclaveProfile.defaultTlp}
              </Badge>
            </div>
            <Input
              value={capTitle}
              onChange={(e) => setCapTitle(e.target.value)}
              placeholder="Capture title…"
              className="h-11 text-xs"
            />
            <Textarea
              rows={5}
              value={capBody}
              onChange={(e) => setCapBody(e.target.value)}
              placeholder="Markdown thought, link, or voice-memo note…"
              className="text-xs"
            />
            <Button type="submit" className="min-h-11 w-full text-xs">
              Drop into {projected.activeEnclave} Inbox
            </Button>
            {capturedToast && (
              <p role="status" className="font-mono text-[11px] text-emerald-600">
                {capturedToast}
              </p>
            )}
          </form>
        )}
      </div>

      {/* Three Thumb-Zone Bottom Tabs (§6.2) */}
      <nav
        aria-label="Work Mobile Tabs"
        className="grid shrink-0 grid-cols-3 border-t border-border bg-surface/60 p-1"
      >
        <button
          type="button"
          aria-current={tab === 'sign_offs' ? 'page' : undefined}
          onClick={() => setTab('sign_offs')}
          className={cn(
            'flex min-h-11 flex-col items-center justify-center rounded text-[11px] font-medium',
            tab === 'sign_offs' ? 'bg-primary/15 text-foreground' : 'text-muted-foreground',
          )}
        >
          <ShieldCheck className="size-4" />
          <span>Sign-Offs ({projected.rankedReviewerGates.length})</span>
        </button>
        <button
          type="button"
          aria-current={tab === 'now' ? 'page' : undefined}
          onClick={() => setTab('now')}
          className={cn(
            'flex min-h-11 flex-col items-center justify-center rounded text-[11px] font-medium',
            tab === 'now' ? 'bg-primary/15 text-foreground' : 'text-muted-foreground',
          )}
        >
          <Clock className="size-4" />
          <span>Now</span>
        </button>
        <button
          type="button"
          aria-current={tab === 'capture' ? 'page' : undefined}
          onClick={() => setTab('capture')}
          className={cn(
            'flex min-h-11 flex-col items-center justify-center rounded text-[11px] font-medium',
            tab === 'capture' ? 'bg-primary/15 text-foreground' : 'text-muted-foreground',
          )}
        >
          <Plus className="size-4" />
          <span>Capture</span>
        </button>
      </nav>
    </div>
  );
}
