import type { TaskEnclave } from '../../praxis/praxisApi';
import { sweApi, type Clause, type RaidKind, type SwePackage } from './sweApi';

const WBS_CODE = /^[0-9]{1,3}(?:\.[0-9]{1,3}){0,5}$/;
const CAPSULE_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const RAID_KINDS = new Set<RaidKind>(['risk', 'assumption', 'issue', 'dependency']);
const FENCED_JSON = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/gi;
const MD_WBS_LINE = /^(?:#{1,4}\s+|[-*]\s+\*{0,2}|\*{0,2})(?:WBS\s+)?([0-9]{1,3}(?:\.[0-9]{1,3}){0,5})[.):\s*]+\s*([^\n*`]{2,260})/gm;
const MD_REQ_LINE = /(REQ-[0-9]{2,4})\s*[:\-–]\s*([^\n]{5,500})/g;

// Compact synchronous SHA-256 (FIPS 180-4) so UUIDs match Java's SweSpecPlanIngestor.deterministicUuid byte-for-byte.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

function sha256Bytes(input: string): Uint8Array {
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const totalLen = (((utf8.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(totalLen);
  buf.set(utf8);
  buf[utf8.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((word, idx) => outView.setUint32(idx * 4, word, false));
  return out;
}

/** Byte-for-byte identical to Java's `SweSpecPlanIngestor.deterministicUuid`. */
export function deterministicPlanUuid(processId: string, repo: string, kind: 'pkg' | 'link' | 'raid', index: number): string {
  const hash = sha256Bytes(`swe-spec-plan:${processId}:${repo}:${kind}:${index}`);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface ParsedPlanPackage {
  wbs_code: string;
  title: string;
  pbs_component_ref: string;
  story_backbone_step: string;
  release_slice: string;
  preconditions: string;
  out_of_scope: string;
  design_note: string;
  pert_optimistic_min: number;
  pert_likely_min: number;
  pert_pessimistic_min: number;
  wsjf_business_value: number;
  wsjf_time_criticality: number;
  wsjf_risk_reduction: number;
  resource: 'agent' | 'human';
  milestone: boolean;
  expedite: boolean;
  change_capsule_id: string | null;
  open_questions: string[];
  acceptance_ears_json: Clause[];
  depends_on: string[];
}

export interface ParsedPlanRaid {
  raid_kind: RaidKind;
  title: string;
  likelihood_1_5: number;
  impact_1_5: number;
  mitigation_or_test: string;
}

export interface ParsedSpecPlan {
  packages: ParsedPlanPackage[];
  risks: ParsedPlanRaid[];
}

const cleanText = (value: unknown, maxLen: number): string =>
  typeof value === 'string' ? value.replace(/\0/g, '').trim().slice(0, maxLen).trim() : '';

const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(min, Math.min(max, n));
};

const normalizeEars = (text: string): string => {
  const compact = text.replace(/\s+/g, ' ').trim();
  return /\bshall\b/i.test(compact) ? compact : `WHEN implemented, the system SHALL ${compact}`;
};

const compareWbs = (a: string, b: string): number => {
  const ap = a.split('.').map(Number);
  const bp = b.split('.').map(Number);
  const len = Math.min(ap.length, bp.length);
  for (let i = 0; i < len; i++) {
    if (ap[i] !== bp[i]) return ap[i] - bp[i];
  }
  return ap.length - bp.length;
};

function extractJsonPlan(stdout: string): Record<string, unknown> | null {
  FENCED_JSON.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCED_JSON.exec(stdout)) !== null) {
    try {
      const parsed = JSON.parse(match[1]) as unknown;
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).packages)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // keep scanning
    }
  }
  const first = stdout.indexOf('{');
  const last = stdout.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      const parsed = JSON.parse(stdout.slice(first, last + 1)) as unknown;
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).packages)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fall back to Markdown
    }
  }
  return null;
}

