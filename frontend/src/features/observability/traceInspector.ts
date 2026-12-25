/**
 * ADR-0014 (`MODULO-224`) Read-only OTLP / `traces.parquet` / Jaeger trace projector & scorecard model.
 *
 * Strictly stateless projector (`storage: "stateless_projector"`, 0 PostgreSQL writes).
 * Upholds `OBS-INV-01` (zero plaintext prompt/completion projection): raw `gen_ai.prompt` and
 * `gen_ai.completion` keys are stripped if ever present, exposing only digests, token counts,
 * latency, outcomes, lock waits, PrefixGuard cache hits, Scrubber counters, and receipt links.
 */

export const TRACE_INSPECTOR_PLUGIN_ID = 'platform.trace_inspector' as const;
export const AGENT_ANOMALY_PLUGIN_ID = 'inbox.agent_anomaly' as const;
export const TRACE_INSPECTOR_STORAGE_MODE = 'stateless_projector' as const;

export const DEFAULT_FLOCK_BOTTLENECK_MS = 100;
export const PREFIX_CACHE_HIT_GATE_RATIO = 0.85;

export type McpToolOutcome = 'ok' | 'tool_error' | 'abstain' | 'protocol_error';

export type CustodyClass =
  | 'public_reference'
  | 'topical_corpus'
  | 'engagement_airgap'
  | 'owner_private'
  | 'tlp_restricted';

export type SpanLayer = 'praxis_node' | 'techne_turn' | 'mcp_tool' | 'engine';

export type SpanStatus = 'UNSET' | 'OK' | 'ERROR';

export interface ReceiptLink {
  engine: 'noesis' | 'logos';
  ref: string;
  sha256?: string;
  label: string;
}

export type SpanAttributeValue = string | number | boolean | readonly string[];

export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  layer: SpanLayer;
  startTimeMs: number;
  endTimeMs: number;
  durationMs: number;
  status: SpanStatus;
  outcome?: McpToolOutcome;
  isError: boolean;
  attributes: Readonly<Record<string, SpanAttributeValue>>;
  processId?: string;
  nodeId?: string;
  attemptId?: number;
  profile?: string;
  phase?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  prefixCacheHit?: boolean;
  flockWaitMs?: number;
  spillBytes?: number;
  scrubberRedactions: number;
  custodyClass?: CustodyClass;
  artifactSha256?: string;
  receiptLinks: readonly ReceiptLink[];
}

export type SpanHighlightKind =
  | 'tool_error'
  | 'abstain'
  | 'protocol_error'
  | 'flock_bottleneck'
  | 'prefix_cache_miss'
  | 'scrubber_redaction';

export interface SpanHighlight {
  kind: SpanHighlightKind;
  severity: 'error' | 'warning' | 'info';
  label: string;
  detail: string;
}

export interface WaterfallNode {
  span: TraceSpan;
  depth: number;
  offsetPercent: number;
  widthPercent: number;
  highlights: readonly SpanHighlight[];
  children: readonly WaterfallNode[];
}

export interface TraceWaterfallSummary {
  totalSpans: number;
  praxisNodeCount: number;
  techneTurnCount: number;
  mcpToolCallCount: number;
  toolErrorCount: number;
  abstainCount: number;
  protocolErrorCount: number;
  prefixCacheHits: number;
  prefixCacheMisses: number;
  prefixCacheHitRatio: number | null;
  totalFlockWaitMs: number;
  flockBottleneckCount: number;
  totalScrubberRedactions: number;
  hasRestrictedCustody: boolean;
  receiptLinks: readonly ReceiptLink[];
}

export interface SpanWaterfall {
  traceId: string;
  processId?: string;
  startTimeMs: number;
  endTimeMs: number;
  totalDurationMs: number;
  roots: readonly WaterfallNode[];
  flatNodes: readonly WaterfallNode[];
  summary: TraceWaterfallSummary;
}

/** Deterministic per-run scorecard emitted by `praxis-eval` (`ADR-0014 §5.1`). */
export interface TrajectoryScorecard {
  schema: 'aristoteles.trajectory-scorecard-v1';
  process_id: string;
  profile: string;
  total_turns: number;
  total_cost_usd: number;
  wall_seconds: number;
  heavy_flock_wait_seconds: number;
  prefix_cache_hit_ratio: number;
  mcp_calls_total: number;
  mcp_tool_errors: number;
  mcp_protocol_errors: number;
  duplicate_failing_calls: number;
  scrubber_redactions: number;
  verdict: 'PASS' | 'FAIL' | 'ANOMALY';
}

