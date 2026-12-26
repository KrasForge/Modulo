import { useMemo, useState } from 'react';
import { Alert, AlertDescription, AlertTitle, Badge, Button, cn } from '@/ui';
import {
  BASANOS_SEVERITY_JUDGE_PLUGIN_ID,
  BASANOS_SEVERITY_JUDGE_PLUGIN_NUMBER,
  INCIDENT_POSTMORTEM_DESK_PLUGIN_ID,
  INCIDENT_POSTMORTEM_DESK_PLUGIN_NUMBER,
  isPublicGardenBlocked,
  stripAnsiEscapes,
  validateSignedCapsuleForAttachment,
  type BasanosSeverityLink,
  type LaplaceReceiptV1,
  type PostmortemCapsuleSummary,
} from './laplaceContracts';

export interface IncidentPostmortemDeskProps {
  label?: string;
  incidentId: string;
  postmortemTitle: string;
  otlpTraceId?: string;
  p10RegressionMonitor?: string;
  fiveWhys: string[];
  custodyClass: string;
  maxExposure: string;
  tlp: string;
  attachedCapsules: PostmortemCapsuleSummary[];
  candidateReceipt?: LaplaceReceiptV1 | null;
  severityLinks?: BasanosSeverityLink[];
  onAttachCapsule?: (receipt: LaplaceReceiptV1) => void;
  onBindSeverityJudge?: (findingId: string, receipt: LaplaceReceiptV1) => void;
  className?: string;
}

/**
 * `#070` `engineering.incident_postmortem_desk` (`ADR-0022`, `LAPLACE-313`): blameless incident
 * postmortem builder attaching verified, signed `.laplace` reproducer capsules, enforcing Public
 * Garden custody isolation (`engagement_airgap` / `tlp_restricted` / `personal_private`), and
 * linking directly to `#045` `inbox.basanos_severity_judge` findings.
 */
