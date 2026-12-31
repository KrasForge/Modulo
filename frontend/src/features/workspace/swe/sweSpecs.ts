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
}

export interface SweSpecsData {
  version: 1;
  specs: ImportedSpec[];
}

export const SWE_SPECS_STORE_KEY = 'modulo-swe-specs-v1';

export const emptySweSpecsData = (): SweSpecsData => ({ version: 1, specs: [] });

export function newSpecId(): string {
  return randomUuid();
}

export function extractSpecMeta(markdown: string, fallbackName = 'Untitled spec'): {
  title: string;
  summary: string;
  headings: string[];
  words: number;
} {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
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

  const cleanFallback = fallbackName.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Untitled spec';
  const words = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
  return {
    title: title || cleanFallback,
    summary,
    headings,
    words,
  };
}

export function buildSpecPlanPrompt(spec: ImportedSpec): string {
  const target = spec.repo.trim()
    ? `Target repository: ${spec.repo.trim()}.`
    : 'No target repository was named yet; keep module paths clearly proposed.';
  return [
    `Create a complete engineering implementation plan from the imported Markdown specification "${spec.title}" (provided in full in input "spec").`,
    target,
    'Read the repository if available, verify existing architecture and constraints, and produce:',
    '1. Ordered work breakdown (WBS codes 1, 1.1, 1.2, ...) with concise titles, affected components/files, and release slices.',
    '2. Concrete acceptance criteria in EARS form (REQ-001, REQ-002, ...) for each work package.',
    '3. Dependencies between packages, realistic effort estimates (best / likely / worst minutes), and WSJF priority order.',
    '4. Open questions, technical risks, and verification/test strategy.',
    'Do not modify code yet — return the complete plan clearly structured.',
  ].join('\n');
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
    });
  }
  return { version: 1, specs };
}