export type AnomalyBreachKind =
  | 'cost_spike'
  | 'duplicate_failing_calls'
  | 'scrubber_redactions'
  | 'unrecovered_tool_error';

export interface AnomalyBreach {
  kind: AnomalyBreachKind;
  severity: 'critical' | 'warning';
  title: string;
  detail: string;
}

/** Structured payload carried by `inbox.agent_anomaly` (`kind = "agent_anomaly"`). */
export interface AgentAnomalyPayload {
  schema?: 'aristoteles.agent-anomaly-v1';
  process_id: string;
  trace_id: string;
  profile: string;
  cost_usd?: number;
  median_cost_usd?: number;
  duplicate_failing_calls?: number;
  scrubber_redactions?: number;
  unrecovered_tool_errors?: number;
  failing_tool?: string;
  recommended_profile?: string;
  recommended_max_turns?: number;
  recommended_cost_cap_usd?: number;
  scorecard?: TrajectoryScorecard;
  receipt_refs?: readonly string[];
}

const REDACTED_CONTENT_ATTRS = new Set([
  'gen_ai.prompt',
  'gen_ai.completion',
  'gen_ai.input.messages',
  'gen_ai.output.messages',
  'mcp.tool.result.body',
  'mcp.tool.arguments.raw',
]);

const VALID_OUTCOMES = new Set<McpToolOutcome>(['ok', 'tool_error', 'abstain', 'protocol_error']);
const VALID_CUSTODY_CLASSES = new Set<CustodyClass>([
  'public_reference',
  'topical_corpus',
  'engagement_airgap',
  'owner_private',
  'tlp_restricted',
]);
const RESTRICTED_CUSTODY_CLASSES = new Set<CustodyClass>([
  'engagement_airgap',
  'owner_private',
  'tlp_restricted',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function extractOtlpAnyValue(raw: unknown): SpanAttributeValue | undefined {
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw;
  if (!isRecord(raw)) return undefined;
  if (typeof raw.stringValue === 'string') return raw.stringValue;
  if (typeof raw.boolValue === 'boolean') return raw.boolValue;
  if (raw.intValue !== undefined) {
    const n = asNumber(raw.intValue);
    if (n !== undefined) return n;
  }
  if (raw.doubleValue !== undefined) {
    const n = asNumber(raw.doubleValue);
    if (n !== undefined) return n;
  }
  if (isRecord(raw.arrayValue) && Array.isArray(raw.arrayValue.values)) {
    const items = raw.arrayValue.values
      .map((item) => extractOtlpAnyValue(item))
      .filter((item): item is string => typeof item === 'string');
    return items;
  }
  return undefined;
}

function normalizeAttributes(
  rawAttrs: unknown,
  rowFallbacks?: Record<string, unknown>,
): Record<string, SpanAttributeValue> {
  const attrs: Record<string, SpanAttributeValue> = {};
  const assign = (key: string, value: unknown) => {
    if (REDACTED_CONTENT_ATTRS.has(key)) return;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      attrs[key] = value;
    } else if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
      attrs[key] = [...value];
    }
  };

  if (Array.isArray(rawAttrs)) {
    for (const entry of rawAttrs) {
      if (!isRecord(entry) || typeof entry.key !== 'string') continue;
      if (REDACTED_CONTENT_ATTRS.has(entry.key)) continue;
      const val = 'value' in entry ? extractOtlpAnyValue(entry.value) : undefined;
      if (val !== undefined) attrs[entry.key] = val;
    }
  } else if (isRecord(rawAttrs)) {
    for (const [key, value] of Object.entries(rawAttrs)) {
      assign(key, value);
    }
  }

  if (rowFallbacks) {
    for (const [key, value] of Object.entries(rowFallbacks)) {
      if (key.includes('.') && !(key in attrs)) {
        assign(key, value);
      }
    }
  }

  return attrs;
}

