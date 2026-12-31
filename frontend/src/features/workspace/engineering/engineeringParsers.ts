/**
 * Pure engineering report parsers and domain starter templates used across
 * Engineering & Lab workbenches (FPGA synthesis, Audio DSP benchmarks,
 * Software/Systems/Security specifications).
 */

export interface ParsedFpgaMetrics {
  lut?: number;
  ff?: number;
  bram?: number;
  dsp?: number;
  fmax?: number;
  slack?: number;
  commit?: string;
}

function parseIntLoose(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[,_\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : undefined;
}

function parseFloatLoose(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/,/g, '.').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Extracts LUT, FF, BRAM, DSP, Fmax (MHz), and WNS slack (ns) from common
 * FPGA synthesis & P&R reports (Vivado, Yosys stat, nextpnr, Quartus, or
 * compact key=value / markdown snippets).
 */
export function parseFpgaReport(raw: string): ParsedFpgaMetrics {
  const out: ParsedFpgaMetrics = {};
  if (!raw.trim()) return out;

  // Vivado utilization table rows: | Slice LUTs* | 11700 | ...
  const lutMatch =
    /\|\s*(?:CLB|Slice)?\s*LUTs\*?\s*\|\s*([\d,]+)/i.exec(raw) ??
    /\b(?:ICESTORM_LC|TRELLIS_COMB|SB_LUT4|LUT[46]?s?)\s*[:=]\s*([\d,]+)/i.exec(raw) ??
    /\bLUTs?\s*[:=\s]\s*([\d,]+)/i.exec(raw);
  if (lutMatch) out.lut = parseIntLoose(lutMatch[1]);

  const ffMatch =
    /\|\s*(?:CLB|Slice)?\s*Registers\s*\|\s*([\d,]+)/i.exec(raw) ??
    /\b(?:FDRE|SB_DFF\w*|FFs?|Registers|Flip-Flops?)\s*[:=]\s*([\d,]+)/i.exec(raw) ??
    /\bFFs?\s*[:=\s]\s*([\d,]+)/i.exec(raw);
  if (ffMatch) out.ff = parseIntLoose(ffMatch[1]);

  const bramMatch =
    /\|\s*Block RAM Tile\s*\|\s*([\d.,]+)/i.exec(raw) ??
    /\b(?:ICESTORM_RAM|DP16KD|RAMB\w*|BRAMs?)\s*[:=]\s*([\d,]+)/i.exec(raw) ??
    /\bBRAMs?\s*[:=\s]\s*([\d,]+)/i.exec(raw);
  if (bramMatch) out.bram = parseIntLoose(bramMatch[1]);

  const dspMatch =
    /\|\s*DSPs?\s*\|\s*([\d,]+)/i.exec(raw) ??
    /\b(?:DSP48\w*|MULT18X18\w*|ICESTORM_DSP|DSPs?)\s*[:=]\s*([\d,]+)/i.exec(raw) ??
    /\bDSPs?\s*[:=\s]\s*([\d,]+)/i.exec(raw);
  if (dspMatch) out.dsp = parseIntLoose(dspMatch[1]);

  // Fmax: nextpnr ("Max frequency for clock ...: 148.50 MHz") or key/value
  const fmaxMatch =
    /Max frequency[^:\n]*:\s*([\d.]+)\s*MHz/i.exec(raw) ??
    /\bFmax\s*[:=]?\s*([\d.]+)\s*(?:MHz)?/i.exec(raw);
  if (fmaxMatch) out.fmax = parseFloatLoose(fmaxMatch[1]);

  // WNS slack: Vivado summary ("WNS(ns): 0.842" or table column) or key/value
  const wnsMatch =
    /\bWNS(?:\s*\(ns\))?\s*[:=]\s*([+-]?[\d.]+)/i.exec(raw) ??
    /\bslack\s*[:=]\s*([+-]?[\d.]+)\s*(?:ns)?/i.exec(raw);
  if (wnsMatch) out.slack = parseFloatLoose(wnsMatch[1]);

  // Optional git commit hash
  const commitMatch = /\bcommit\s*[:=]?\s*([0-9a-f]{7,40})\b/i.exec(raw);
  if (commitMatch) out.commit = commitMatch[1].slice(0, 10);

  return out;
}

export interface ParsedDspBenchmark {
  kernel?: string;
  sampleRate?: string;
  blockSize?: string;
  cyclesPerSample?: string;
  cpu?: string;
  latencyMs?: string;
  commit?: string;
}

/**
 * Extracts audio DSP profiler output into quick-log fields.
 * Supports freeform profiler lines like:
 *   "biquad_x8: 48000Hz blk=64 14.2 cyc/smp 18.5% CPU 1.33ms"
 * or JSON objects with keys kernel/sampleRate/blockSize/cyclesPerSample/cpu/latencyMs.
 */
export function parseDspBenchmark(raw: string): ParsedDspBenchmark {
  const trimmed = raw.trim();
  if (!trimmed) return {};

  // Try JSON object first
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const str = (keys: string[]): string | undefined => {
        for (const k of keys) {
          const v = obj[k];
          if (typeof v === 'string' && v.trim()) return v.trim();
          if (typeof v === 'number' && Number.isFinite(v)) return String(v);
        }
        return undefined;
      };
      return {
        kernel: str(['kernel', 'name', 'bench']),
        sampleRate: str(['sampleRate', 'sample_rate', 'sr']),
        blockSize: str(['blockSize', 'block_size', 'block', 'blk']),
        cyclesPerSample: str(['cyclesPerSample', 'cycles_per_sample', 'cps']),
        cpu: str(['cpu', 'cpuPct', 'cpu_pct']),
        latencyMs: str(['latencyMs', 'latency_ms', 'latency']),
        commit: str(['commit', 'sha']),
      };
    } catch {
      // Fall through to text regex parser
    }
  }

  const out: ParsedDspBenchmark = {};

  // Kernel name: text before first ':' or 'kernel=...'
  const namedKernel = /\bkernel\s*[:=]\s*([^\s,;]+)/i.exec(trimmed);
  if (namedKernel) {
    out.kernel = namedKernel[1];
  } else {
    const colonHead = /^([A-Za-z0-9_./×x -]{2,48}):/.exec(trimmed);
    if (colonHead) out.kernel = colonHead[1].trim();
  }

  // Sample rate: "48000Hz", "48kHz", "sr=96000"
  const srKhz = /\b(\d+(?:\.\d+)?)\s*kHz\b/i.exec(trimmed);
  const srHz = /\b(?:sr\s*[:=]\s*)?(\d{4,6})\s*Hz\b/i.exec(trimmed) ?? /\bsr\s*[:=]\s*(\d{4,6})\b/i.exec(trimmed);
  if (srKhz) {
    out.sampleRate = String(Math.round(Number(srKhz[1]) * 1000));
  } else if (srHz) {
    out.sampleRate = srHz[1];
  }

  // Block size: "blk=64", "block=128", "64 smp"
  const blk = /\b(?:blk|block|block_size|buf)\s*[:=]\s*(\d+)\b/i.exec(trimmed);
  if (blk) out.blockSize = blk[1];

  // Cycles per sample: "14.2 cyc/smp", "cps=14.2"
  const cps =
    /([\d.]+)\s*(?:cyc\/smp|cycles\/sample|cyc\/s)\b/i.exec(trimmed) ??
    /\bcps\s*[:=]\s*([\d.]+)/i.exec(trimmed);
  if (cps) out.cyclesPerSample = cps[1];

  // CPU load: "18.5% CPU", "cpu=18.5%"
  const cpu =
    /([\d.]+)\s*%\s*cpu\b/i.exec(trimmed) ??
    /\bcpu\s*[:=]\s*([\d.]+)\s*%?/i.exec(trimmed);
  if (cpu) out.cpu = cpu[1];

  // Latency: "1.33 ms", "lat=1.33ms", or "1330 us"
  const latMs =
    /\b(?:lat(?:ency)?\s*[:=]\s*)?([\d.]+)\s*ms\b/i.exec(trimmed);
  const latUs = /\b(?:lat(?:ency)?\s*[:=]\s*)?([\d.]+)\s*(?:us|µs)\b/i.exec(trimmed);
  if (latMs) {
    out.latencyMs = latMs[1];
  } else if (latUs) {
    const ms = Number(latUs[1]) / 1000;
    if (Number.isFinite(ms)) out.latencyMs = String(Math.round(ms * 1000) / 1000);
  }

  const commit = /\bcommit\s*[:=]?\s*([0-9a-f]{7,40})\b/i.exec(trimmed);
  if (commit) out.commit = commit[1].slice(0, 10);

  return out;
}

