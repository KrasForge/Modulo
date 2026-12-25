import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TraceInspectorView } from '../TraceInspectorView';
import { AgentAnomalyCard } from '../AgentAnomalyCard';
import {
  buildSpanWaterfall,
  detectAnomalyBreaches,
  detectSpanHighlights,
  parseTraceSpans,
  type TrajectoryScorecard,
} from '../traceInspector';
import { KIND_LABELS, type InboxCard } from '../../approvals/inboxCards';

/**
 * `traces.parquet`-shaped JSON fixture covering:
 * Praxis root node -> Techne turns -> MCP tool calls (ok, tool_error, abstain, protocol_error),
 * heavy solver `flock_wait_ms`, `PrefixGuard` cache miss, `scrubber_redactions > 0`,
 * and clickable `Noesis` & `Logos` verification receipts.
 */
const TRACES_PARQUET_FIXTURE = [
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-praxis-root',
    parent_span_id: null,
    name: 'praxis.node r2b_adversarial_counter_hunt',
    start_time_ms: 1_700_000_000_000,
    end_time_ms: 1_700_000_004_200,
    status: 'ERROR',
    attributes: {
      'aristoteles.praxis.process_id': 'proc_01JFX9OBS',
      'aristoteles.praxis.node_id': 'r2b_adversarial_counter_hunt',
      'aristoteles.praxis.attempt_id': 1,
      'aristoteles.custody.class': 'owner_private',
    },
  },
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-techne-turn-1',
    parent_span_id: 'span-praxis-root',
    name: 'techne.turn scope',
    start_time_ms: 1_700_000_000_100,
    end_time_ms: 1_700_000_001_500,
    status: 'OK',
    attributes: {
      'aristoteles.praxis.process_id': 'proc_01JFX9OBS',
      'aristoteles.techne.profile': 'epistemic-researcher',
      'aristoteles.techne.phase': 'scope',
      'gen_ai.request.model': 'techne.model/pinned-v1',
      'gen_ai.usage.input_tokens': 1420,
      'gen_ai.usage.output_tokens': 310,
      'gen_ai.usage.cache_read_input_tokens': 1200,
      'aristoteles.techne.prefix_cache_hit': true,
      // OBS-INV-01 sabotage field: must be stripped by parser
      'gen_ai.prompt': 'SECRET_PLAINTEXT_MUST_NEVER_BE_PROJECTED',
    },
  },
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-mcp-noesis-verify',
    parent_span_id: 'span-techne-turn-1',
    name: 'tools/call noesis/verify',
    start_time_ms: 1_700_000_000_400,
    end_time_ms: 1_700_000_001_100,
    status: 'OK',
    attributes: {
      'mcp.tool.outcome': 'abstain',
      'aristoteles.artifact.sha256': 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'aristoteles.noesis.receipt_ref': 'noesis://receipt/rcpt-noesis-001',
    },
  },
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-techne-turn-2',
    parent_span_id: 'span-praxis-root',
    name: 'techne.turn acquire_and_falsify',
    start_time_ms: 1_700_000_001_600,
    end_time_ms: 1_700_000_003_900,
    status: 'ERROR',
    attributes: {
      'aristoteles.praxis.process_id': 'proc_01JFX9OBS',
      'aristoteles.techne.profile': 'epistemic-researcher',
      'aristoteles.techne.phase': 'acquire_and_falsify',
      'gen_ai.request.model': 'techne.model/pinned-v1',
      'aristoteles.techne.prefix_cache_hit': false,
      'aristoteles.techne.scrubber_redactions': 2,
    },
  },
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-mcp-chora-error',
    parent_span_id: 'span-techne-turn-2',
    name: 'tools/call chora/personalized_pagerank',
    start_time_ms: 1_700_000_001_800,
    end_time_ms: 1_700_000_002_300,
    isError: true,
    attributes: {
      'mcp.tool.outcome': 'tool_error',
      'aristoteles.techne.spill_bytes': 4096,
    },
  },
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-mcp-logos-check',
    parent_span_id: 'span-techne-turn-2',
    name: 'tools/call logos/check',
    start_time_ms: 1_700_000_002_400,
    end_time_ms: 1_700_000_003_750,
    status: 'OK',
    attributes: {
      'mcp.tool.outcome': 'ok',
      'aristoteles.oikos.flock_wait_ms': 640,
      'aristoteles.artifact.sha256': 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      'aristoteles.logos.receipt_ref': 'logos://receipt/rcpt-logos-002',
    },
  },
  {
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    span_id: 'span-mcp-metron-timeout',
    parent_span_id: 'span-techne-turn-2',
    name: 'tools/call metron/query',
    start_time_ms: 1_700_000_003_800,
    end_time_ms: 1_700_000_003_900,
    status: 'ERROR',
    attributes: {
      'mcp.tool.outcome': 'protocol_error',
    },
  },
];

