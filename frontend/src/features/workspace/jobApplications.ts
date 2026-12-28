import { randomId } from '../../lib/randomId';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { addDays } from './planner';

/**
 * Job applications behind Career → Applications: one record per vacancy, with
 * its URL, a copy of the posting (ads disappear once a role is filled), the
 * pipeline stage, dates, contacts, a timeline, and the exact CV and
 * Anschreiben sent for that vacancy.
 *
 * Document bytes live in the workspace file store (`/api/workspaces/personal/files/{fileId}`,
 * up to 25 MB each); this record keeps only their metadata. Derived values —
 * deadline state, stale follow-ups, response rate — are computed, never stored.
 */

export const JOB_APPLICATIONS_NAMESPACE = 'career-applications';
export const JOB_APPLICATIONS_SCHEMA = 'modulo.workspace.career-applications';

export const APPLICATION_STAGES = ['Saved', 'Preparing', 'Applied', 'Interviewing', 'Offer'] as const;
export const CLOSED_STATUSES = ['Accepted', 'Rejected', 'Withdrawn', 'Expired'] as const;
export const APPLICATION_STATUSES = [...APPLICATION_STAGES, ...CLOSED_STATUSES] as const;
export type ApplicationStatus = typeof APPLICATION_STATUSES[number];

export const WORK_MODELS = ['On-site', 'Hybrid', 'Remote'] as const;
export type WorkModel = typeof WORK_MODELS[number];
export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Working student', 'Internship', 'Thesis', 'Freelance', 'Fixed-term', 'Trainee', 'Apprenticeship', 'Mini-job', 'Civil service'] as const;
export type EmploymentType = typeof EMPLOYMENT_TYPES[number];
export const SOURCES = ['Company site', 'LinkedIn', 'StepStone', 'Indeed', 'XING', 'Bundesagentur für Arbeit', 'service.bund.de', 'Interamt', 'GermanTechJobs', 'Arbeitnow', 'Berlin Startup Jobs', 'JOIN', 'academics', 'Referral', 'Recruiter', 'Job fair', 'Other'] as const;

export const DOCUMENT_KINDS = ['CV', 'Anschreiben', 'Other'] as const;
export type DocumentKind = typeof DOCUMENT_KINDS[number];
export const DOCUMENT_LABEL: Record<DocumentKind, string> = { CV: 'CV / Lebenslauf', Anschreiben: 'Anschreiben', Other: 'Other document' };

export const EVENT_KINDS = ['Applied', 'Confirmation', 'Call', 'Interview', 'Assessment', 'Follow-up', 'Offer', 'Rejection', 'Note'] as const;
export type EventKind = typeof EVENT_KINDS[number];

/** A file sent with one application. `fileId` keys the bytes in the workspace file store. */
export interface ApplicationDocument {
  id: string;
  kind: DocumentKind;
  fileId: string;
  name: string;
  contentType: string;
  size: number;
  uploadedAt: string;
}

export interface ApplicationEvent { id: string; date: string; kind: EventKind; note?: string; }

/** Stages of the automatic pipeline (ADR-0023), from a found vacancy to an interview. */
export const FUNNEL_STAGES = ['Discovered', 'Matched', 'Tailored', 'Staged', 'Submitted', 'Interviewing'] as const;
export type FunnelStage = typeof FUNNEL_STAGES[number];

/** Written by the server (`com.modulo.career`) for a vacancy that came from the vacancy feed. */
export interface ApplicationPipeline {
  vacancyId: string;
  stage: FunnelStage;
  runId?: string;
  fitScore?: number;
  skillCoverage?: number;
  evidenceDensity?: number;
  /** The posting names no salary. */
  compUnverified?: boolean;
}

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  vacancyUrl?: string;
  /** Pasted text of the posting, kept in case the ad goes offline. */
  vacancyText?: string;
  /** Kennziffer / job reference to quote in the application. */
  reference?: string;
  location?: string;
  workModel?: WorkModel;
  employmentType?: EmploymentType;
  source?: string;
  status: ApplicationStatus;
  /** Shortlisted / high priority. */
  starred?: boolean;
  /** Bewerbungsfrist. */
  deadline?: string;
  appliedOn?: string;
  nextAction?: string;
  nextActionOn?: string;
  /** Day block, to show the next action in the calendar on its day. */
  blockId?: DayBlockId;
  salary?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  notes?: string;
  /** The CV (Career → CV) that this application follows. */
  cvId?: string;
  documents: ApplicationDocument[];
  events: ApplicationEvent[];
  pipeline?: ApplicationPipeline;
  createdAt: string;
}

