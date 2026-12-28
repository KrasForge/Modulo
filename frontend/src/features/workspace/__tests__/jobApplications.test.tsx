import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobApplicationsView } from '../JobApplicationsView';
import {
  JOB_APPLICATIONS_NAMESPACE, JOB_APPLICATIONS_SCHEMA, applicationStats, blankApplication, deadlineState, documentFileId, emptyJobApplications,
  missingDocuments, needsFollowUp, funnelStage, parseJobApplications, setStatus, sortApplications, type JobApplication, type JobApplicationsData,
} from '../jobApplications';
import { addDays, isoDate } from '../planner';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const files = vi.hoisted(() => ({ put: vi.fn(), remove: vi.fn() }));
vi.mock('../attachmentBlobs', () => ({
  putAttachment: files.put, deleteAttachment: files.remove, getAttachment: vi.fn(), attachmentUrl: vi.fn(),
}));
const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const stored = (): JobApplicationsData => parseJobApplications(memory.current.value(JOB_APPLICATIONS_NAMESPACE, 'data') ?? emptyJobApplications());
const seed = (applications: JobApplication[]) => memory.current.seed(JOB_APPLICATIONS_NAMESPACE, 'data', { version: 1, applications }, JOB_APPLICATIONS_SCHEMA);
const today = isoDate(new Date());
const app = (over: Partial<JobApplication>): JobApplication => ({ ...blankApplication(today), company: 'Acme', role: 'Engineer', ...over });

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  files.put.mockReset(); files.remove.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('job application model', () => {
  it('parses defensively and drops unusable entries', () => {
    const parsed = parseJobApplications({ applications: [
      { id: 'a', company: ' Acme ', status: 'Bogus', deadline: 'tomorrow', documents: [{ id: 'd', fileId: 'bad id!' }, { id: 'e', fileId: 'career-a-e', kind: 'CV', size: 10 }] },
      { id: 'b' },
    ] });
    expect(parsed.applications).toHaveLength(1);
    expect(parsed.applications[0]).toMatchObject({ company: 'Acme', status: 'Saved', deadline: undefined });
    expect(parsed.applications[0].documents.map((doc) => doc.fileId)).toEqual(['career-a-e']);
  });

  it('keeps the pipeline of the server and places each application in the funnel', () => {
    const pipeline = { vacancyId: 'ashby:x:1', stage: 'Staged' as const, runId: 'run-1', fitScore: 0.91, compUnverified: true };
    const [parsed] = parseJobApplications({ applications: [{ id: 'a', company: 'Acme', status: 'Preparing', pipeline }] }).applications;
    expect(parsed.pipeline).toMatchObject(pipeline);
    expect(funnelStage(parsed)).toBe('Staged');
    expect(funnelStage({ ...parsed, status: 'Interviewing' })).toBe('Interviewing');
    expect(funnelStage(app({ status: 'Saved' }))).toBe('Discovered');
    expect(parseJobApplications({ applications: [{ id: 'a', company: 'Acme', pipeline: { stage: 'Staged' } }] }).applications[0].pipeline).toBeUndefined();
  });

  it('flags deadlines, missing documents and follow-ups', () => {
    expect(deadlineState(app({ deadline: addDays(today, 3) }), today)).toBe('soon');
    expect(deadlineState(app({ deadline: addDays(today, -1) }), today)).toBe('passed');
    expect(deadlineState(app({ deadline: addDays(today, 3), appliedOn: today }), today)).toBe('none');
    expect(missingDocuments(app({ status: 'Saved' }))).toEqual([]);
    expect(missingDocuments(app({ status: 'Preparing' }))).toEqual(['CV', 'Anschreiben']);
    expect(needsFollowUp(app({ status: 'Applied', appliedOn: addDays(today, -15) }), today)).toBe(true);
    expect(needsFollowUp(app({ status: 'Applied', appliedOn: addDays(today, -15), events: [{ id: 'e', date: addDays(today, -2), kind: 'Call' }] }), today)).toBe(false);
  });

  it('stamps the applied date once and counts responses', () => {
    const first = app({ id: 'x', status: 'Preparing' });
    let data: JobApplicationsData = { version: 1, applications: [first] };
    data = setStatus('x', 'Applied', today)(data);
    expect(data.applications[0]).toMatchObject({ status: 'Applied', appliedOn: today });
    expect(data.applications[0].events.map((event) => event.kind)).toEqual(['Applied']);
    data = setStatus('x', 'Interviewing', today)(data);
    expect(applicationStats(data, today)).toMatchObject({ applied: 1, responded: 1, interviews: 1, active: 1 });
  });

  it('sorts with empty values last in both directions', () => {
    const rows = [app({ id: 'a', company: 'B', deadline: '2026-12-01' }), app({ id: 'b', company: 'A' }), app({ id: 'c', company: 'C', deadline: '2026-12-05' })];
    expect(sortApplications(rows, { key: 'deadline', direction: 'asc' }).map((row) => row.id)).toEqual(['a', 'c', 'b']);
    expect(sortApplications(rows, { key: 'deadline', direction: 'desc' }).map((row) => row.id)).toEqual(['c', 'a', 'b']);
  });

  it('builds file-store ids the server accepts', () => {
    expect(documentFileId('app-1', 'doc-2')).toMatch(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/);
  });
});

