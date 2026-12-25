import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Database, FileSearch, Layers, Lock, ShieldAlert } from 'lucide-react';
import { Badge, Button, cn } from '@/ui';
import { BLOCKED_CUSTODY_CLASSES, type KbCustodyClass } from '../../knowledge/kbWikiSync';
import { spanAddress } from '../shell/omnibar';
import { kbAssertionAddress, type Citation, type Evidence } from './evidence';
import { collapseOrigins, formatOriginBadgeText, normalizePdfBbox, type OriginCollapseSummary } from './originCollapse';

export interface LocatorPreviewProps {
  citation: Citation;
  onClose?: () => void;
}

/**
 * Offline UTF-8 span & `locator.v1` PDF `(page, bbox)` preview.
 * Renders highlighted UTF-8 quote offsets and, when PDF bounding-box metadata is present,
 * an offline SVG page preview highlighting `[x0, y0, x1, y1]`.
 */
export function LocatorPreview({ citation, onClose }: LocatorPreviewProps) {
  const locator = citation.locator;
  const pdfBox = locator ? normalizePdfBbox(locator) : null;
  const hasBytes = locator?.byteStart !== undefined && locator?.byteEnd !== undefined;

  return (
    <div
      aria-label={`Locator preview for ${citation.title || citation.sourceKey}`}
      className="space-y-2 rounded-md border border-border bg-background p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
          <FileSearch className="size-3.5 text-primary" aria-hidden="true" />
          <span>{citation.title || citation.sourceKey}</span>
          {citation.originOrg && (
            <Badge variant="outline" className="text-[10px] font-normal">
              {citation.originOrg}
            </Badge>
          )}
        </div>
        {onClose && (
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onClose}>
            Close preview
          </Button>
        )}
      </div>

      {/* Offline UTF-8 span highlight */}
      <div className="rounded border border-border bg-surface p-2.5">
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {citation.before}
          <mark className="rounded-sm bg-primary/20 px-0.5 text-foreground">{citation.quote}</mark>
          {citation.after}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
          <span>UTF-8 chars {citation.startChar}–{citation.endChar}</span>
          {hasBytes && <span>bytes {locator!.byteStart}–{locator!.byteEnd}</span>}
          <code className="select-all break-all">{spanAddress(citation.pubId, citation.startChar, citation.endChar)}</code>
        </div>
      </div>

      {/* Offline locator.v1 PDF (page, bbox) SVG overlay preview */}
      {locator && pdfBox && (
        <div className="space-y-1.5 rounded border border-border bg-surface/60 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
            <span>
              locator.v1 · Page {locator.page ?? 1} · bbox [{locator.bbox!.map((n) => Number(n.toFixed(3))).join(', ')}]
            </span>
            {locator.sha256 && <span title={locator.sha256}>sha256:{locator.sha256.slice(0, 12)}</span>}
          </div>
          <svg
            role="img"
            aria-label={`PDF page ${locator.page ?? 1} bounding box preview`}
            viewBox="0 0 100 130"
            className="h-44 w-36 rounded border border-border-strong bg-background shadow-sm"
          >
            {/* Simulated offline page text lines */}
            <rect x="0" y="0" width="100" height="130" fill="hsl(var(--background))" />
            {[14, 22, 30, 42, 50, 58, 66, 78, 86, 94, 106, 114].map((lineY) => (
              <line
                key={lineY}
                x1="10"
                y1={lineY}
                x2={lineY % 24 === 0 ? '72' : '90'}
                y2={lineY}
                stroke="hsl(var(--border))"
                strokeWidth="1.5"
              />
            ))}
            {/* Highlighted locator.v1 bbox overlay scaled onto 100x130 aspect */}
            <rect
              data-testid="pdf-bbox-rect"
              x={pdfBox.x}
              y={Number(((pdfBox.y / 100) * 130).toFixed(2))}
              width={pdfBox.width}
              height={Number(Math.max(3, (pdfBox.height / 100) * 130).toFixed(2))}
              fill="hsl(var(--primary) / 0.22)"
              stroke="hsl(var(--primary))"
              strokeWidth="1.2"
              rx="1"
            />
            <text
              x="4"
              y="126"
              fontSize="6"
              fill="hsl(var(--muted-foreground))"
            >
              p.{locator.page ?? 1}
            </text>
          </svg>
        </div>
      )}
    </div>
  );
}