function normalizeTimestampMs(raw: unknown, unitHint?: 'ns' | 'us' | 'ms'): number | undefined {
  const value = asNumber(raw);
  if (value === undefined) return undefined;
  if (unitHint === 'ns') return value / 1_000_000;
  if (unitHint === 'us') return value / 1_000;
  if (unitHint === 'ms') return value;
  // Heuristic for numeric timestamps: ns (~1e18), us (~1e15), ms (~1e12 or relative offsets)
  if (value > 1e16) return value / 1_000_000;
  if (value > 1e13) return value / 1_000;
  return value;
}

function normalizeStatus(raw: unknown, isError: boolean, outcome?: McpToolOutcome, scrubberRedactions = 0): SpanStatus {
  if (scrubberRedactions > 0 || isError || outcome === 'tool_error' || outcome === 'protocol_error') {
    return 'ERROR';
  }
  if (typeof raw === 'string') {
    const upper = raw.toUpperCase();
    if (upper === 'ERROR' || upper === 'STATUS_CODE_ERROR') return 'ERROR';
    if (upper === 'OK' || upper === 'STATUS_CODE_OK') return 'OK';
  } else if (isRecord(raw)) {
    if (raw.code === 2 || raw.code === 'STATUS_CODE_ERROR' || raw.code === 'ERROR') return 'ERROR';
    if (raw.code === 1 || raw.code === 'STATUS_CODE_OK' || raw.code === 'OK') return 'OK';
  }
  return 'OK';
}

function inferLayer(name: string, attrs: Record<string, SpanAttributeValue>): SpanLayer {
  const lower = name.toLowerCase();
  if (
    lower.startsWith('tools/call') ||
    lower.startsWith('mcp.') ||
    typeof attrs['mcp.tool.outcome'] === 'string' ||
    typeof attrs['mcp.method'] === 'string'
  ) {
    return 'mcp_tool';
  }
  if (
    lower.includes('techne') ||
    lower.includes('turn') ||
    typeof attrs['gen_ai.request.model'] === 'string' ||
    typeof attrs['aristoteles.techne.phase'] === 'string' ||
    typeof attrs['aristoteles.techne.prefix_cache_hit'] === 'boolean'
  ) {
    return 'techne_turn';
  }
  if (
    lower.includes('praxis') ||
    lower.includes('node') ||
    typeof attrs['aristoteles.praxis.node_id'] === 'string'
  ) {
    return 'praxis_node';
  }
  return 'engine';
}

function extractReceiptLinks(
  name: string,
  attrs: Record<string, SpanAttributeValue>,
  artifactSha256?: string,
): ReceiptLink[] {
  const links: ReceiptLink[] = [];
  const seen = new Set<string>();

  const pushLink = (engine: 'noesis' | 'logos', ref: string, label: string, sha256?: string) => {
    const key = `${engine}:${ref}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ engine, ref, label, ...(sha256 ? { sha256 } : {}) });
  };

  const explicitNoesis =
    asString(attrs['aristoteles.noesis.receipt_ref']) ?? asString(attrs['noesis.receipt_ref']);
  if (explicitNoesis) {
    pushLink('noesis', explicitNoesis, 'Noesis Receipt', artifactSha256);
  }

  const explicitLogos =
    asString(attrs['aristoteles.logos.receipt_ref']) ?? asString(attrs['logos.receipt_ref']);
  if (explicitLogos) {
    pushLink('logos', explicitLogos, 'Logos Proof Receipt', artifactSha256);
  }

  const genericReceipt =
    asString(attrs['aristoteles.receipt.ref']) ?? asString(attrs['aristoteles.artifact.ref']);
  if (genericReceipt) {
    if (genericReceipt.startsWith('noesis://') || genericReceipt.toLowerCase().includes('noesis')) {
      pushLink('noesis', genericReceipt, 'Noesis Receipt', artifactSha256);
    } else if (genericReceipt.startsWith('logos://') || genericReceipt.toLowerCase().includes('logos')) {
      pushLink('logos', genericReceipt, 'Logos Proof Receipt', artifactSha256);
    }
  }

  const lowerName = name.toLowerCase();
  if (artifactSha256) {
    if (lowerName.includes('noesis/') && !links.some((l) => l.engine === 'noesis')) {
      pushLink('noesis', `noesis://receipt/${artifactSha256}`, `Noesis Receipt (${artifactSha256.slice(0, 8)})`, artifactSha256);
    }
    if (lowerName.includes('logos/') && !links.some((l) => l.engine === 'logos')) {
      pushLink('logos', `logos://receipt/${artifactSha256}`, `Logos Proof (${artifactSha256.slice(0, 8)})`, artifactSha256);
    }
  }

  return links;
}