export interface JobApplicationsData { version: 1; applications: JobApplication[]; }

export type IdPrefix = 'app' | 'doc' | 'event';
export const newApplicationId = (prefix: IdPrefix): string => `${prefix}-${randomId()}`;
/** File-store id: `[A-Za-z0-9_.-]`, at most 128 characters. */
export const documentFileId = (applicationId: string, documentId: string): string => `career-${applicationId}-${documentId}`.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 128);

export const emptyJobApplications = (): JobApplicationsData => ({ version: 1, applications: [] });

export const blankApplication = (today: string): JobApplication => ({ id: newApplicationId('app'), company: '', role: '', status: 'Saved', documents: [], events: [], createdAt: today });

// ── Parsing ────────────────────────────────────────────────────────────────

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const optionalText = (value: unknown): string | undefined => text(value).trim() || undefined;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const optionalDate = (value: unknown): string | undefined => DATE.test(text(value)) ? text(value) : undefined;
const oneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined => options.includes(value as T) ? value as T : undefined;
const FILE_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/;

const score = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
function parsePipeline(value: unknown): ApplicationPipeline | undefined {
  const raw = object(value);
  if (!text(raw.vacancyId)) return undefined;
  return {
    vacancyId: text(raw.vacancyId), stage: oneOf(FUNNEL_STAGES, raw.stage) ?? 'Discovered', runId: optionalText(raw.runId),
    fitScore: score(raw.fitScore), skillCoverage: score(raw.skillCoverage), evidenceDensity: score(raw.evidenceDensity),
    compUnverified: raw.compUnverified === true ? true : undefined,
  };
}

export function parseJobApplications(value: unknown): JobApplicationsData {
  const raw = object(value);
  const applications: JobApplication[] = list(raw.applications).filter((item) => text(item.id) && (text(item.company).trim() || text(item.role).trim())).map((item) => ({
    id: text(item.id),
    company: text(item.company).trim(),
    role: text(item.role).trim(),
    vacancyUrl: optionalText(item.vacancyUrl),
    vacancyText: optionalText(item.vacancyText),
    reference: optionalText(item.reference),
    location: optionalText(item.location),
    workModel: oneOf(WORK_MODELS, item.workModel),
    employmentType: oneOf(EMPLOYMENT_TYPES, item.employmentType),
    source: optionalText(item.source),
    status: oneOf(APPLICATION_STATUSES, item.status) ?? 'Saved',
    starred: item.starred === true ? true : undefined,
    deadline: optionalDate(item.deadline),
    appliedOn: optionalDate(item.appliedOn),
    nextAction: optionalText(item.nextAction),
    nextActionOn: optionalDate(item.nextActionOn),
    blockId: DAY_BLOCKS.some((block) => block.id === item.blockId) ? item.blockId as DayBlockId : undefined,
    salary: optionalText(item.salary),
    contactName: optionalText(item.contactName),
    contactEmail: optionalText(item.contactEmail),
    contactPhone: optionalText(item.contactPhone),
    notes: optionalText(item.notes),
    cvId: optionalText(item.cvId),
    documents: list(item.documents).filter((doc) => text(doc.id) && FILE_ID.test(text(doc.fileId))).map((doc) => ({
      id: text(doc.id), kind: oneOf(DOCUMENT_KINDS, doc.kind) ?? 'Other', fileId: text(doc.fileId), name: text(doc.name) || text(doc.fileId),
      contentType: text(doc.contentType) || 'application/octet-stream', size: Math.max(0, Number(doc.size) || 0), uploadedAt: text(doc.uploadedAt),
    })),
    events: list(item.events).filter((event) => text(event.id) && optionalDate(event.date)).map((event) => ({
      id: text(event.id), date: optionalDate(event.date)!, kind: oneOf(EVENT_KINDS, event.kind) ?? 'Note', note: optionalText(event.note),
    })),
    pipeline: parsePipeline(item.pipeline),
    createdAt: optionalDate(item.createdAt) ?? optionalDate(item.appliedOn) ?? '1970-01-01',
  }));
  return { version: 1, applications };
}