export interface OriginCollapseDrawerProps {
  evidence: Evidence;
  defaultOpen?: boolean;
  className?: string;
  /** Optional ADR-009 KB routing overrides when parsed from a `noesis-evidence` fence. */
  kbId?: string | null;
  assertionId?: string | null;
  custodyClass?: KbCustodyClass | null;
  onOpenKb?: (kbId: string, assertionId?: string) => void;
}

/**
 * Domain III v2.2 Origin Badge, epistemic status badges (`ABSTAIN`, `retracted_origin`,
 * `degraded_numeracy`), ADR-009 `kb_id`/`assertion_id`/custody routing badges, expandable
 * Collapsed Origin / Reprint Tree, and offline UTF-8 / `locator.v1` PDF `(page, bbox)` preview.
 */
export function OriginCollapseDrawer({
  evidence,
  defaultOpen = false,
  className,
  kbId: givenKbId,
  assertionId: givenAssertionId,
  custodyClass: givenCustodyClass,
  onOpenKb,
}: OriginCollapseDrawerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [selectedCitationKey, setSelectedCitationKey] = useState<string | null>(null);

  const resolvedKbId = givenKbId ?? evidence.kbId ?? null;
  const resolvedAssertionId = givenAssertionId ?? evidence.assertionId ?? null;
  const resolvedCustodyClass = givenCustodyClass ?? evidence.custodyClass ?? null;
  const isPrivateCustody = Boolean(resolvedCustodyClass && BLOCKED_CUSTODY_CLASSES.has(resolvedCustodyClass));

  const summary: OriginCollapseSummary = useMemo(
    () => collapseOrigins(evidence.citations, evidence),
    [evidence],
  );
  const badgeText = useMemo(() => formatOriginBadgeText(summary, evidence), [summary, evidence]);

  const citationKey = (citation: Citation, idx: number) => `${citation.pubId}:${citation.startChar}:${idx}`;
  const selectedCitation = useMemo(() => {
    if (!selectedCitationKey) return null;
    for (let gIndex = 0; gIndex < summary.groups.length; gIndex++) {
      const group = summary.groups[gIndex];
      const all = [group.primary, ...group.collapsed];
      for (let i = 0; i < all.length; i++) {
        if (citationKey(all[i], gIndex * 100 + i) === selectedCitationKey) return all[i];
      }
    }
    return null;
  }, [selectedCitationKey, summary.groups]);

  const showAbstain = evidence.verdict === 'ABSTAIN' || Boolean(evidence.abstainReason);
  const showRetracted = summary.hasRetractedOrigin || Boolean(evidence.retractedOrigin) || evidence.abstainReason === 'retracted_origin';
  const showDegradedNumeracy = summary.hasDegradedNumeracy || Boolean(evidence.degradedNumeracy);

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" data-testid="origin-badge" className="gap-1 text-xs font-normal">
          <Layers className="size-3 text-primary" aria-hidden="true" />
          {badgeText}
        </Badge>

        {showAbstain && (
          <Badge variant="secondary" data-testid="abstain-badge" className="text-xs">
            ABSTAIN{evidence.abstainReason ? ` · ${evidence.abstainReason}` : ''}
          </Badge>
        )}

        {showRetracted && (
          <Badge variant="destructive" data-testid="retracted-origin-badge" className="gap-1 text-xs">
            <ShieldAlert className="size-3" aria-hidden="true" />
            retracted_origin
          </Badge>
        )}

        {showDegradedNumeracy && (
          <Badge variant="outline" data-testid="degraded-numeracy-badge" className="gap-1 border-warning/60 text-xs text-warning">
            <AlertTriangle className="size-3" aria-hidden="true" />
            degraded_numeracy
          </Badge>
        )}

        {resolvedKbId && (
          onOpenKb ? (
            <button
              type="button"
              data-testid="origin-kb-badge"
              title={kbAssertionAddress(resolvedKbId, resolvedAssertionId ?? undefined)}
              onClick={() => onOpenKb(resolvedKbId, resolvedAssertionId ?? undefined)}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-primary hover:bg-muted"
            >
              <Database className="size-3" aria-hidden="true" />
              KB: {resolvedKbId}
            </button>
          ) : (
            <Badge
              variant="outline"
              data-testid="origin-kb-badge"
              title={kbAssertionAddress(resolvedKbId, resolvedAssertionId ?? undefined)}
              className="gap-1 text-xs font-normal"
            >
              <Database className="size-3 text-primary" aria-hidden="true" />
              KB: {resolvedKbId}
            </Badge>
          )
        )}

        {resolvedAssertionId && (
          <Badge variant="outline" data-testid="origin-assertion-badge" className="font-mono text-[11px] font-normal">
            {resolvedAssertionId}
          </Badge>
        )}

        {resolvedCustodyClass && (
          <Badge
            variant={isPrivateCustody ? 'destructive' : 'secondary'}
            data-testid="origin-custody-badge"
            className="gap-1 text-xs font-normal"
          >
            {isPrivateCustody && <Lock className="size-3" aria-hidden="true" />}
            {resolvedCustodyClass}
          </Badge>
        )}

        {summary.groups.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={open}
            className="h-6 px-2 text-xs"
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? <ChevronDown className="size-3" aria-hidden="true" /> : <ChevronRight className="size-3" aria-hidden="true" />}
            Origin tree ({summary.groups.length})
          </Button>
        )}
      </div>

      {open && summary.groups.length > 0 && (
        <div
          aria-label="Collapsed origin tree"
          data-testid="origin-collapse-tree"
          className="space-y-2.5 rounded-md border border-border bg-surface/50 p-3 text-xs"
        >
          <ul className="space-y-2">
            {summary.groups.map((group, gIndex) => {
              const primaryKey = citationKey(group.primary, gIndex * 100);
              return (
                <li key={`${group.originOrg}:${gIndex}`} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-foreground">
                      {group.isUnknownBucket ? 'unknown (unattributed cap: 1)' : group.originOrg}
                    </span>
                    {group.retracted && (
                      <Badge variant="destructive" className="text-[10px]">retracted</Badge>
                    )}
                    {group.primary.locator?.bbox && (
                      <Badge variant="outline" className="font-mono text-[10px] font-normal">
                        p.{group.primary.locator.page ?? 1}
                      </Badge>
                    )}
                    {group.collapsed.length > 0 && (
                      <span className="text-muted-foreground">
                        +{group.collapsed.length} collapsed
                        {group.wireReprints > 0 ? ` (${group.wireReprints} wire)` : ''}
                        {group.affiliatedSubsidiaries > 0 ? ` (${group.affiliatedSubsidiaries} affiliated)` : ''}
                      </span>
                    )}
                    <button
                      type="button"
                      className="ml-auto text-primary underline-offset-2 hover:underline"
                      onClick={() => setSelectedCitationKey(selectedCitationKey === primaryKey ? null : primaryKey)}
                    >
                      {selectedCitationKey === primaryKey ? 'Hide span' : 'Preview span'}
                    </button>
                  </div>

                  {group.retractionNotices.length > 0 && (
                    <p className="text-[11px] text-destructive">
                      Retraction notice: {group.retractionNotices.join(' · ')}
                    </p>
                  )}

                  {group.collapsed.length > 0 && (
                    <ul className="ml-3 space-y-1 border-l border-border pl-3 text-muted-foreground">
                      {group.collapsed.map((member, mIndex) => {
                        const memberKey = citationKey(member, gIndex * 100 + mIndex + 1);
                        const relation = member.originKind === 'affiliated_subsidiary' || (member.parentOrg && member.publisher && member.parentOrg !== member.publisher)
                          ? `affiliated subsidiary of ${group.originOrg}`
                          : group.isUnknownBucket
                            ? 'unattributed source'
                            : `wire reprint of ${group.originOrg}`;
                        return (
                          <li key={memberKey} className="flex flex-wrap items-center gap-1.5">
                            <span>{member.publisher || member.title || member.sourceKey}</span>
                            <span className="text-[11px] opacity-80">· {relation}</span>
                            <button
                              type="button"
                              className="ml-auto text-primary underline-offset-2 hover:underline"
                              onClick={() => setSelectedCitationKey(selectedCitationKey === memberKey ? null : memberKey)}
                            >
                              {selectedCitationKey === memberKey ? 'Hide span' : 'Preview'}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>

          {selectedCitation && (
            <LocatorPreview citation={selectedCitation} onClose={() => setSelectedCitationKey(null)} />
          )}
        </div>
      )}
    </div>
  );
}