export function IncidentPostmortemDesk({
  label = 'Incident Postmortem Desk (#070)',
  incidentId,
  postmortemTitle,
  otlpTraceId,
  p10RegressionMonitor,
  fiveWhys,
  custodyClass,
  maxExposure,
  tlp,
  attachedCapsules,
  candidateReceipt,
  severityLinks = [],
  onAttachCapsule,
  onBindSeverityJudge,
  className,
}: IncidentPostmortemDeskProps) {
  const [rejectionBanner, setRejectionBanner] = useState<{ code: string; message: string } | null>(
    null,
  );

  const safeTitle = useMemo(() => stripAnsiEscapes(postmortemTitle).sanitized, [postmortemTitle]);
  const safeWhys = useMemo(
    () => fiveWhys.map((w) => stripAnsiEscapes(w).sanitized),
    [fiveWhys],
  );
  const publicGardenBlocked = isPublicGardenBlocked(custodyClass, maxExposure, tlp);

  const candidateValidation = useMemo(
    () =>
      candidateReceipt
        ? validateSignedCapsuleForAttachment(candidateReceipt, custodyClass, maxExposure, tlp, false)
        : null,
    [candidateReceipt, custodyClass, maxExposure, tlp],
  );

  const handleAttachCandidate = (publishToPublicGarden: boolean) => {
    if (!candidateReceipt) return;
    const validation = validateSignedCapsuleForAttachment(
      candidateReceipt,
      custodyClass,
      maxExposure,
      tlp,
      publishToPublicGarden,
    );
    if (!validation.allowed) {
      setRejectionBanner({
        code: validation.reasonCode ?? 'CAPSULE_REJECTED',
        message: validation.message ?? 'Capsule failed verification.',
      });
      return;
    }
    setRejectionBanner(null);
    onAttachCapsule?.(candidateReceipt);
  };

  const handleBindSeverity = (findingId: string) => {
    if (!candidateReceipt) return;
    const validation = validateSignedCapsuleForAttachment(
      candidateReceipt,
      custodyClass,
      maxExposure,
      tlp,
      false,
    );
    if (!validation.allowed) {
      setRejectionBanner({
        code: validation.reasonCode ?? 'CAPSULE_REJECTED',
        message: validation.message ?? 'Unverified capsule cannot bind to #045 severity judge.',
      });
      return;
    }
    setRejectionBanner(null);
    onBindSeverityJudge?.(findingId, candidateReceipt);
  };

  return (
    <section
      aria-label={label}
      data-testid="incident-postmortem-desk"
      data-plugin-id={INCIDENT_POSTMORTEM_DESK_PLUGIN_ID}
      data-plugin-number={INCIDENT_POSTMORTEM_DESK_PLUGIN_NUMBER}
      data-public-garden-blocked={String(publicGardenBlocked)}
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" data-testid="postmortem-incident-id" className="font-mono text-[11px]">
            {incidentId}
          </Badge>
          <Badge
            variant={publicGardenBlocked ? 'destructive' : 'secondary'}
            data-testid="postmortem-custody-badge"
            className="font-mono text-[11px]"
          >
            {custodyClass} · {tlp} · {publicGardenBlocked ? 'Public Garden BLOCKED' : 'Public Eligible'}
          </Badge>
        </div>
        {otlpTraceId && (
          <span data-testid="postmortem-otlp-trace" className="font-mono text-muted-foreground">
            OTLP: {otlpTraceId}
          </span>
        )}
      </div>

      <div className="rounded-md border border-border bg-background/70 p-2.5 text-xs">
        <div data-testid="postmortem-title" className="font-semibold text-foreground">
          {safeTitle}
        </div>
        {p10RegressionMonitor && (
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            p10 monitor: {p10RegressionMonitor}
          </div>
        )}
        <ol data-testid="postmortem-five-whys" className="mt-2 list-decimal space-y-0.5 pl-4 text-muted-foreground">
          {safeWhys.map((why, idx) => (
            <li key={idx}>{why}</li>
          ))}
        </ol>
      </div>

      {rejectionBanner && (
        <Alert variant="destructive" data-testid="postmortem-rejection-alert">
          <AlertTitle className="font-mono text-xs">{rejectionBanner.code}</AlertTitle>
          <AlertDescription className="text-xs">{rejectionBanner.message}</AlertDescription>
        </Alert>
      )}

      {candidateReceipt && (
        <div
          data-testid="postmortem-candidate-capsule"
          className="rounded-md border border-border bg-background/60 p-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wide text-muted-foreground">
              Candidate .laplace Reproducer Capsule
            </span>
            <Badge
              variant={candidateValidation?.allowed ? 'secondary' : 'destructive'}
              data-testid="postmortem-candidate-status"
              className="font-mono text-[11px]"
            >
              {candidateValidation?.allowed
                ? `VERIFIED · epochs_diverged=${candidateReceipt.canary_double_run.epochs_diverged}`
                : candidateValidation?.reasonCode ?? 'UNVERIFIED'}
            </Badge>
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            target: {candidateReceipt.target_sha256} · signer:{' '}
            {candidateReceipt.signer_key_id ?? 'UNSIGNED'}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              data-testid="postmortem-attach-capsule-btn"
              onClick={() => handleAttachCandidate(false)}
            >
              Attach Signed Capsule
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="postmortem-publish-garden-btn"
              onClick={() => handleAttachCandidate(true)}
            >
              Attempt Public Garden Publish
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-md border border-border bg-background/60 p-2.5 text-xs">
        <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
          Attached Signed .laplace Capsules ({attachedCapsules.length})
        </h3>
        {attachedCapsules.length === 0 ? (
          <div className="mt-1 text-muted-foreground">No verified capsules attached yet.</div>
        ) : (
          <ul data-testid="postmortem-attached-list" className="mt-1.5 space-y-1 font-mono text-[11px]">
            {attachedCapsules.map((cap) => (
              <li
                key={cap.capsule_id}
                data-testid={`postmortem-capsule-${cap.capsule_id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-surface/50 px-2 py-1"
              >
                <span>
                  <span className="font-semibold text-foreground">{cap.capsule_id}</span> ·{' '}
                  {cap.capsule_sha256.slice(0, 24)}… · signer={cap.signer_key_id}
                </span>
                <Badge variant="secondary" className="font-mono text-[10px]">
                  CANARY OK (div={cap.epochs_diverged})
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div
        data-testid="postmortem-basanos-judge-panel"
        data-linked-plugin-id={BASANOS_SEVERITY_JUDGE_PLUGIN_ID}
        data-linked-plugin-number={BASANOS_SEVERITY_JUDGE_PLUGIN_NUMBER}
        className="rounded-md border border-border bg-background/60 p-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
            Linked Basanos Severity Judge (#045 · {BASANOS_SEVERITY_JUDGE_PLUGIN_ID})
          </h3>
          <Badge variant="outline" className="font-mono text-[10px]">
            #045 reviewer_gate
          </Badge>
        </div>
        {severityLinks.length === 0 ? (
          <div className="mt-1 text-muted-foreground">No Basanos severity findings linked.</div>
        ) : (
          <ul data-testid="postmortem-severity-links" className="mt-1.5 space-y-1 font-mono text-[11px]">
            {severityLinks.map((link) => (
              <li
                key={link.finding_id}
                data-testid={`severity-link-${link.finding_id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-surface/50 px-2 py-1"
              >
                <span>
                  <span className="font-semibold text-foreground">{link.finding_id}</span> [
                  {link.severity} · {link.phase} · {link.verdict_kind}]
                  {link.capsule_id ? ` · capsule=${link.capsule_id}` : ''}
                </span>
                <div className="flex items-center gap-2">
                  <Badge
                    variant={link.canary_verified ? 'secondary' : 'destructive'}
                    className="font-mono text-[10px]"
                  >
                    {link.canary_verified ? 'CAPSULE VERIFIED' : 'PENDING CAPSULE'}
                  </Badge>
                  {candidateReceipt && onBindSeverityJudge && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`bind-severity-btn-${link.finding_id}`}
                      onClick={() => handleBindSeverity(link.finding_id)}
                    >
                      Bind to #045
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