describe('Applications view', () => {
  it('adds a vacancy with its URL and shows it on the board', async () => {
    const user = userEvent.setup();
    render(<JobApplicationsView />);
    await settle();
    await user.click(screen.getByRole('button', { name: 'Add application' }));
    await user.type(screen.getByLabelText('Vacancy URL'), 'https://jobs.example.com/123');
    await user.type(screen.getByLabelText('Company'), 'Example GmbH');
    await user.type(screen.getByLabelText('Role'), 'Security Engineer');
    const buttons = screen.getAllByRole('button', { name: 'Add application' });
    await user.click(buttons[buttons.length - 1]);
    await settle();
    expect(stored().applications).toEqual([expect.objectContaining({ company: 'Example GmbH', role: 'Security Engineer', vacancyUrl: 'https://jobs.example.com/123', status: 'Saved' })]);
  });

  it('lists applications as a table that stars and sorts', async () => {
    seed([app({ id: 'one', company: 'Zeta' }), app({ id: 'two', company: 'Alpha', status: 'Applied', appliedOn: today })]);
    const user = userEvent.setup();
    render(<JobApplicationsView />);
    await settle();
    const companies = () => screen.getAllByTestId('application-row').map((row) => within(row).getAllByRole('button')[1].textContent);
    expect(companies()).toEqual(['Zeta', 'Alpha']);
    await user.click(screen.getByRole('button', { name: 'Company' }));
    expect(companies()).toEqual(['Alpha', 'Zeta']);
    await user.click(screen.getByRole('button', { name: 'Star Engineer · Zeta' }));
    await settle();
    expect(stored().applications.find((row) => row.id === 'one')?.starred).toBe(true);
    await user.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: /^Starred/ }));
    expect(companies()).toEqual(['Zeta']);
  });

  it('uploads the CV and Anschreiben for one vacancy', async () => {
    seed([app({ id: 'app-1', status: 'Preparing' })]);
    files.put.mockImplementation(async (id: string, file: File) => ({ id, name: file.name, type: file.type, size: file.size, updatedAt: '', blob: file }));
    const user = userEvent.setup();
    render(<JobApplicationsView />);
    await settle();
    await user.click(within(screen.getByTestId('application-row')).getByRole('button', { name: 'Acme' }));
    await user.upload(screen.getByLabelText('Upload CV / Lebenslauf'), new File(['cv'], 'Lebenslauf.pdf', { type: 'application/pdf' }));
    await user.upload(screen.getByLabelText('Upload Anschreiben'), new File(['letter'], 'Anschreiben-Acme.pdf', { type: 'application/pdf' }));
    await settle();
    const documents = stored().applications[0].documents;
    expect(documents.map((doc) => [doc.kind, doc.name])).toEqual([['CV', 'Lebenslauf.pdf'], ['Anschreiben', 'Anschreiben-Acme.pdf']]);
    expect(files.put).toHaveBeenCalledWith(documents[0].fileId, expect.any(File));
    expect(missingDocuments(stored().applications[0])).toEqual([]);
  });
});
