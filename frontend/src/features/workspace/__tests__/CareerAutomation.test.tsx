import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CareerAutomation, PrepareApplication } from '../CareerAutomation';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { CV_VARIANTS_SCHEMA } from '../cvVariants';
import { LIFE_COLLECTION_SCHEMA } from '../useLifeCollection';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));

/** jsdom has no File.text(). */
const file = (name: string, text: string) => Object.assign(new File([text], name), { text: () => Promise.resolve(text) });
const permission = { policyId: 'standing-1', drivers: ['driver_ashby_v1'], maxPerDay: 3, expiresOn: '2027-01-27T10:00:00Z', state: 'active', usedToday: 1 };
const sent = (path: string) => request.mock.calls.filter(([called, init]) => called === path && init.method !== 'GET').map(([, init]) => ({ method: init.method, body: init.body ? JSON.parse(init.body as string) : undefined }));

beforeEach(() => { memory.current = createMemoryWorkspace(); request.mockReset().mockImplementation((path: string) => Promise.resolve(path.endsWith('/state')
  ? Response.json({ available: true, permissions: [permission], drivers: ['driver_ashby_v1', 'driver_lever_v1'] })
  : path.endsWith('standing-1') ? new Response(null, { status: 204 }) : Response.json({}))); });
afterEach(cleanup);

it('starts a run with both files', async () => {
  render(<CareerAutomation />);
  const start = screen.getByRole('button', { name: 'Fill in the form' });
  expect(start).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Bundle (JSON)'), { target: { files: [file('bundle.json', '{"schema":"b"}')] } });
  fireEvent.change(screen.getByLabelText(/Receipt/), { target: { files: [file('receipt.json', '{"ok":true}')] } });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await waitFor(() => expect(sent('/api/career/runs')).toEqual([{ method: 'POST', body: { bundle: { schema: 'b' }, receipt: { ok: true }, employer: null } }]));
});

it('asks for a permission and ends one', async () => {
  render(<CareerAutomation />);
  fireEvent.click(await screen.findByLabelText('Lever'));
  fireEvent.click(screen.getByRole('button', { name: 'Ask for my signature' }));
  await waitFor(() => expect(sent('/api/career/standing-permissions')).toEqual([{ method: 'POST', body: { drivers: ['driver_lever_v1'], maxPerDay: 3, days: 30 } }]));
  await screen.findByText(/waits in your inbox/);
  expect(screen.getByText(/1 of 3 today · until 2027-01-27/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'End now' }));
  await waitFor(() => expect(sent('/api/career/standing-permissions/standing-1')).toEqual([{ method: 'DELETE', body: undefined }]));
});

it('prepares an application for a vacancy, and says why it cannot', async () => {
  render(<PrepareApplication applicationId="app-1" hasText={false} onCv={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Prepare application' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Nothing is sent before you sign');
  expect(sent('/api/career/runs/tailor')).toEqual([{ method: 'POST', body: { applicationId: 'app-1' } }]);
  request.mockResolvedValueOnce(Response.json({ code: 'VacancyIncomplete' }, { status: 400 }));
  fireEvent.click(screen.getByRole('button', { name: 'Prepare application' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Fill in the company');
});

it('tells the agent which CV to follow, without contact data', async () => {
  memory.current.seed('career-cv', 'variants', { version: 1, variants: [{ id: 'sec', name: 'Security', language: 'de', focus: 'Malware', entries: ['p'] }] }, CV_VARIANTS_SCHEMA);
  memory.current.seed('life-collections', 'career-projects', { version: 1, occurrenceCompletions: [], records: [{ id: 'p', title: 'Scanner', status: 'Public', category: 'Project' }, { id: 'q', title: 'Other', status: 'Public', category: 'Project' }] }, LIFE_COLLECTION_SCHEMA);
  const onCv = vi.fn();
  render(<PrepareApplication applicationId="app-1" hasText cvId="sec" onCv={onCv} />);
  await screen.findByRole('option', { name: 'Security (DE)' });
  fireEvent.click(screen.getByRole('button', { name: 'Prepare application' }));
  await waitFor(() => expect(sent('/api/career/runs/tailor')).toEqual([{ method: 'POST', body: { applicationId: 'app-1', cv: { language: 'de', focus: 'Malware', entries: ['Scanner'] } } }]));
  fireEvent.change(screen.getByLabelText('CV to follow'), { target: { value: '' } });
  expect(onCv).toHaveBeenCalledWith(undefined);
});
