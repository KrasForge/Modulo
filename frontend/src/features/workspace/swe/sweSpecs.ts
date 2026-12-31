import { ENCLAVES } from '../../praxis/enclaves';
import type { TaskEnclave } from '../../praxis/praxisApi';
import { randomUuid } from './ids';

export interface ImportedSpec {
  id: string;
  title: string;
  fileName?: string;
  repo: string;
  enclave: TaskEnclave;
  content: string;
  importedAt: string;
  updatedAt: string;
  planProcessId?: string;
  planRepo?: string;
  planPackageCount?: number;
  planAppliedAt?: string;
}

export interface SweSpecsData {
  version: 1;
  specs: ImportedSpec[];
}

export const SWE_SPECS_STORE_KEY = 'modulo-swe-specs-v1';
export const VALID_SWE_REPO = /^[A-Za-z0-9-]{1,39}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

const SPEC_REPO_LINE = /(?:repository|repo)\s*[:*`]+\s*`?([A-Za-z0-9-]{1,39}\/(?!\.{1,2}\b)[A-Za-z0-9._-]{1,100})`?/i;
const GITHUB_REPO_URL = /github\.com[:/]([A-Za-z0-9-]{1,39}\/(?!\.{1,2}\b)[A-Za-z0-9._-]{1,100})(?:\.git)?/i;

export const SPEC_PLAN_SCHEMA = JSON.stringify(
  {
    schema: 'modulo.swe-plan-v1',
    release_slice: 'v1.0',
    packages: [
      {
        wbs_code: '1',
        title: 'Phase or Epic Heading',
        pbs_component_ref: 'src/module',
        story_backbone_step: 'Architecture',
        release_slice: 'v1.0',
      },
      {
        wbs_code: '1.1',
        title: 'Concrete implementable work package',
        pbs_component_ref: 'src/module/file.ts',
        story_backbone_step: 'Core Implementation',
        release_slice: 'v1.0',
        preconditions: 'What must exist first',
        out_of_scope: 'What is excluded',
        design_note: 'Key implementation details and invariants',
        pert_optimistic_min: 10,
        pert_likely_min: 20,
        pert_pessimistic_min: 35,
        wsjf_business_value: 13,
        wsjf_time_criticality: 8,
        wsjf_risk_reduction: 8,
        resource: 'agent',
        milestone: false,
        expedite: false,
        change_capsule_id: 'short-kebab-slug',
        open_questions: [],
        acceptance_ears: [
          {
            id: 'REQ-001',
            text: 'WHEN <trigger>, the system SHALL <verifiable behavior>.',
          },
        ],
        depends_on: [],
      },
    ],
    risks: [
      {
        raid_kind: 'risk',
        title: 'Concrete technical risk',
        likelihood_1_5: 3,
        impact_1_5: 4,
        mitigation_or_test: 'Mitigation or verification test',
      },
    ],
  },
  null,
  2,
);

export const emptySweSpecsData = (): SweSpecsData => ({ version: 1, specs: [] });

export function newSpecId(): string {
  return randomUuid();
}

export function isValidSweRepo(repo: string | undefined | null): boolean {
  return typeof repo === 'string' && VALID_SWE_REPO.test(repo.trim());
}

export function defaultSpecRepo(title: string, fallbackName = 'plan'): string {
  const raw = (title.trim() || fallbackName.replace(/\.(md|markdown|txt)$/i, '').trim() || 'plan')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = (raw || 'plan').slice(0, 72).replace(/-+$/g, '') || 'plan';
  return `specs/${slug}`;
}

export function extractSpecMeta(markdown: string, fallbackName = 'Untitled spec'): {
  title: string;
  summary: string;
  headings: string[];
  words: number;
  repo: string;
} {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  let title = '';
  let summary = '';
  const headings: string[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && !title) {
      title = h1[1].trim();
      continue;
    }
    const h = /^#{1,3}\s+(.+)$/.exec(line);
    if (h) {
      headings.push(h[1].trim());
      continue;
    }
    if (!summary && !line.startsWith('```') && !line.startsWith('---') && !line.startsWith('|')) {
      summary = line.replace(/^[-*>\d.]+\s+/, '').slice(0, 180);
    }
  }

  let repo = '';
  const repoMatch = SPEC_REPO_LINE.exec(normalized) ?? GITHUB_REPO_URL.exec(normalized);
  if (repoMatch && isValidSweRepo(repoMatch[1])) {
    repo = repoMatch[1].replace(/\.git$/i, '');
  }

  const cleanFallback = fallbackName.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Untitled spec';
  const words = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
  return {
    title: title || cleanFallback,
    summary,
    headings,
    words,
    repo,
  };
}

