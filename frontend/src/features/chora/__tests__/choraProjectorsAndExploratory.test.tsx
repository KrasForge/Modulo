import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChoraGraphExplorer } from '../ChoraGraphExplorer';
import {
  CHORAVP1_EDGE_FLAG_CONTRADICTED,
  CHORAVP1_EDGE_FLAG_LOGOS_INFERRED,
  CHORAVP1_EDGE_FLAG_REFUTES,
  CHORAVP1_NODE_FLAG_ACTIVE,
  CHORAVP1_NODE_FLAG_LOGOS_INFERRED,
  decodeChoraVp1Frame,
  encodeChoraVp1Frame,
} from '../choraVp1';
import { SimEnvelopeBlock } from '../SimEnvelopeBlock';
import {
  buildExploratoryAskesisFsrsReceipt,
  buildExploratoryLifeRunwayReceipt,
  isSimEnvelopePublicGardenBlocked,
} from '../simEnvelope';

describe('ADR-0017 MODULO-230 & MODULO-231 Chora projectors & exploratory templates', () => {
  it('ChoraGraphExplorer decodes 64-byte CHORAVP1 frames as a read-only stateless projector with zero DB writes', () => {
    const validAt = Date.parse('2026-06-01T00:00:00Z');
    const knownAt = Date.parse('2026-12-25T12:00:00Z');
    const frameBuffer = encodeChoraVp1Frame({
      frameTick: 7,
      validAtEpochMs: validAt,
      knownAtEpochMs: knownAt,
      masterSeed: 20261225n,
      nodes: [
        {
          nodeId: 1,
          x: 10,
          y: 20,
          z: 0,
          radius: 4,
          centrality: 0.912,
          clusterId: 1,
          statusFlags: CHORAVP1_NODE_FLAG_ACTIVE,
          label: 'Noesis Claim A',
        },
        {
          nodeId: 2,
          x: -12,
          y: 18,
          z: 1,
          radius: 3,
          centrality: 0.541,
          clusterId: 1,
          statusFlags: CHORAVP1_NODE_FLAG_LOGOS_INFERRED,
          label: 'Logos Proof B',
        },
      ],
      edges: [
        {
          edgeId: 11,
          sourceNodeId: 1,
          targetNodeId: 2,
          weight: 0.9,
          confidence: 0.98,
          edgeFlags: CHORAVP1_EDGE_FLAG_LOGOS_INFERRED | CHORAVP1_EDGE_FLAG_CONTRADICTED | CHORAVP1_EDGE_FLAG_REFUTES,
          predicate: 'refutes_lemma',
        },
      ],
    });

    // Exact 64-byte alignment: 1 header + 2 nodes + 1 edge = 256 bytes
    expect(frameBuffer.byteLength).toBe(256);
    const decoded = decodeChoraVp1Frame(frameBuffer);
    expect(decoded.readOnly).toBe(true);
    expect(decoded.dbWrites).toBe(0);
    expect(decoded.header.recordStride).toBe(64);
    expect(decoded.nodes[0].label).toBe('Noesis Claim A');
    expect(decoded.edges[0].predicate).toBe('refutes_lemma');

    render(<ChoraGraphExplorer frameBuffer={frameBuffer} />);

    const explorer = screen.getByTestId('chora-graph-explorer');
    expect(explorer).toHaveAttribute('data-plugin-id', 'knowledge.chora_graph_explorer');
    expect(explorer).toHaveAttribute('data-storage', 'stateless_projector');
    expect(explorer).toHaveAttribute('data-db-writes', '0');
    expect(screen.getByTestId('chora-stateless-badge')).toHaveTextContent('stateless_projector · 0 DB writes');
    expect(screen.getByTestId('chora-stride-badge')).toHaveTextContent('CHORAVP1 · 64B stride · 256B');
    expect(screen.getByTestId('chora-frame-counts')).toHaveTextContent('2 nodes · 1 edges · tick 7');
    expect(screen.getByTestId('chora-centrality-list')).toHaveTextContent('Noesis Claim A');
    expect(screen.getByTestId('chora-edge-list')).toHaveTextContent('refutes_lemma');
    expect(screen.getByTestId('chora-edge-list')).toHaveTextContent('REFUTES');
    expect(screen.getByTestId('chora-edge-list')).toHaveTextContent('CONTRADICTED');
    expect(screen.getByTestId('chora-edge-list')).toHaveTextContent('LOGOS_INFERRED');
  });

  it('ChoraGraphExplorer fails closed on misaligned or corrupted CHORAVP1 frames', () => {
    render(<ChoraGraphExplorer frameBuffer={new Uint8Array(63)} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/Invalid CHORAVP1 alignment/i);
  });

  it('SimEnvelopeBlock renders sensitivity fan charts and preserves custody_class Public Garden gating', () => {
    const restrictedFence = JSON.stringify({
      schema: 'chora.receipt-v1',
      model_id: 'basanos_evm_lending_sweep',
      status: 'invariant_violated',
      custody_class: 'tlp_restricted',
      tlp: 'TLP:AMBER',
      master_seed: 20261225,
      trajectories: 4000,
      model_sha256: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      input_provenance_merkle_root: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      output_sha256: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      quantiles: { hf_p10: 0.92, hf_p50: 1.18, hf_p90: 1.44 },
      fan_series: [
        { step: 1, label: 'T1', p10: 1.05, p25: 1.12, p50: 1.2, p75: 1.3, p90: 1.4, threshold: 1.0 },
        { step: 2, label: 'T2', p10: 0.92, p25: 1.04, p50: 1.18, p75: 1.29, p90: 1.44, threshold: 1.0 },
      ],
      min_violating_witness: { reason: 'Health factor breached 1.0 at step 2 (0.92)' },
    });

    const { rerender } = render(<SimEnvelopeBlock source={restrictedFence} />);
    const block = screen.getByTestId('sim-envelope-block');
    expect(block).toHaveAttribute('data-plugin-id', 'engineering.sim_envelope_block');
    expect(block).toHaveAttribute('data-custody-class', 'tlp_restricted');
    expect(block).toHaveAttribute('data-public-garden-blocked', 'true');
    expect(screen.getByTestId('sim-envelope-fan-chart')).toBeInTheDocument();
    expect(screen.getByTestId('sim-envelope-garden-gate')).toHaveTextContent('Public Garden: BLOCKED');
    expect(screen.getByTestId('sim-envelope-witness')).toHaveTextContent('Health factor breached 1.0');

    const publicFence = JSON.stringify({
      schema: 'chora.receipt-v1',
      model_id: 'harmonic_oscillator_reference',
      status: 'verified_envelope',
      custody_class: 'public_eligible',
      max_exposure: 'public_eligible',
      tlp: 'TLP:CLEAR',
      exploratory_assumptions: false,
      fan_series: [
        { step: 1, label: 'T1', p10: 0.9, p25: 0.95, p50: 1.0, p75: 1.05, p90: 1.1 },
        { step: 2, label: 'T2', p10: 0.88, p25: 0.94, p50: 1.0, p75: 1.06, p90: 1.12 },
      ],
    });
    rerender(<SimEnvelopeBlock source={publicFence} />);
    expect(screen.getByTestId('sim-envelope-block')).toHaveAttribute('data-public-garden-blocked', 'false');
    expect(screen.getByTestId('sim-envelope-garden-gate')).toHaveTextContent('Public Garden: Eligible');
  });

  it('renders exploratory_assumptions: true badges and personal_vault isolation for Life runway and Askesis FSRS templates', () => {
    const lifeReceipt = buildExploratoryLifeRunwayReceipt({
      liquidReserveEur: 30000,
      monthlyBurnEur: 2900,
      monthlyIncomeEur: 3300,
      horizonMonths: 6,
    });
    expect(lifeReceipt.exploratoryAssumptions).toBe(true);
    expect(lifeReceipt.allowCallerAssumed).toBe(true);
    expect(isSimEnvelopePublicGardenBlocked(lifeReceipt)).toBe(true);

    const { rerender } = render(<SimEnvelopeBlock receipt={lifeReceipt} />);
    expect(screen.getByTestId('exploratory-assumptions-badge')).toHaveTextContent('exploratory_assumptions: true');
    expect(screen.getByTestId('sim-envelope-custody-badge')).toHaveTextContent('personal_vault · TLP:RED');
    expect(screen.getByTestId('sim-envelope-garden-gate')).toHaveTextContent('Public Garden: BLOCKED');
    expect(screen.getByTestId('exploratory-isolation-notice')).toHaveTextContent('ADR-0011 RLS');

    const askesisReceipt = buildExploratoryAskesisFsrsReceipt({
      activeCardCount: 480,
      dailyCapMinutes: 20,
      horizonDays: 7,
    });
    expect(askesisReceipt.exploratoryAssumptions).toBe(true);
    expect(askesisReceipt.allowCallerAssumed).toBe(true);
    expect(isSimEnvelopePublicGardenBlocked(askesisReceipt)).toBe(true);

    rerender(<SimEnvelopeBlock receipt={askesisReceipt} />);
    expect(screen.getByTestId('sim-envelope-block')).toHaveAttribute('data-exploratory-assumptions', 'true');
    expect(screen.getByTestId('exploratory-assumptions-badge')).toHaveTextContent('exploratory_assumptions: true');
    expect(screen.getByTestId('sim-envelope-garden-gate')).toHaveTextContent('Public Garden: BLOCKED');
    expect(screen.getByTestId('sim-envelope-fan-chart')).toBeInTheDocument();
  });
});
