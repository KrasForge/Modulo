import { authenticatedRequest } from '../../services/authenticatedRequest';
import type { InboxCard } from './inboxCards';

export const JOB_APPLICATION_PREVIEW = 'job_application_preview';
export const FILES = { cv: 'application/pdf', 'cover-letter': 'application/pdf', screenshot: 'image/webp', 'form-fields': 'application/json' } as const;
export type PreviewFile = keyof typeof FILES;

export interface EvidenceSpan { kb: string; document: string; from: number; to: number; }
export interface Claim { id: string; where: 'cv' | 'cover-letter'; text: string; noteId: string; evidence: EvidenceSpan[]; }
export interface FormField { label: string; question: string; required: boolean; source: string; value: string; }

export interface JobApplicationPreview {
  runId: string;
  employer: string;
  role: string;
  applyUrl: string;
  driver: string;
  steps: number;
  locked: boolean;
  openQuestions: string[];
  claims: Claim[];
  /** Missing when the table did not fit in the card; then it is read from its file. */
  fields?: FormField[];
}

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Raw : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';

export const isJobApplicationPreviewCard = (card: InboxCard): boolean => card.kind === JOB_APPLICATION_PREVIEW;

export const parseFormFields = (value: unknown): FormField[] => list(value).map(object).map((field) => ({
  label: text(field.label), question: text(field.question), required: field.required === true, source: text(field.source),
  value: typeof field.value === 'string' ? field.value : JSON.stringify(field.value ?? ''),
}));

export function parseJobApplicationPreview(card: InboxCard): JobApplicationPreview | null {
  const staged = object(card.payload.staged);
  const vacancy = object(card.payload.vacancy);
  if (!isJobApplicationPreviewCard(card) || text(staged.schema) !== 'aristoteles.career.staged_application-v1') return null;
  const applyUrl = text(vacancy.applyUrl);
  return {
    runId: text(staged.run_id),
    employer: text(vacancy.employer),
    role: text(vacancy.roleTitle),
    applyUrl: applyUrl.startsWith('https://') ? applyUrl : '',
    driver: text(staged.ats_driver),
    steps: Number(staged.wizard_steps) || 0,
    locked: staged.submit_interceptor_locked === true,
    openQuestions: list(staged.unresolved_human_questions).map((question) => typeof question === 'string' ? question : text(object(question).label) || JSON.stringify(question)),
    claims: list(card.payload.claims).map(object).map((claim) => ({
      id: text(claim.id), where: claim.where === 'cv' ? 'cv' : 'cover-letter', text: text(claim.text), noteId: text(claim.noteId),
      evidence: list(claim.evidence).map(object).map((span) => ({ kb: text(span.kb_id), document: text(span.doc_sha256), from: Number(span.byte_start) || 0, to: Number(span.byte_end) || 0 })),
    })),
    fields: Array.isArray(card.payload.fields) ? parseFormFields(card.payload.fields) : undefined,
  };
}

/** The server compares the file with the signed digest before it sends it. */
async function load(card: InboxCard, name: PreviewFile, signal?: AbortSignal, part = ''): Promise<Response> {
  const response = await authenticatedRequest(`/api/career/applications/${encodeURIComponent(card.id)}/files/${name}${part}`, { signal });
  if (!response.ok) {
    const { code } = (await response.json().catch(() => ({}))) as { code?: string };
    throw new Error(code === 'ArtifactDrift' ? 'This file is no longer the one that was staged. Do not sign; stage the application again.' : 'The file could not be loaded.');
  }
  return response;
}

/** The type is fixed here, so a file can never be shown as a web page. */
export const loadPreviewFile = async (card: InboxCard, name: PreviewFile, signal?: AbortSignal): Promise<Blob> =>
  new Blob([await (await load(card, name, signal)).arrayBuffer()], { type: FILES[name] });

export const loadFormFields = async (card: InboxCard, signal?: AbortSignal): Promise<FormField[]> =>
  parseFormFields(await (await load(card, 'form-fields', signal)).json());

/** One page of a document as a picture, and how many there are. */
export async function loadPage(card: InboxCard, name: 'cv' | 'cover-letter', number: number, signal?: AbortSignal): Promise<{ image: Blob; of: number }> {
  const response = await load(card, name, signal, `/pages/${number}`);
  const of = Number(response.headers.get('X-Page-Count'));
  if (!Number.isInteger(of) || of < number) throw new Error('The file could not be loaded.');
  return { image: new Blob([await response.arrayBuffer()], { type: 'image/png' }), of };
}