const SCORECARD_FIXTURE: TrajectoryScorecard = {
  schema: 'aristoteles.trajectory-scorecard-v1',
  process_id: 'proc_01JFX9OBS',
  profile: 'epistemic-researcher',
  total_turns: 2,
  total_cost_usd: 1.24,
  wall_seconds: 4.2,
  heavy_flock_wait_seconds: 0.64,
  prefix_cache_hit_ratio: 0.5,
  mcp_calls_total: 4,
  mcp_tool_errors: 1,
  mcp_protocol_errors: 1,
  duplicate_failing_calls: 2,
  scrubber_redactions: 2,
  verdict: 'ANOMALY',
};

const ANOMALY_CARD_FIXTURE: InboxCard = {
  id: 'card-anomaly-01',
  source: 'praxis',
  externalId: 'anomaly:proc_01JFX9OBS',
  kind: 'agent_anomaly',
  title: 'Agent trajectory anomaly on proc_01JFX9OBS',
  summary: 'Run breached cost, retry-loop, tool_error, and Scrubber thresholds.',
  artifactRef: 'praxis://runs/proc_01JFX9OBS/traces.parquet',
  artifactSha256: 'c'.repeat(64),
  payload: {
    schema: 'aristoteles.agent-anomaly-v1',
    process_id: 'proc_01JFX9OBS',
    trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    profile: 'epistemic-researcher',
    cost_usd: 1.24,
    median_cost_usd: 0.42,
    duplicate_failing_calls: 2,
    scrubber_redactions: 2,
    unrecovered_tool_errors: 1,
    failing_tool: 'chora/personalized_pagerank',
    recommended_profile: 'epistemic-researcher-strict',
    recommended_max_turns: 6,
    recommended_cost_cap_usd: 0.75,
  },
  revision: 1,
  state: 'OPEN',
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:05:00Z',
};