// ── Derived ────────────────────────────────────────────────────────────────

export const isClosed = (application: JobApplication): boolean => (CLOSED_STATUSES as readonly string[]).includes(application.status);
/** Where an application is in the funnel. What a person did (applied, interviewed) counts more than the last automatic step. */
export function funnelStage(application: JobApplication): FunnelStage {
  if (application.status === 'Interviewing' || application.status === 'Offer') return 'Interviewing';
  if (application.status === 'Applied') return 'Submitted';
  if (application.pipeline) return application.pipeline.stage;
  return application.status === 'Preparing' ? 'Matched' : 'Discovered';
}

export const label = (application: JobApplication): string => [application.role, application.company].filter(Boolean).join(' · ') || 'Untitled application';
export const documentsOf = (application: JobApplication, kind: DocumentKind): ApplicationDocument[] => application.documents.filter((doc) => doc.kind === kind);

/** CV and Anschreiben still missing; only matters before the application goes out. */
export function missingDocuments(application: JobApplication): DocumentKind[] {
  if (isClosed(application) || application.status === 'Saved') return [];
  return (['CV', 'Anschreiben'] as const).filter((kind) => documentsOf(application, kind).length === 0);
}

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export type DeadlineState = 'none' | 'passed' | 'today' | 'soon' | 'later';
export function deadlineState(application: JobApplication, today: string): DeadlineState {
  if (!application.deadline || application.appliedOn || isClosed(application) || !['Saved', 'Preparing'].includes(application.status)) return 'none';
  const days = daysBetween(today, application.deadline);
  return days < 0 ? 'passed' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later';
}
export const daysUntil = (date: string, today: string): number => daysBetween(today, date);

/** Applied with no reply for this many days → suggest a follow-up. */
export const FOLLOW_UP_AFTER_DAYS = 14;
export function needsFollowUp(application: JobApplication, today: string): boolean {
  if (application.status !== 'Applied' || !application.appliedOn) return false;
  const lastContact = [application.appliedOn, ...application.events.map((event) => event.date)].sort().at(-1)!;
  return daysBetween(lastContact, today) >= FOLLOW_UP_AFTER_DAYS && !(application.nextActionOn && application.nextActionOn >= today);
}

export interface ApplicationStats { active: number; applied: number; responded: number; interviews: number; offers: number; dueThisWeek: number; missingDocs: number; followUps: number; }
export function applicationStats(data: JobApplicationsData, today: string): ApplicationStats {
  const all = data.applications;
  const applied = all.filter((item) => item.appliedOn || !['Saved', 'Preparing', 'Expired'].includes(item.status));
  const responded = applied.filter((item) => ['Interviewing', 'Offer', 'Accepted', 'Rejected'].includes(item.status) || item.events.some((event) => ['Call', 'Interview', 'Assessment', 'Offer', 'Rejection'].includes(event.kind)));
  const weekEnd = addDays(today, 7);
  return {
    active: all.filter((item) => !isClosed(item)).length,
    applied: applied.length,
    responded: responded.length,
    interviews: all.filter((item) => item.events.some((event) => event.kind === 'Interview') || item.status === 'Interviewing').length,
    offers: all.filter((item) => ['Offer', 'Accepted'].includes(item.status)).length,
    dueThisWeek: all.filter((item) => !isClosed(item) && [deadlineState(item, today) !== 'none' && item.deadline, item.nextActionOn].some((date) => date && date >= today && date <= weekEnd)).length,
    missingDocs: all.filter((item) => missingDocuments(item).length > 0).length,
    followUps: all.filter((item) => needsFollowUp(item, today)).length,
  };
}

/** Next actions, interviews and deadlines on a given day that have a day block (for the calendar). */
export function applicationItemsOn(data: JobApplicationsData, date: string): { application: JobApplication; blockId: DayBlockId; detail: string }[] {
  return data.applications.filter((item) => !isClosed(item) && item.blockId && item.nextActionOn === date).map((item) => ({ application: item, blockId: item.blockId!, detail: item.nextAction ?? 'Next step' }));
}