function parseSingleRow(raw: Record<string, unknown>, fallbackTraceId?: string, timeHint?: 'ns' | 'us' | 'ms'): TraceSpan | null {
  const attrs = normalizeAttributes(raw.attributes ?? raw.tags, raw);

  const traceId =
    asString(raw.traceId) ??
    asString(raw.trace_id) ??
    asString(raw.traceID) ??
    fallbackTraceId ??
    'unknown-trace';
  const spanId =
    asString(raw.spanId) ??
    asString(raw.span_id) ??
    asString(raw.spanID);
  if (!spanId) return null;

  let parentSpanId =
    asString(raw.parentSpanId) ??
    asString(raw.parent_span_id) ??
    asString(raw.parentSpanID) ??
    null;

  if (!parentSpanId && Array.isArray(raw.references)) {
    const childOf = raw.references.find(
      (ref): ref is Record<string, unknown> =>
        isRecord(ref) && (ref.refType === 'CHILD_OF' || ref.ref_type === 'CHILD_OF'),
    );
    if (childOf) {
      parentSpanId = asString(childOf.spanID) ?? asString(childOf.spanId) ?? asString(childOf.span_id) ?? null;
    }
  }

  const name =
    asString(raw.name) ??
    asString(raw.operationName) ??
    asString(raw.operation_name) ??
    spanId;

  const startTimeMs =
    normalizeTimestampMs(raw.startTimeMs ?? raw.start_time_ms, 'ms') ??
    normalizeTimestampMs(raw.startTimeUnixNano ?? raw.start_time_unix_nano, 'ns') ??
    normalizeTimestampMs(raw.startTime ?? raw.start_time, timeHint) ??
    0;

  let endTimeMs =
    normalizeTimestampMs(raw.endTimeMs ?? raw.end_time_ms, 'ms') ??
    normalizeTimestampMs(raw.endTimeUnixNano ?? raw.end_time_unix_nano, 'ns') ??
    normalizeTimestampMs(raw.endTime ?? raw.end_time, timeHint);

  const rawDurationMs =
    asNumber(raw.durationMs ?? raw.duration_ms) ??
    (raw.duration !== undefined
      ? timeHint === 'us'
        ? (asNumber(raw.duration) ?? 0) / 1_000
        : asNumber(raw.duration)
      : undefined);

  if (endTimeMs === undefined) {
    endTimeMs = startTimeMs + Math.max(0, rawDurationMs ?? 0);
  }
  const durationMs = Math.max(0, rawDurationMs ?? endTimeMs - startTimeMs);

  const rawOutcome = asString(attrs['mcp.tool.outcome']) ?? asString(raw.outcome);
  const explicitIsError =
    asBoolean(attrs['mcp.tool.is_error']) ??
    asBoolean(attrs['isError']) ??
    asBoolean(raw.isError) ??
    asBoolean(raw.is_error) ??
    false;

  let outcome: McpToolOutcome | undefined;
  if (rawOutcome && VALID_OUTCOMES.has(rawOutcome as McpToolOutcome)) {
    outcome = rawOutcome as McpToolOutcome;
  } else if (explicitIsError) {
    outcome = 'tool_error';
  }

  const isError = explicitIsError || outcome === 'tool_error';

  const prefixCacheHit =
    asBoolean(attrs['aristoteles.techne.prefix_cache_hit']) ?? asBoolean(raw.prefix_cache_hit);
  const flockWaitMs =
    asNumber(attrs['aristoteles.oikos.flock_wait_ms']) ?? asNumber(raw.flock_wait_ms);
  const scrubberRedactions =
    asNumber(attrs['aristoteles.techne.scrubber_redactions']) ??
    asNumber(raw.scrubber_redactions) ??
    0;
  const spillBytes =
    asNumber(attrs['aristoteles.techne.spill_bytes']) ?? asNumber(raw.spill_bytes);
  const artifactSha256 =
    asString(attrs['aristoteles.artifact.sha256']) ?? asString(raw.artifact_sha256);

  const rawCustody = asString(attrs['aristoteles.custody.class']) ?? asString(raw.custody_class);
  const custodyClass =
    rawCustody && VALID_CUSTODY_CLASSES.has(rawCustody as CustodyClass)
      ? (rawCustody as CustodyClass)
      : undefined;

  const status = normalizeStatus(raw.status, isError, outcome, scrubberRedactions);
  const layer = inferLayer(name, attrs);
  const receiptLinks = extractReceiptLinks(name, attrs, artifactSha256);

  return {
    traceId,
    spanId,
    parentSpanId,
    name,
    layer,
    startTimeMs,
    endTimeMs,
    durationMs,
    status,
    ...(outcome ? { outcome } : {}),
    isError,
    attributes: attrs,
    processId: asString(attrs['aristoteles.praxis.process_id']) ?? asString(raw.process_id),
    nodeId: asString(attrs['aristoteles.praxis.node_id']) ?? asString(raw.node_id),
    attemptId: asNumber(attrs['aristoteles.praxis.attempt_id']) ?? asNumber(raw.attempt_id),
    profile: asString(attrs['aristoteles.techne.profile']) ?? asString(raw.profile),
    phase: asString(attrs['aristoteles.techne.phase']) ?? asString(raw.phase),
    model: asString(attrs['gen_ai.request.model']),
    inputTokens: asNumber(attrs['gen_ai.usage.input_tokens']),
    outputTokens: asNumber(attrs['gen_ai.usage.output_tokens']),
    cacheReadInputTokens: asNumber(attrs['gen_ai.usage.cache_read_input_tokens']),
    ...(prefixCacheHit !== undefined ? { prefixCacheHit } : {}),
    ...(flockWaitMs !== undefined ? { flockWaitMs } : {}),
    ...(spillBytes !== undefined ? { spillBytes } : {}),
    scrubberRedactions,
    ...(custodyClass ? { custodyClass } : {}),
    ...(artifactSha256 ? { artifactSha256 } : {}),
    receiptLinks,
  };
}