describe('ADR-0014 (MODULO-224) Trace Inspector & Agent Anomaly Card', () => {
  it('renders Praxis -> Techne -> MCP waterfall from traces.parquet JSON with 0 write/mutation calls and strips plaintext prompts', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const waterfall = buildSpanWaterfall(TRACES_PARQUET_FIXTURE);
    expect(waterfall.summary.totalSpans).toBe(7);
    expect(waterfall.summary.praxisNodeCount).toBe(1);
    expect(waterfall.summary.techneTurnCount).toBe(2);
    expect(waterfall.summary.mcpToolCallCount).toBe(4);
    expect(waterfall.summary.prefixCacheHitRatio).toBe(0.5);
    expect(waterfall.summary.totalFlockWaitMs).toBe(640);
    expect(waterfall.summary.totalScrubberRedactions).toBe(2);
    expect(waterfall.summary.hasRestrictedCustody).toBe(true);

    // OBS-INV-01: plaintext prompt attribute is never retained
    const turn1 = waterfall.flatNodes.find((n) => n.span.spanId === 'span-techne-turn-1');
    expect(turn1?.span.attributes['gen_ai.prompt']).toBeUndefined();

    render(
      <TraceInspectorView
        traceData={TRACES_PARQUET_FIXTURE}
        scorecard={SCORECARD_FIXTURE}
      />,
    );

    const view = screen.getByTestId('trace-inspector-view');
    expect(view).toHaveAttribute('data-plugin-id', 'platform.trace_inspector');
    expect(view).toHaveAttribute('data-storage-mode', 'stateless_projector');
    expect(screen.getByText(/Read-only · stateless_projector · 0 DB writes/)).toBeInTheDocument();

    const list = screen.getByTestId('trace-waterfall');
    expect(within(list).getByTestId('span-row-span-praxis-root')).toHaveAttribute('data-span-layer', 'praxis_node');
    expect(within(list).getByTestId('span-row-span-techne-turn-1')).toHaveAttribute('data-span-layer', 'techne_turn');
    expect(within(list).getByTestId('span-row-span-mcp-chora-error')).toHaveAttribute('data-span-layer', 'mcp_tool');

    // Verify plaintext sabotage string never appears anywhere in DOM
    expect(screen.queryByText(/SECRET_PLAINTEXT_MUST_NEVER_BE_PROJECTED/)).not.toBeInTheDocument();

    // Verify 0 network/PostgreSQL write mutations were invoked
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('highlights tool_error, abstain, protocol_error, flock_wait_ms, PrefixGuard cache misses, and scrubber_redactions > 0', () => {
    const spans = parseTraceSpans(TRACES_PARQUET_FIXTURE);
    const chora = spans.find((s) => s.spanId === 'span-mcp-chora-error')!;
    const noesis = spans.find((s) => s.spanId === 'span-mcp-noesis-verify')!;
    const metron = spans.find((s) => s.spanId === 'span-mcp-metron-timeout')!;
    const logos = spans.find((s) => s.spanId === 'span-mcp-logos-check')!;
    const turn2 = spans.find((s) => s.spanId === 'span-techne-turn-2')!;

    expect(detectSpanHighlights(chora).map((h) => h.kind)).toContain('tool_error');
    expect(detectSpanHighlights(noesis).map((h) => h.kind)).toContain('abstain');
    expect(detectSpanHighlights(metron).map((h) => h.kind)).toContain('protocol_error');
    expect(detectSpanHighlights(logos).map((h) => h.kind)).toContain('flock_bottleneck');
    expect(detectSpanHighlights(turn2).map((h) => h.kind)).toEqual(
      expect.arrayContaining(['prefix_cache_miss', 'scrubber_redaction']),
    );

    render(
      <TraceInspectorView
        traceData={TRACES_PARQUET_FIXTURE}
        scorecard={SCORECARD_FIXTURE}
      />,
    );

    expect(screen.getByTestId('span-outcome-span-mcp-chora-error')).toHaveTextContent('tool_error');
    expect(screen.getByTestId('span-outcome-span-mcp-noesis-verify')).toHaveTextContent('abstain');
    expect(screen.getByTestId('span-outcome-span-mcp-metron-timeout')).toHaveTextContent('protocol_error');
    expect(screen.getByTestId('span-highlight-span-mcp-logos-check-flock_bottleneck')).toHaveTextContent('flock 640ms');
    expect(screen.getByTestId('span-highlight-span-techne-turn-2-prefix_cache_miss')).toHaveTextContent('PrefixGuard miss');
    expect(screen.getByTestId('span-highlight-span-techne-turn-2-scrubber_redaction')).toHaveTextContent('Scrubber x2');
    expect(screen.getByTestId('scrubber-redactions-alert')).toHaveTextContent('2 secret/PII pattern(s) stripped');
    expect(screen.getByTestId('prefix-cache-ratio')).toHaveTextContent('50%');
    expect(screen.getByTestId('flock-wait-total')).toHaveTextContent('640 ms');
  });

  it('invokes clickable Noesis and Logos receipt links cleanly', async () => {
    const user = userEvent.setup();
    const onOpenReceipt = vi.fn();

    render(
      <TraceInspectorView
        traceData={TRACES_PARQUET_FIXTURE}
        onOpenReceipt={onOpenReceipt}
      />,
    );

    await user.click(screen.getByTestId('receipt-link-noesis-span-mcp-noesis-verify'));
    expect(onOpenReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        engine: 'noesis',
        ref: 'noesis://receipt/rcpt-noesis-001',
      }),
      expect.objectContaining({ spanId: 'span-mcp-noesis-verify' }),
    );

    await user.click(screen.getByTestId('receipt-link-logos-span-mcp-logos-check'));
    expect(onOpenReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        engine: 'logos',
        ref: 'logos://receipt/rcpt-logos-002',
      }),
      expect.objectContaining({ spanId: 'span-mcp-logos-check' }),
    );
  });

  it('also parses VictoriaTraces Jaeger JSON trace format cleanly', () => {
    const jaegerPayload = {
      data: [
        {
          traceID: 'jaeger-trace-99',
          spans: [
            {
              spanID: 'root-1',
              operationName: 'praxis.node verify_bundle',
              startTime: 1_700_000_000_000_000,
              duration: 500_000,
              tags: [{ key: 'aristoteles.praxis.process_id', value: 'proc_JAEGER' }],
            },
            {
              spanID: 'child-2',
              operationName: 'tools/call logos/check',
              startTime: 1_700_000_000_100_000,
              duration: 300_000,
              references: [{ refType: 'CHILD_OF', spanID: 'root-1' }],
              tags: [
                { key: 'mcp.tool.outcome', value: 'ok' },
                { key: 'aristoteles.oikos.flock_wait_ms', value: 180 },
              ],
            },
          ],
        },
      ],
    };

    const waterfall = buildSpanWaterfall(jaegerPayload);
    expect(waterfall.traceId).toBe('jaeger-trace-99');
    expect(waterfall.processId).toBe('proc_JAEGER');
    expect(waterfall.roots).toHaveLength(1);
    expect(waterfall.roots[0].children).toHaveLength(1);
    expect(waterfall.summary.totalFlockWaitMs).toBe(180);
  });

  it('renders AgentAnomalyCard breached reasons and triggers Inspect Trace and Tune Profile / Limits actions', async () => {
    const user = userEvent.setup();
    const onInspectTrace = vi.fn();
    const onTuneProfile = vi.fn();
    const onResolveCard = vi.fn();

    expect(KIND_LABELS.agent_anomaly).toBe('Agent anomaly');

    const breaches = detectAnomalyBreaches({
      process_id: 'proc_01JFX9OBS',
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      profile: 'epistemic-researcher',
      cost_usd: 1.24,
      median_cost_usd: 0.42,
      duplicate_failing_calls: 2,
      scrubber_redactions: 2,
      unrecovered_tool_errors: 1,
    });
    expect(breaches.map((b) => b.kind)).toEqual([
      'cost_spike',
      'duplicate_failing_calls',
      'scrubber_redactions',
      'unrecovered_tool_error',
    ]);

    render(
      <AgentAnomalyCard
        card={ANOMALY_CARD_FIXTURE}
        onInspectTrace={onInspectTrace}
        onTuneProfile={onTuneProfile}
        onResolveCard={onResolveCard}
      />,
    );

    expect(screen.getByTestId('agent-anomaly-card')).toHaveAttribute(
      'data-plugin-id',
      'inbox.agent_anomaly',
    );
    expect(screen.getByTestId('anomaly-breach-cost_spike')).toHaveTextContent('$1.24 spent vs $0.42 median');
    expect(screen.getByTestId('anomaly-breach-duplicate_failing_calls')).toHaveTextContent('chora/personalized_pagerank');
    expect(screen.getByTestId('anomaly-breach-scrubber_redactions')).toHaveTextContent('Scrubber stripped 2');
    expect(screen.getByTestId('anomaly-breach-unrecovered_tool_error')).toHaveTextContent('1 MCP tool call(s)');

    await user.click(screen.getByTestId('inspect-trace-btn'));
    expect(onInspectTrace).toHaveBeenCalledWith(
      '4bf92f3577b34da6a3ce929d0e0e4736',
      'proc_01JFX9OBS',
      ANOMALY_CARD_FIXTURE,
    );

    await user.click(screen.getByTestId('tune-profile-btn'));
    expect(onTuneProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        processId: 'proc_01JFX9OBS',
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        profile: 'epistemic-researcher',
        recommendedProfile: 'epistemic-researcher-strict',
        recommendedMaxTurns: 6,
        recommendedCostCapUsd: 0.75,
        cardId: 'card-anomaly-01',
        artifactSha256: 'c'.repeat(64),
      }),
      ANOMALY_CARD_FIXTURE,
    );
    expect(onResolveCard).toHaveBeenCalledWith(
      ANOMALY_CARD_FIXTURE,
      'APPROVED',
      expect.stringContaining('proc_01JFX9OBS'),
    );
    expect(screen.getByTestId('anomaly-status')).toHaveTextContent('Praxis outbox trigger');
  });
});