export function effectiveSpecRepo(spec: Pick<ImportedSpec, 'repo' | 'title' | 'fileName' | 'content' | 'id'>, activeSweRepo = ''): string {
  if (isValidSweRepo(spec.repo)) return spec.repo.trim();
  const extracted = extractSpecMeta(spec.content, spec.fileName || spec.title).repo;
  if (isValidSweRepo(extracted)) return extracted;
  if (isValidSweRepo(activeSweRepo)) return activeSweRepo.trim();
  return defaultSpecRepo(spec.title, spec.fileName || spec.id);
}

export function buildSpecPlanPrompt(spec: ImportedSpec, targetRepo?: string): string {
  const repo = targetRepo && isValidSweRepo(targetRepo) ? targetRepo : effectiveSpecRepo(spec);
  const externalRepo = !repo.startsWith('specs/');
  return [
    `Target repository: ${repo}`,
    externalRepo
      ? `Inspect ${repo} (if reachable) and the Markdown specification in input "spec" ("${spec.title}").`
      : `Analyze the Markdown specification in input "spec" ("${spec.title}").`,
    'Do not modify repository code. Produce the complete engineering plan for Modulo’s Plan tab:',
    '1. Emit a fenced ```json block matching input "plan_schema" (`modulo.swe-plan-v1`) with hierarchical WBS packages (`1`, `1.1`, `1.2`, ...), component paths, 4-6 shared `story_backbone_step` columns reused across release slices, PERT estimates (optimistic/likely/pessimistic minutes assuming implementation is done by agentic AI with automated test/build loops, typically 5-60 min per package), WSJF scores (1-21), `depends_on` WBS codes, EARS clauses (`REQ-001`: `WHEN ..., the system SHALL ...`), and RAID `risks`.',
    '2. Follow the JSON block with a concise human-readable architectural summary.',
  ].join('\n');
}

export function buildSpecPlanInputs(spec: ImportedSpec, targetRepo?: string): Record<string, string> {
  const repo = targetRepo && isValidSweRepo(targetRepo) ? targetRepo : effectiveSpecRepo(spec);
  return {
    spec: spec.content,
    spec_title: spec.title,
    target_repo: repo,
    plan_schema: SPEC_PLAN_SCHEMA,
  };
}

export function parseSweSpecsData(value: unknown): SweSpecsData {
  if (!value || typeof value !== 'object') return emptySweSpecsData();
  const raw = value as Record<string, unknown>;
  const list = Array.isArray(raw.specs) ? raw.specs : [];
  const specs: ImportedSpec[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : '';
    if (!id || !title) continue;
    const enclaveRaw = typeof obj.enclave === 'string' ? obj.enclave : 'internal_eng';
    const enclave: TaskEnclave = enclaveRaw in ENCLAVES ? (enclaveRaw as TaskEnclave) : 'internal_eng';
    const now = new Date().toISOString();
    specs.push({
      id,
      title,
      fileName: typeof obj.fileName === 'string' && obj.fileName.trim() ? obj.fileName.trim() : undefined,
      repo: typeof obj.repo === 'string' ? obj.repo : '',
      enclave,
      content: typeof obj.content === 'string' ? obj.content : '',
      importedAt: typeof obj.importedAt === 'string' && obj.importedAt ? obj.importedAt : now,
      updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
      planProcessId: typeof obj.planProcessId === 'string' && obj.planProcessId ? obj.planProcessId : undefined,
      planRepo: typeof obj.planRepo === 'string' && obj.planRepo ? obj.planRepo : undefined,
      planPackageCount: typeof obj.planPackageCount === 'number' ? obj.planPackageCount : undefined,
      planAppliedAt: typeof obj.planAppliedAt === 'string' && obj.planAppliedAt ? obj.planAppliedAt : undefined,
    });
  }
  return { version: 1, specs };
}