/**
 * Pure parser accepting `traces.parquet`-shaped JSON arrays, OTLP `resourceSpans` JSON,
 * or VictoriaTraces / Jaeger `{ data: [{ traceID, spans }] }` payloads.
 */
export function parseTraceSpans(input: unknown): TraceSpan[] {
  if (!input) return [];

  // 1. Direct array of `traces.parquet` rows or already-shaped spans
  if (Array.isArray(input)) {
    return input
      .filter(isRecord)
      .map((row) => parseSingleRow(row))
      .filter((span): span is TraceSpan => span !== null);
  }

  if (!isRecord(input)) return [];

  // 2. OTLP JSON export `{ resourceSpans: [{ scopeSpans: [{ spans: [...] }] }] }`
  if (Array.isArray(input.resourceSpans)) {
    const out: TraceSpan[] = [];
    for (const rs of input.resourceSpans) {
      if (!isRecord(rs) || !Array.isArray(rs.scopeSpans)) continue;
      for (const ss of rs.scopeSpans) {
        if (!isRecord(ss) || !Array.isArray(ss.spans)) continue;
        for (const rawSpan of ss.spans) {
          if (!isRecord(rawSpan)) continue;
          const parsed = parseSingleRow(rawSpan, undefined, 'ns');
          if (parsed) out.push(parsed);
        }
      }
    }
    return out;
  }

  // 3. VictoriaTraces / Jaeger API `{ data: [{ traceID, spans: [...] }] }`
  if (Array.isArray(input.data)) {
    const out: TraceSpan[] = [];
    for (const trace of input.data) {
      if (!isRecord(trace) || !Array.isArray(trace.spans)) continue;
      const traceId = asString(trace.traceID) ?? asString(trace.traceId);
      for (const rawSpan of trace.spans) {
        if (!isRecord(rawSpan)) continue;
        const parsed = parseSingleRow(rawSpan, traceId, 'us');
        if (parsed) out.push(parsed);
      }
    }
    return out;
  }

  // 4. Envelope `{ spans: [...] }` (e.g. DuckDB JSON projection of `traces.parquet`)
  if (Array.isArray(input.spans)) {
    const traceId = asString(input.traceId) ?? asString(input.trace_id) ?? asString(input.traceID);
    return input.spans
      .filter(isRecord)
      .map((row) => parseSingleRow(row, traceId))
      .filter((span): span is TraceSpan => span !== null);
  }

  return [];
}