// ── Updates ────────────────────────────────────────────────────────────────

type Update = (data: JobApplicationsData) => JobApplicationsData;
const mapApplication = (id: string, change: (application: JobApplication) => JobApplication): Update => (data) => ({ ...data, applications: data.applications.map((item) => item.id === id ? change(item) : item) });

export const upsertApplication = (application: JobApplication): Update => (data) => data.applications.some((item) => item.id === application.id)
  ? mapApplication(application.id, () => application)(data)
  : { ...data, applications: [application, ...data.applications] };
export const toggleStar = (id: string): Update => mapApplication(id, (item) => ({ ...item, starred: item.starred ? undefined : true }));
export const removeApplication = (id: string): Update => (data) => ({ ...data, applications: data.applications.filter((item) => item.id !== id) });

/** Moving to Applied stamps the date and a timeline entry once; other moves only log the change. */
export const setStatus = (id: string, status: ApplicationStatus, today: string): Update => mapApplication(id, (item) => {
  if (item.status === status) return item;
  const firstApplied = status === 'Applied' && !item.appliedOn;
  const kind: EventKind | undefined = firstApplied ? 'Applied' : status === 'Offer' ? 'Offer' : status === 'Rejected' ? 'Rejection' : undefined;
  const event: ApplicationEvent = { id: newApplicationId('event'), date: today, kind: kind ?? 'Note', note: kind ? undefined : `${item.status} → ${status}` };
  return { ...item, status, appliedOn: firstApplied ? today : item.appliedOn, events: [...item.events, event] };
});

export const addEvent = (id: string, event: ApplicationEvent): Update => mapApplication(id, (item) => ({ ...item, events: [...item.events, event] }));
export const removeEvent = (id: string, eventId: string): Update => mapApplication(id, (item) => ({ ...item, events: item.events.filter((event) => event.id !== eventId) }));
export const addDocument = (id: string, document: ApplicationDocument): Update => mapApplication(id, (item) => ({ ...item, documents: [...item.documents.filter((doc) => doc.id !== document.id), document] }));
export const removeDocument = (id: string, documentId: string): Update => mapApplication(id, (item) => ({ ...item, documents: item.documents.filter((doc) => doc.id !== documentId) }));

export const timeline = (application: JobApplication): ApplicationEvent[] => [...application.events].sort((a, b) => b.date.localeCompare(a.date));

// ── Table sorting ──────────────────────────────────────────────────────────

export const SORT_KEYS = ['starred', 'company', 'role', 'location', 'status', 'deadline', 'documents', 'next'] as const;
export type SortKey = typeof SORT_KEYS[number];
export interface Sort { key: SortKey; direction: 'asc' | 'desc'; }

const statusRank = (status: ApplicationStatus): number => APPLICATION_STATUSES.indexOf(status);
/** Empty values sort last in both directions. */
export function sortApplications(applications: JobApplication[], sort: Sort): JobApplication[] {
  const value = (item: JobApplication): string | number | undefined => {
    switch (sort.key) {
      case 'starred': return item.starred ? 0 : 1;
      case 'company': return item.company.toLocaleLowerCase() || undefined;
      case 'role': return item.role.toLocaleLowerCase() || undefined;
      case 'location': return item.location?.toLocaleLowerCase();
      case 'status': return statusRank(item.status);
      case 'deadline': return item.deadline;
      case 'documents': return documentsOf(item, 'CV').length > 0 ? (documentsOf(item, 'Anschreiben').length > 0 ? 2 : 1) : (documentsOf(item, 'Anschreiben').length > 0 ? 1 : 0);
      case 'next': return item.nextActionOn;
    }
  };
  const factor = sort.direction === 'asc' ? 1 : -1;
  return [...applications].sort((a, b) => {
    const left = value(a); const right = value(b);
    if (left === undefined || right === undefined) return left === right ? a.company.localeCompare(b.company) : left === undefined ? 1 : -1;
    const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right));
    return order * factor || a.company.localeCompare(b.company);
  });
}
