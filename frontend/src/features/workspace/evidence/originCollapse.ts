import type { Citation, Evidence, PdfBboxLocator } from './evidence';

export interface OriginGroup {
  /** Canonical origin organization (or `'unknown'` for all unattributed sources capped as 1 bucket). */
  originOrg: string;
  isUnknownBucket: boolean;
  primary: Citation;
  /** Wire reprints, corporate-affiliated subsidiaries, and additional unattributed entries collapsed under this origin. */
  collapsed: Citation[];
  wireReprints: number;
  affiliatedSubsidiaries: number;
  retracted: boolean;
  retractionNotices: string[];
  stances: ('supports' | 'refutes')[];
}

export interface OriginCollapseSummary {
  groups: OriginGroup[];
  /** Number of non-retracted independent origins (unknown unattributed sources capped at 1). */
  independentOrigins: number;
  totalOriginsBeforeRetraction: number;
  wireReprintsCollapsed: number;
  hasUnknownBucket: boolean;
  hasRetractedOrigin: boolean;
  hasDegradedNumeracy: boolean;
  vintageDate: string | null;
}

const UNKNOWN_KEY = '__unknown__';

function canonicalOriginInfo(citation: Citation): { key: string; label: string; isUnknown: boolean } {
  if (citation.originKind === 'unknown') {
    return { key: UNKNOWN_KEY, label: 'unknown', isUnknown: true };
  }
  const raw = (citation.parentOrg || citation.originOrg || citation.wireAgency || citation.publisher || '').trim();
  if (!raw || raw.toLowerCase() === 'unknown' || raw.toLowerCase() === 'anonymous') {
    return { key: UNKNOWN_KEY, label: 'unknown', isUnknown: true };
  }
  return { key: raw.toLowerCase(), label: raw, isUnknown: false };
}

function isoDateOnly(value?: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? match[1] : null;
}

/**
 * Collapses citations into canonical `origin_org` groups per Noesis INV-03:
 * - Wire reprints (dpa / AP / Reuters / etc.) and corporate-affiliated subsidiaries collapse to 1 `origin_org`.
 * - All unattributed/anonymous sources collapse into at most 1 `unknown` bucket.
 * - Retracted origins are tracked explicitly and excluded from valid independent support counts.
 */
export function collapseOrigins(citations: readonly Citation[], evidence?: Partial<Evidence>): OriginCollapseSummary {
  const buckets = new Map<string, { label: string; isUnknown: boolean; items: Citation[] }>();

  for (const citation of citations) {
    const info = canonicalOriginInfo(citation);
    const existing = buckets.get(info.key);
    if (existing) {
      existing.items.push(citation);
    } else {
      buckets.set(info.key, { label: info.label, isUnknown: info.isUnknown, items: [citation] });
    }
  }

  const groups: OriginGroup[] = [];
  let wireReprintsCollapsed = 0;
  let hasUnknownBucket = false;
  let hasRetractedOrigin = Boolean(evidence?.retractedOrigin || evidence?.abstainReason === 'retracted_origin');
  let hasDegradedNumeracy = Boolean(evidence?.degradedNumeracy);

  for (const bucket of buckets.values()) {
    if (bucket.isUnknown) hasUnknownBucket = true;

    // Prefer an explicit primary non-reprint citation as the canonical representative.
    const primaryIndex = bucket.items.findIndex((item) => item.originKind === 'primary');
    const chosenIndex = primaryIndex >= 0 ? primaryIndex : 0;
    const primary = bucket.items[chosenIndex];
    const collapsed = bucket.items.filter((_, index) => index !== chosenIndex);

    let wireReprints = 0;
    let affiliatedSubsidiaries = 0;
    for (const member of collapsed) {
      if (member.originKind === 'affiliated_subsidiary' || (member.parentOrg && member.publisher && member.parentOrg.toLowerCase() !== member.publisher.toLowerCase())) {
        affiliatedSubsidiaries += 1;
      } else {
        wireReprints += 1;
      }
    }
    wireReprintsCollapsed += collapsed.length;

    const retracted = bucket.items.some((item) => item.retracted === true);
    if (retracted) hasRetractedOrigin = true;
    if (bucket.items.some((item) => item.degradedNumeracy === true)) hasDegradedNumeracy = true;

    const retractionNotices = bucket.items
      .map((item) => item.retractionNotice?.trim())
      .filter((notice): notice is string => Boolean(notice));

    const stances = [...new Set(
      bucket.items
        .map((item) => item.stance)
        .filter((stance): stance is 'supports' | 'refutes' => stance === 'supports' || stance === 'refutes'),
    )];

    groups.push({
      originOrg: bucket.label,
      isUnknownBucket: bucket.isUnknown,
      primary,
      collapsed,
      wireReprints,
      affiliatedSubsidiaries,
      retracted,
      retractionNotices,
      stances,
    });
  }

  // Sort non-unknown primary groups first, keeping deterministic insertion order otherwise.
  groups.sort((a, b) => Number(a.isUnknownBucket) - Number(b.isUnknownBucket));

  const totalOriginsBeforeRetraction = groups.length;
  const computedIndependent = groups.filter((g) => !g.retracted).length;
  const independentOrigins = citations.length === 0 && typeof evidence?.effectiveOrigins === 'number'
    ? evidence.effectiveOrigins
    : computedIndependent;

  const effectiveCollapsed = Math.max(wireReprintsCollapsed, evidence?.reprintsCollapsed ?? 0);

  const explicitVintage = isoDateOnly(evidence?.vintageDate);
  const citationVintages = citations
    .map((c) => isoDateOnly(c.vintageDate) ?? isoDateOnly(c.recordedAt))
    .filter((d): d is string => Boolean(d))
    .sort();
  const vintageDate = explicitVintage ?? citationVintages.at(-1) ?? isoDateOnly(evidence?.recordedAt);

  return {
    groups,
    independentOrigins,
    totalOriginsBeforeRetraction,
    wireReprintsCollapsed: effectiveCollapsed,
    hasUnknownBucket,
    hasRetractedOrigin,
    hasDegradedNumeracy,
    vintageDate,
  };
}