/**
 * Identifies operational highlights on a span per ADR-0014 §2 & §6:
 * - `tool_error` (`isError: true`)
 * - `abstain` (valid epistemic abstention)
 * - `protocol_error`
 * - `flock_wait_ms` heavy-solver lock bottlenecks
 * - `PrefixGuard` cache misses (`prefix_cache_hit === false`)
 * - `scrubber_redactions > 0` secret/PII redaction escalations
 */
export function detectSpanHighlights(
  span: TraceSpan,
  options: { flockBottleneckMs?: number } = {},
): SpanHighlight[] {
  const flockThreshold = options.flockBottleneckMs ?? DEFAULT_FLOCK_BOTTLENECK_MS;
  const highlights: SpanHighlight[] = [];

  if (span.outcome === 'tool_error' || span.isError) {
    highlights.push({
      kind: 'tool_error',
      severity: 'error',
      label: 'tool_error',
      detail: 'MCP tool returned isError: true (semantic tool failure)',
    });
  }
  if (span.outcome === 'abstain') {
    highlights.push({
      kind: 'abstain',
      severity: 'info',
      label: 'abstain',
      detail: 'Valid epistemic abstention (Noesis ABSTAIN / Logos UNKNOWN_OR_TIMEOUT)',
    });
  }
  if (span.outcome === 'protocol_error') {
    highlights.push({
      kind: 'protocol_error',
      severity: 'error',
      label: 'protocol_error',
      detail: 'MCP transport, timeout, auth, or JSON-RPC schema failure',
    });
  }
  if ((span.flockWaitMs ?? 0) >= flockThreshold) {
    highlights.push({
      kind: 'flock_bottleneck',
      severity: 'warning',
      label: `flock ${Math.round(span.flockWaitMs ?? 0)}ms`,
      detail: `Waited ${Math.round(span.flockWaitMs ?? 0)} ms on /run/oikos/locks/heavy_solver.flock`,
    });
  }
  if (span.prefixCacheHit === false) {
    highlights.push({
      kind: 'prefix_cache_miss',
      severity: 'warning',
      label: 'PrefixGuard miss',
      detail: 'Prompt prefix diverged (aristoteles.techne.prefix_cache_hit = false)',
    });
  }
  if (span.scrubberRedactions > 0) {
    highlights.push({
      kind: 'scrubber_redaction',
      severity: 'error',
      label: `Scrubber x${span.scrubberRedactions}`,
      detail: `Scrubber stripped ${span.scrubberRedactions} secret/PII pattern(s) on this span`,
    });
  }

  return highlights;
}

/**
 * Pure waterfall tree builder over `traces.parquet` / OTLP / Jaeger payloads.
 * Performs zero I/O and zero database writes.
 */