export function parseAgentPlanOutput(stdout: string, fallbackTitle = 'Imported specification'): ParsedSpecPlan {
  const trimmed = stdout.trim();
  if (!trimmed) return { packages: [], risks: [] };

  const jsonRoot = extractJsonPlan(trimmed);
  if (jsonRoot && Array.isArray(jsonRoot.packages) && jsonRoot.packages.length > 0) {
    const defaultSlice = cleanText(jsonRoot.release_slice, 40) || 'v1.0';
    const byCode = new Map<string, ParsedPlanPackage>();
    let fallbackIdx = 1;

    for (const rawItem of jsonRoot.packages) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const title = cleanText(item.title, 300);
      if (!title) continue;

      const rawCode = cleanText(item.wbs_code ?? item.code, 32);
      let code = WBS_CODE.test(rawCode) ? rawCode : String(fallbackIdx);
      while (byCode.has(code)) {
        fallbackIdx++;
        code = String(fallbackIdx);
      }
      fallbackIdx++;

      const opt = clampInt(item.pert_optimistic_min, 10, 1, 100_000);
      const likely = clampInt(item.pert_likely_min, Math.max(opt, 20), opt, 200_000);
      const pess = clampInt(item.pert_pessimistic_min, Math.max(likely, 35), likely, 600_000);

      const capsuleRaw = cleanText(item.change_capsule_id, 80).toLowerCase();
      const rawEars = Array.isArray(item.acceptance_ears)
        ? item.acceptance_ears
        : Array.isArray(item.acceptance_ears_json)
          ? item.acceptance_ears_json
          : [];
      const clauses: Clause[] = [];
      let cIdx = 1;
      for (const entry of rawEars) {
        const cId = entry && typeof entry === 'object' ? cleanText((entry as Record<string, unknown>).id, 24) : '';
        const cText =
          entry && typeof entry === 'object'
            ? cleanText((entry as Record<string, unknown>).text, 800)
            : cleanText(entry, 800);
        if (!cText) continue;
        clauses.push({
          id: /^REQ-[0-9]{2,4}$/.test(cId) ? cId : `REQ-${String(cIdx).padStart(3, '0')}`,
          text: normalizeEars(cText),
        });
        cIdx++;
      }

      const openQuestions = Array.isArray(item.open_questions)
        ? item.open_questions.map((q) => cleanText(q, 500)).filter(Boolean)
        : [];
      const dependsOn = Array.isArray(item.depends_on)
        ? item.depends_on
            .map((d) => cleanText(d, 32))
            .filter((d) => WBS_CODE.test(d) && d !== code)
        : [];

      byCode.set(code, {
        wbs_code: code,
        title,
        pbs_component_ref: cleanText(item.pbs_component_ref ?? item.component, 300),
        story_backbone_step: cleanText(item.story_backbone_step ?? item.step, 120),
        release_slice: cleanText(item.release_slice, 40) || defaultSlice,
        preconditions: cleanText(item.preconditions, 2000),
        out_of_scope: cleanText(item.out_of_scope, 2000),
        design_note: cleanText(item.design_note, 4000),
        pert_optimistic_min: opt,
        pert_likely_min: likely,
        pert_pessimistic_min: pess,
        wsjf_business_value: clampInt(item.wsjf_business_value, 8, 1, 21),
        wsjf_time_criticality: clampInt(item.wsjf_time_criticality, 5, 1, 21),
        wsjf_risk_reduction: clampInt(item.wsjf_risk_reduction, 5, 1, 21),
        resource: String(item.resource ?? 'agent').toLowerCase() === 'human' ? 'human' : 'agent',
        milestone: item.milestone === true,
        expedite: item.expedite === true,
        change_capsule_id: CAPSULE_ID.test(capsuleRaw) ? capsuleRaw : null,
        open_questions: openQuestions,
        acceptance_ears_json: clauses,
        depends_on: dependsOn,
      });
    }

    const rawRisks = Array.isArray(jsonRoot.risks)
      ? jsonRoot.risks
      : Array.isArray(jsonRoot.raid)
        ? jsonRoot.raid
        : [];
    const risks: ParsedPlanRaid[] = [];
    for (const r of rawRisks) {
      if (!r || typeof r !== 'object') continue;
      const obj = r as Record<string, unknown>;
      const title = cleanText(obj.title, 300);
      if (!title) continue;
      const kindCandidate = cleanText(obj.raid_kind ?? obj.kind, 24).toLowerCase() as RaidKind;
      risks.push({
        raid_kind: RAID_KINDS.has(kindCandidate) ? kindCandidate : 'risk',
        title,
        likelihood_1_5: clampInt(obj.likelihood_1_5, 3, 1, 5),
        impact_1_5: clampInt(obj.impact_1_5, 3, 1, 5),
        mitigation_or_test: cleanText(obj.mitigation_or_test ?? obj.mitigation, 2000),
      });
    }

    const sorted = [...byCode.values()].sort((a, b) => compareWbs(a.wbs_code, b.wbs_code));
    if (sorted.length > 0) return { packages: sorted, risks };
  }

  // Fallback parser for Markdown-formatted WBS output (including pre-upgrade agent runs)
  const byCode = new Map<string, ParsedPlanPackage>();
  const globalReqs: Clause[] = [];
  MD_REQ_LINE.lastIndex = 0;
  let reqMatch: RegExpExecArray | null;
  while ((reqMatch = MD_REQ_LINE.exec(trimmed)) !== null && globalReqs.length < 20) {
    globalReqs.push({ id: reqMatch[1], text: normalizeEars(cleanText(reqMatch[2], 600)) });
  }

  MD_WBS_LINE.lastIndex = 0;
  let wbsMatch: RegExpExecArray | null;
  while ((wbsMatch = MD_WBS_LINE.exec(trimmed)) !== null && byCode.size < 40) {
    const code = wbsMatch[1].trim();
    const title = cleanText(wbsMatch[2].replace(/\s+[-–—]\s+.*$/, ''), 300);
    if (!WBS_CODE.test(code) || title.length < 3 || byCode.has(code)) continue;
    const idx = byCode.size + 1;
    byCode.set(code, {
      wbs_code: code,
      title,
      pbs_component_ref: '',
      story_backbone_step: 'Implementation',
      release_slice: 'v1.0',
      preconditions: '',
      out_of_scope: '',
      design_note: '',
      pert_optimistic_min: 10,
      pert_likely_min: 20,
      pert_pessimistic_min: 35,
      wsjf_business_value: 8,
      wsjf_time_criticality: 5,
      wsjf_risk_reduction: 5,
      resource: 'agent',
      milestone: false,
      expedite: false,
      change_capsule_id: null,
      open_questions: [],
      acceptance_ears_json: [
        {
          id: `REQ-${String(idx).padStart(3, '0')}`,
          text: `WHEN work package ${code} is delivered, the system SHALL satisfy ${title}.`,
        },
      ],
      depends_on: [],
    });
  }

  if (byCode.size === 0) {
    byCode.set('1', {
      wbs_code: '1',
      title: cleanText(fallbackTitle, 300) || 'Implementation plan',
      pbs_component_ref: '',
      story_backbone_step: 'Implementation',
      release_slice: 'v1.0',
      preconditions: '',
      out_of_scope: '',
      design_note: cleanText(trimmed, 3500),
      pert_optimistic_min: 15,
      pert_likely_min: 30,
      pert_pessimistic_min: 50,
      wsjf_business_value: 8,
      wsjf_time_criticality: 6,
      wsjf_risk_reduction: 5,
      resource: 'agent',
      milestone: false,
      expedite: false,
      change_capsule_id: null,
      open_questions: [],
      acceptance_ears_json:
        globalReqs.length > 0
          ? globalReqs.slice(0, 5)
          : [
              {
                id: 'REQ-001',
                text: `WHEN the specification is implemented, the system SHALL fulfill ${cleanText(fallbackTitle, 200)}.`,
              },
            ],
      depends_on: [],
    });
  }

  return {
    packages: [...byCode.values()].sort((a, b) => compareWbs(a.wbs_code, b.wbs_code)),
    risks: [],
  };
}