export interface SpecTemplate {
  id: string;
  label: string;
  kind: string;
  summary: string;
  body: string;
}

export const SPEC_TEMPLATES: Record<string, readonly SpecTemplate[]> = {
  'hobby-full-stack': [
    {
      id: 'rfc',
      label: 'Architecture RFC',
      kind: 'Architecture Spec',
      summary: 'Design goals, system boundaries, trade-offs, and rollout plan.',
      body: `# Context & Problem\n\nWhat problem are we solving, and why now?\n\n## Proposed Design\n\n- Data flow:\n- Interfaces & contracts:\n- Failure modes:\n\n## Alternatives Considered\n\n1. Option A — trade-offs\n2. Option B — trade-offs\n\n## Rollout & Verification\n\n- [ ] Unit and integration tests\n- [ ] Canary metrics verified\n- [ ] Rollback path tested`,
    },
    {
      id: 'adr',
      label: 'ADR (Decision)',
      kind: 'ADR / RFC',
      summary: 'Architectural decision, rationale, and consequences.',
      body: `# Decision\n\nState the concrete technical decision in two sentences.\n\n## Context\n\nConstraints, workloads, and forces driving this choice.\n\n## Consequences\n\n- Positive:\n- Negative / debt incurred:\n- Follow-up actions:`,
    },
    {
      id: 'api',
      label: 'API Contract',
      kind: 'API Contract',
      summary: 'Endpoint schemas, error semantics, and backward compatibility.',
      body: `# Endpoints\n\n\`\`\`http\nPOST /api/v1/resource\nContent-Type: application/json\n\`\`\`\n\n## Invariants & Error Codes\n\n- \`400\` — validation error\n- \`409\` — state conflict\n- Idempotency key required on retries`,
    },
  ],
  'hobby-low-level': [
    {
      id: 'layout',
      label: 'Memory / Struct Layout',
      kind: 'Memory Layout',
      summary: 'Cache-line alignment, ownership invariants, and ABI guarantees.',
      body: `# Layout & Alignment\n\n\`\`\`c\n// 64-byte cache-line aligned header\nstruct alignas(64) RingHeader {\n  uint64_t head;\n  uint64_t tail;\n};\n\`\`\`\n\n## Ordering & Concurrency\n\n- Producer writes with release semantics\n- Consumer reads with acquire semantics\n\n## Measurement Harness\n\n- Hardware / ISA:\n- Compiler flags:\n- Pinning & warm-up:`,
    },
    {
      id: 'opt',
      label: 'Optimization Study',
      kind: 'Optimization Plan',
      summary: 'Bottleneck profile, hypothesis, and before/after deltas.',
      body: `# Bottleneck Profile\n\nHotspot symbol, CPI, branch mispredicts, and cache miss rate.\n\n## Hypothesis\n\nWhat structural change removes the bottleneck?\n\n## Verification\n\n- [ ] Bit-exact output against scalar reference\n- [ ] No regressions on cold-cache runs`,
    },
  ],
  'hobby-security-research': [
    {
      id: 'vuln',
      label: 'Vulnerability Report',
      kind: 'Vulnerability Note',
      summary: 'Root cause, exploit preconditions, impact, and remediation.',
      body: `# Root Cause\n\nExact file, function, and missing invariant.\n\n## Preconditions & Attack Path\n\n1. Attacker controls input X\n2. Check Y is bypassed because Z\n\n## Impact\n\nQuantify confidentiality, integrity, availability, or value at risk.\n\n## Remediation\n\nConcrete patch and regression test.`,
    },
    {
      id: 'threat',
      label: 'Threat Model',
      kind: 'Threat Model',
      summary: 'Assets, trust boundaries, adversary capabilities, and mitigations.',
      body: `# Assets & Trust Boundaries\n\n- Trusted components:\n- Untrusted inputs:\n\n## Adversary Model\n\nWhat can an unprivileged or compromised actor observe or inject?\n\n## Mitigations & Open Gaps\n\n- [ ] Boundary validation enforced\n- [ ] Privilege isolation verified`,
    },
  ],
};