export function buildSpanWaterfall(
  input: unknown,
  options: { flockBottleneckMs?: number } = {},
): SpanWaterfall {
  const spans = parseTraceSpans(input);
  if (spans.length === 0) {
    return {
      traceId: '',
      startTimeMs: 0,
      endTimeMs: 0,
      totalDurationMs: 0,
      roots: [],
      flatNodes: [],
      summary: {
        totalSpans: 0,
        praxisNodeCount: 0,
        techneTurnCount: 0,
        mcpToolCallCount: 0,
        toolErrorCount: 0,
        abstainCount: 0,
        protocolErrorCount: 0,
        prefixCacheHits: 0,
        prefixCacheMisses: 0,
        prefixCacheHitRatio: null,
        totalFlockWaitMs: 0,
        flockBottleneckCount: 0,
        totalScrubberRedactions: 0,
        hasRestrictedCustody: false,
        receiptLinks: [],
      },
    };
  }

  const startTimeMs = Math.min(...spans.map((s) => s.startTimeMs));
  const endTimeMs = Math.max(...spans.map((s) => Math.max(s.endTimeMs, s.startTimeMs + s.durationMs)));
  const totalDurationMs = Math.max(1, endTimeMs - startTimeMs);

  const byId = new Map<string, TraceSpan>();
  for (const span of spans) byId.set(span.spanId, span);

  const childrenByParent = new Map<string, TraceSpan[]>();
  const rootSpans: TraceSpan[] = [];

  for (const span of spans) {
    if (span.parentSpanId && span.parentSpanId !== span.spanId && byId.has(span.parentSpanId)) {
      const siblings = childrenByParent.get(span.parentSpanId) ?? [];
      siblings.push(span);
      childrenByParent.set(span.parentSpanId, siblings);
    } else {
      rootSpans.push(span);
    }
  }

  const byStart = (a: TraceSpan, b: TraceSpan) =>
    a.startTimeMs !== b.startTimeMs ? a.startTimeMs - b.startTimeMs : a.spanId.localeCompare(b.spanId);

  rootSpans.sort(byStart);
  for (const list of childrenByParent.values()) list.sort(byStart);

  const flatNodes: WaterfallNode[] = [];
  const visited = new Set<string>();

  const buildNode = (span: TraceSpan, depth: number): WaterfallNode => {
    visited.add(span.spanId);
    const offsetPercent = Math.max(0, Math.min(100, ((span.startTimeMs - startTimeMs) / totalDurationMs) * 100));
    const widthPercent = Math.max(1.5, Math.min(100 - offsetPercent, (span.durationMs / totalDurationMs) * 100));
    const highlights = detectSpanHighlights(span, options);
    const childSpans = (childrenByParent.get(span.spanId) ?? []).filter((c) => !visited.has(c.spanId));
    const node: WaterfallNode = {
      span,
      depth,
      offsetPercent,
      widthPercent,
      highlights,
      children: [],
    };
    flatNodes.push(node);
    const children = childSpans.map((child) => buildNode(child, depth + 1));
    return { ...node, children };
  };

  const roots = rootSpans.map((root) => buildNode(root, 0));

  // Aggregate deterministic summary metrics
  let praxisNodeCount = 0;
  let techneTurnCount = 0;
  let mcpToolCallCount = 0;
  let toolErrorCount = 0;
  let abstainCount = 0;
  let protocolErrorCount = 0;
  let prefixCacheHits = 0;
  let prefixCacheMisses = 0;
  let totalFlockWaitMs = 0;
  let flockBottleneckCount = 0;
  let totalScrubberRedactions = 0;
  let hasRestrictedCustody = false;
  const allReceipts: ReceiptLink[] = [];
  const seenReceipts = new Set<string>();

  for (const node of flatNodes) {
    const { span, highlights } = node;
    if (span.layer === 'praxis_node') praxisNodeCount += 1;
    else if (span.layer === 'techne_turn') techneTurnCount += 1;
    else if (span.layer === 'mcp_tool') mcpToolCallCount += 1;

    if (span.outcome === 'tool_error' || span.isError) toolErrorCount += 1;
    if (span.outcome === 'abstain') abstainCount += 1;
    if (span.outcome === 'protocol_error') protocolErrorCount += 1;

    if (span.prefixCacheHit === true) prefixCacheHits += 1;
    else if (span.prefixCacheHit === false) prefixCacheMisses += 1;

    if (span.flockWaitMs && span.flockWaitMs > 0) totalFlockWaitMs += span.flockWaitMs;
    if (highlights.some((h) => h.kind === 'flock_bottleneck')) flockBottleneckCount += 1;

    totalScrubberRedactions += span.scrubberRedactions;
    if (span.custodyClass && RESTRICTED_CUSTODY_CLASSES.has(span.custodyClass)) {
      hasRestrictedCustody = true;
    }

    for (const receipt of span.receiptLinks) {
      const key = `${receipt.engine}:${receipt.ref}`;
      if (!seenReceipts.has(key)) {
        seenReceipts.add(key);
        allReceipts.push(receipt);
      }
    }
  }

  const prefixTotal = prefixCacheHits + prefixCacheMisses;
  const prefixCacheHitRatio = prefixTotal > 0 ? prefixCacheHits / prefixTotal : null;
  const processId = spans.find((s) => s.processId)?.processId;

  return {
    traceId: spans[0].traceId,
    ...(processId ? { processId } : {}),
    startTimeMs,
    endTimeMs,
    totalDurationMs: endTimeMs - startTimeMs,
    roots,
    flatNodes,
    summary: {
      totalSpans: flatNodes.length,
      praxisNodeCount,
      techneTurnCount,
      mcpToolCallCount,
      toolErrorCount,
      abstainCount,
      protocolErrorCount,
      prefixCacheHits,
      prefixCacheMisses,
      prefixCacheHitRatio,
      totalFlockWaitMs,
      flockBottleneckCount,
      totalScrubberRedactions,
      hasRestrictedCustody,
      receiptLinks: allReceipts,
    },
  };
}

