import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { JobApplicationPreviewCard } from '../JobApplicationPreviewCard';
import { InboxCardError, type InboxCard } from '../inboxCards';

const { cards, request } = vi.hoisted(() => ({ cards: { resolve: vi.fn() }, request: vi.fn() }));
vi.mock('../inboxCards', async () => ({ ...(await vi.importActual('../inboxCards')), inboxCards: cards }));
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));

const fields = [{ label: 'E-mail', question: 'Your e-mail', required: true, source: '$pii.email', value: '$pii.email' }];
const card = (over: Record<string, unknown> = {}, staged: Record<string, unknown> = {}): InboxCard => ({
  id: 'card-1', source: 'praxis', externalId: 'run-1', kind: 'job_application_preview', title: 'Verification Engineer · Example Labs',
  summary: 'Nothing is sent before you sign.', artifactRef: 'run run-1', artifactSha256: 'a'.repeat(64), revision: 1, state: 'OPEN',
  createdAt: '2026-12-28T10:00:00Z', updatedAt: '2026-12-28T10:00:00Z',
  payload: {
    staged: { schema: 'aristoteles.career.staged_application-v1', run_id: 'run-1', ats_driver: 'ashby_v1', wizard_steps: 1, submit_interceptor_locked: true, unresolved_human_questions: [], ...staged },
    vacancy: { vacancyId: 'ashby:x:1', applyUrl: 'https://jobs.ashbyhq.com/x/1', roleTitle: 'Verification Engineer', employer: 'Example Labs' },
    claims: [{ where: 'cv', id: 'cv-b01', text: 'Built a verification kernel.', noteId: '', evidence: [{ kb_id: 'kb_career_dossier', doc_sha256: 'c'.repeat(64), byte_start: 118, byte_end: 230 }] }],
    actions: ['APPROVED', 'REJECTED'], ...over,
  },
});
const show = (given: InboxCard, onDecided = vi.fn()) => {
  render(<ul><JobApplicationPreviewCard card={given} outcomes={['APPROVED', 'REJECTED']} onDecided={onDecided} /></ul>);
  return onDecided;
};
const sign = () => screen.getByRole('button', { name: 'Sign and allow sending' });

beforeEach(() => {
  request.mockReset().mockImplementation((path: string) => Promise.resolve(new Response(path.endsWith('form-fields') ? JSON.stringify(fields) : 'png', { headers: { 'X-Page-Count': '2' } })));
  cards.resolve.mockReset().mockResolvedValue({ id: 'receipt-1', delivery: null });
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:${made++}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('job application preview', () => {
  it('can be signed only after every part was loaded', async () => {
    const decided = show(card());
    expect(sign()).toBeDisabled();
    expect((await screen.findByAltText('CV, page 2')).getAttribute('src')).toMatch(/^blob:/);
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.getByText('Built a verification kernel.')).toBeInTheDocument();
    expect(screen.getByText(/kb_career_dossier · cccccccccccc · bytes 118–230/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Cover letter' }));
    await screen.findByAltText('Cover letter, page 2');
    fireEvent.click(screen.getByRole('tab', { name: 'Form' }));
    expect(await screen.findByText('Your e-mail *')).toBeInTheDocument();
    expect(sign()).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: 'Screenshot' }));
    await screen.findByAltText('The filled form before sending');
    await waitFor(() => expect(sign()).toBeEnabled());
    fireEvent.click(sign());
    await waitFor(() => expect(decided).toHaveBeenCalledWith(expect.stringContaining('receipt receipt-1')));
    expect(cards.resolve).toHaveBeenCalledWith(expect.objectContaining({ artifactSha256: 'a'.repeat(64) }), 'APPROVED', expect.any(String));
  });

  it('does not count a file that changed as seen', async () => {
    request.mockResolvedValue(new Response(JSON.stringify({ code: 'ArtifactDrift' }), { status: 409 }));
    show(card());
    expect(await screen.findByRole('alert')).toHaveTextContent('Do not sign');
    expect(screen.queryByAltText(/CV, page/)).toBeNull();
    expect(sign()).toBeDisabled();
  });

  it('offers no signature while a question is open, and none for an open lock', async () => {
    show(card({ actions: ['REJECTED'] }, { unresolved_human_questions: ['Do you need a visa?'] }));
    expect(screen.getByText('Do you need a visa?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign and allow sending' })).toBeNull();
    await screen.findByAltText('CV, page 2');
    cleanup();
    show(card({}, { submit_interceptor_locked: false }));
    await screen.findByAltText('CV, page 2');
    expect(sign()).toBeDisabled();
  });

  it('never links to an address that is not https, and reports a conflict', async () => {
    cards.resolve.mockRejectedValue(new InboxCardError(409, 'ArtifactDrift'));
    const decided = show(card({ vacancy: { applyUrl: 'javascript:alert(1)' } }));
    await screen.findByAltText('CV, page 2');
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(decided).toHaveBeenCalledWith(expect.any(String), true));
  });
});