/**
 * Formats the canonical Domain III Origin Badge string, e.g.:
 * `3 independent origins · 7 wire reprints collapsed · Vintage: 2026-11-30`
 */
export function formatOriginBadgeText(summary: OriginCollapseSummary, evidence?: Partial<Evidence>): string {
  const originCount = evidence && summary.groups.length === 0
    ? evidence.effectiveOrigins ?? summary.independentOrigins
    : summary.independentOrigins;
  const parts: string[] = [
    `${originCount} independent ${originCount === 1 ? 'origin' : 'origins'}`,
  ];
  if (summary.wireReprintsCollapsed > 0) {
    parts.push(`${summary.wireReprintsCollapsed} wire ${summary.wireReprintsCollapsed === 1 ? 'reprint' : 'reprints'} collapsed`);
  }
  if (summary.vintageDate) {
    parts.push(`Vintage: ${summary.vintageDate}`);
  }
  return parts.join(' · ');
}

export interface NormalizedSvgBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Normalizes a `locator.v1` PDF bounding box `[x0, y0, x1, y1]` into percentage `[0..100]`
 * coordinates for the offline SVG page preview. Supports both normalized `[0..1]` coordinates
 * and PDF point space (defaulting to US Letter `612 x 792` when values exceed 1).
 */
export function normalizePdfBbox(locator: PdfBboxLocator): NormalizedSvgBox | null {
  if (!locator.bbox || locator.bbox.length !== 4) return null;
  const [rawX0, rawY0, rawX1, rawY1] = locator.bbox;
  if (![rawX0, rawY0, rawX1, rawY1].every((n) => Number.isFinite(n))) return null;
  const maxVal = Math.max(Math.abs(rawX0), Math.abs(rawY0), Math.abs(rawX1), Math.abs(rawY1));
  const isNormalized = maxVal <= 1;
  const pageWidth = isNormalized ? 1 : (locator.pageWidth && locator.pageWidth > 0 ? locator.pageWidth : 612);
  const pageHeight = isNormalized ? 1 : (locator.pageHeight && locator.pageHeight > 0 ? locator.pageHeight : 792);

  const x0 = Math.max(0, Math.min(100, (Math.min(rawX0, rawX1) / pageWidth) * 100));
  const x1 = Math.max(0, Math.min(100, (Math.max(rawX0, rawX1) / pageWidth) * 100));
  const y0 = Math.max(0, Math.min(100, (Math.min(rawY0, rawY1) / pageHeight) * 100));
  const y1 = Math.max(0, Math.min(100, (Math.max(rawY0, rawY1) / pageHeight) * 100));

  return {
    x: Number(x0.toFixed(2)),
    y: Number(y0.toFixed(2)),
    width: Number(Math.max(2, x1 - x0).toFixed(2)),
    height: Number(Math.max(2, y1 - y0).toFixed(2)),
  };
}