function findParentUuid(code: string, idByRebasedCode: ReadonlyMap<string, string>): string | null {
  let dot = code.lastIndexOf('.');
  while (dot > 0) {
    const prefix = code.slice(0, dot);
    const hit = idByRebasedCode.get(prefix);
    if (hit) return hit;
    dot = prefix.lastIndexOf('.');
  }
  return null;
}

export async function syncCompletedSpecPlan(params: {
  processId: string;
  stdout: string;
  enclave: TaskEnclave;
  targetRepo: string;
  fallbackTitle: string;
}): Promise<{ applied: boolean; alreadyPresent: boolean; packageCount: number }> {
  const { processId, stdout, enclave, targetRepo, fallbackTitle } = params;
  const parsed = parseAgentPlanOutput(stdout, fallbackTitle);
  if (!parsed.packages.length) {
    return { applied: false, alreadyPresent: false, packageCount: 0 };
  }

  const scope = { enclave, repo: targetRepo };
  const board = await sweApi.board(scope);
  const expectedIds = new Set(
    parsed.packages.map((_, idx) => deterministicPlanUuid(processId, targetRepo, 'pkg', idx)),
  );
  const existingMatches = board.packages.filter((p) => expectedIds.has(p.package_id));
  if (existingMatches.length > 0) {
    return { applied: false, alreadyPresent: true, packageCount: existingMatches.length };
  }

  let maxExistingRoot = 0;
  for (const existing of board.packages) {
    const rootNum = Number(existing.wbs_code.split('.')[0]);
    if (Number.isInteger(rootNum) && rootNum > maxExistingRoot) maxExistingRoot = rootNum;
  }

  const rootMap = new Map<string, string>();
  let nextRoot = maxExistingRoot + 1;
  for (const pkg of parsed.packages) {
    const dot = pkg.wbs_code.indexOf('.');
    const root = dot > 0 ? pkg.wbs_code.slice(0, dot) : pkg.wbs_code;
    if (!rootMap.has(root)) {
      rootMap.set(root, maxExistingRoot === 0 ? root : String(nextRoot++));
    }
  }

  const rebasedCodes = new Map<string, string>();
  for (const pkg of parsed.packages) {
    const dot = pkg.wbs_code.indexOf('.');
    const root = dot > 0 ? pkg.wbs_code.slice(0, dot) : pkg.wbs_code;
    const suffix = dot > 0 ? pkg.wbs_code.slice(dot) : '';
    const candidate = `${rootMap.get(root)!}${suffix}`;
    rebasedCodes.set(pkg.wbs_code, WBS_CODE.test(candidate) ? candidate : String(nextRoot++));
  }

  const parentCodes = new Set<string>();
  for (const code of rebasedCodes.values()) {
    const dot = code.lastIndexOf('.');
    if (dot > 0) parentCodes.add(code.slice(0, dot));
  }

  const idByOriginalCode = new Map<string, string>();
  const idByRebasedCode = new Map<string, string>();

  for (let i = 0; i < parsed.packages.length; i++) {
    const pkg = parsed.packages[i];
    const pkgId = deterministicPlanUuid(processId, targetRepo, 'pkg', i);
    const rebased = rebasedCodes.get(pkg.wbs_code)!;
    const parentId = findParentUuid(rebased, idByRebasedCode);
    const isParent = parentCodes.has(rebased);
    const overCrest = !isParent && pkg.open_questions.length === 0 && pkg.acceptance_ears_json.length > 0;

    const body: Partial<SwePackage> = {
      wbs_code: rebased,
      title: pkg.title,
      parent_id: parentId,
      pbs_component_ref: pkg.pbs_component_ref,
      story_backbone_step: pkg.story_backbone_step,
      release_slice: pkg.release_slice,
      preconditions: pkg.preconditions,
      out_of_scope: pkg.out_of_scope,
      design_note: pkg.design_note,
      pert_optimistic_min: pkg.pert_optimistic_min,
      pert_likely_min: pkg.pert_likely_min,
      pert_pessimistic_min: pkg.pert_pessimistic_min,
      wsjf_business_value: pkg.wsjf_business_value,
      wsjf_time_criticality: pkg.wsjf_time_criticality,
      wsjf_risk_reduction: pkg.wsjf_risk_reduction,
      resource: pkg.resource,
      milestone: pkg.milestone,
      expedite: pkg.expedite,
      ...(pkg.change_capsule_id ? { change_capsule_id: pkg.change_capsule_id } : {}),
      hill_position_pct: overCrest ? 55 : 25,
      open_questions: pkg.open_questions,
      acceptance_ears_json: pkg.acceptance_ears_json,
    };

    await sweApi.savePackage(scope, pkgId, body);
    idByOriginalCode.set(pkg.wbs_code, pkgId);
    idByRebasedCode.set(rebased, pkgId);
  }

  let linkIdx = 0;
  const seenPairs = new Set<string>();
  for (const pkg of parsed.packages) {
    const successor = idByOriginalCode.get(pkg.wbs_code);
    if (!successor) continue;
    for (const depCode of pkg.depends_on) {
      const predecessor = idByOriginalCode.get(depCode);
      if (!predecessor || predecessor === successor) continue;
      const pair = `${predecessor}->${successor}`;
      if (seenPairs.has(pair)) continue;
      seenPairs.add(pair);
      const linkId = deterministicPlanUuid(processId, targetRepo, 'link', linkIdx++);
      try {
        await sweApi.saveLink(scope, linkId, {
          predecessor_id: predecessor,
          successor_id: successor,
          relation_type: 'FS',
          lag_minutes: 0,
        });
      } catch {
        // skip any link that would create a cycle
      }
    }
  }

  for (let i = 0; i < parsed.risks.length; i++) {
    const risk = parsed.risks[i];
    const raidId = deterministicPlanUuid(processId, targetRepo, 'raid', i);
    await sweApi.save(scope, 'raid', raidId, {
      raid_kind: risk.raid_kind,
      title: risk.title,
      likelihood_1_5: risk.likelihood_1_5,
      impact_1_5: risk.impact_1_5,
      mitigation_or_test: risk.mitigation_or_test,
      owner_daci_driver: 'human',
      status: 'open',
    });
  }

  return { applied: true, alreadyPresent: false, packageCount: parsed.packages.length };
}