/** Parses an `inbox.agent_anomaly` card payload safely. */
export function parseAgentAnomalyPayload(raw: Record<string, unknown>): AgentAnomalyPayload {
  const scorecard = isRecord(raw.scorecard) ? (raw.scorecard as unknown as TrajectoryScorecard) : undefined;
  const receiptRefs = Array.isArray(raw.receipt_refs)
    ? raw.receipt_refs.filter((r): r is string => typeof r === 'string')
    : undefined;

  return {
    schema: asString(raw.schema) === 'aristoteles.agent-anomaly-v1' ? 'aristoteles.agent-anomaly-v1' : undefined,
    process_id: asString(raw.process_id) ?? scorecard?.process_id ?? 'unknown-process',
    trace_id: asString(raw.trace_id) ?? 'unknown-trace',
    profile: asString(raw.profile) ?? scorecard?.profile ?? 'default',
    cost_usd: asNumber(raw.cost_usd) ?? scorecard?.total_cost_usd,
    median_cost_usd: asNumber(raw.median_cost_usd),
    duplicate_failing_calls: asNumber(raw.duplicate_failing_calls) ?? scorecard?.duplicate_failing_calls,
    scrubber_redactions: asNumber(raw.scrubber_redactions) ?? scorecard?.scrubber_redactions,
    unrecovered_tool_errors: asNumber(raw.unrecovered_tool_errors) ?? scorecard?.mcp_tool_errors,
    failing_tool: asString(raw.failing_tool),
    recommended_profile: asString(raw.recommended_profile),
    recommended_max_turns: asNumber(raw.recommended_max_turns),
    recommended_cost_cap_usd: asNumber(raw.recommended_cost_cap_usd),
    ...(scorecard ? { scorecard } : {}),
    ...(receiptRefs ? { receipt_refs: receiptRefs } : {}),
  };
}

/**
 * Evaluates ADR-0014 §6 anomaly breach conditions for `inbox.agent_anomaly`:
 * - `cost_usd > 2x median`
 * - `duplicate_failing_calls >= 2`
 * - `scrubber_redactions > 0`
 * - `unrecovered_tool_errors > 0`
 */
export function detectAnomalyBreaches(payload: AgentAnomalyPayload): AnomalyBreach[] {
  const breaches: AnomalyBreach[] = [];

  if (
    payload.cost_usd !== undefined &&
    payload.median_cost_usd !== undefined &&
    payload.median_cost_usd > 0 &&
    payload.cost_usd > payload.median_cost_usd * 2
  ) {
    const ratio = (payload.cost_usd / payload.median_cost_usd).toFixed(1);
    breaches.push({
      kind: 'cost_spike',
      severity: 'warning',
      title: 'Cost spike (> 2x median)',
      detail: `$${payload.cost_usd.toFixed(2)} spent vs $${payload.median_cost_usd.toFixed(2)} median (${ratio}x).`,
    });
  }

  if ((payload.duplicate_failing_calls ?? 0) >= 2) {
    const toolNote = payload.failing_tool ? ` on ${payload.failing_tool}` : '';
    breaches.push({
      kind: 'duplicate_failing_calls',
      severity: 'critical',
      title: 'Duplicate failing tool calls (>= 2)',
      detail: `${payload.duplicate_failing_calls} repeated identical failing calls${toolNote} without state progress.`,
    });
  }

  if ((payload.scrubber_redactions ?? 0) > 0) {
    breaches.push({
      kind: 'scrubber_redactions',
      severity: 'critical',
      title: 'Scrubber secret/PII redaction',
      detail: `Scrubber stripped ${payload.scrubber_redactions} secret/PII pattern(s) during execution.`,
    });
  }

  if ((payload.unrecovered_tool_errors ?? 0) > 0) {
    const toolNote = payload.failing_tool ? ` (${payload.failing_tool})` : '';
    breaches.push({
      kind: 'unrecovered_tool_error',
      severity: 'warning',
      title: 'Unrecovered MCP tool_error',
      detail: `${payload.unrecovered_tool_errors} MCP tool call(s) ended with isError: true${toolNote}.`,
    });
  }

  return breaches;
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}
