import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { clearAskesisDraftQueue, stageAskesisDrafts } from '../askesisInternalize';
import { KnowledgePanel } from '../KnowledgePanel';
import { resetIntakeSessionStore, startIntakeSession } from '../useIntakeSession';
import { authenticatedRequest } from '../../../services/authenticatedRequest';
vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: vi.fn() }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView ??= () => undefined;
const reply = (value: unknown) => Promise.resolve(new Response(JSON.stringify(value)));
beforeEach(() => {
  resetIntakeSessionStore();
  clearAskesisDraftQueue();
  vi.mocked(authenticatedRequest).mockImplementation(async () => new Response(JSON.stringify({ provider_mode: 'LOCAL', monthly_budget_cents: 0 })));
});
afterEach(() => { cleanup(); resetIntakeSessionStore(); clearAskesisDraftQueue(); vi.clearAllMocks(); });
async function open() {
  fireEvent.click(screen.getByText('Search knowledge and Ask Modulo'));
  await waitFor(() => expect(screen.getByLabelText('Knowledge provider')).not.toBeDisabled());
}
test('asks with a bounded context and opens inspectable source citations', async () => {
  const select = vi.fn();
  vi.mocked(authenticatedRequest).mockImplementation(path => path.endsWith('/ask') ? reply({ answer: 'Berlin is in Germany. [1]', answered: true, notice: 'Local extractive answer.', citations: [{ noteId: 12, title: 'Travel notes', excerpt: 'Berlin is in Germany.' }] }) : reply({ provider_mode: 'LOCAL' }));
  render(<KnowledgePanel noteId={1} onSelect={select} onLinksChanged={vi.fn()} />); await open();
  fireEvent.change(screen.getByLabelText('Knowledge question or search'), { target: { value: 'Berlin' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask Modulo' }));
  expect(await screen.findByText('Berlin is in Germany. [1]')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Travel notes' })); expect(select).toHaveBeenCalledWith(12);
  const call = vi.mocked(authenticatedRequest).mock.calls.find(([path]) => path.endsWith('/ask'))!;
  expect(JSON.parse(call[1]!.body as string)).toEqual({ question: 'Berlin', maxCitations: 5 });
});
test('cancelled responses cannot replace the visible state', async () => {
  let resolve!: (response: Response) => void;
  vi.mocked(authenticatedRequest).mockImplementation(path => path.includes('/search?') ? new Promise(done => { resolve = done; }) : reply({ provider_mode: 'LOCAL' }));
  render(<KnowledgePanel onSelect={vi.fn()} onLinksChanged={vi.fn()} />); await open();
  fireEvent.change(screen.getByLabelText('Knowledge question or search'), { target: { value: 'Berlin' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  resolve(new Response(JSON.stringify([{ noteId: 12, title: 'Late result', excerpt: '', score: 1, lexicalScore: 1, vectorScore: 0 }])));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('cancelled'));
  expect(screen.queryByText('Late result')).not.toBeInTheDocument();
});
test('suggestions require an explicit decision and refresh normal links on acceptance', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  vi.mocked(authenticatedRequest).mockImplementation(path => path.endsWith('/suggestions') ? reply([{ id: 'suggestion-1', targetNoteId: 12, explanation: 'Similar travel topic', status: 'PENDING' }]) : reply({ provider_mode: 'LOCAL' }));
  render(<KnowledgePanel noteId={1} onSelect={vi.fn()} onLinksChanged={refresh} />); await open();
  fireEvent.click(screen.getByRole('button', { name: 'Review suggested links' }));
  const accept = await screen.findByRole('button', { name: 'Accept link' });
  expect(refresh).not.toHaveBeenCalled(); accept.focus(); expect(accept).toHaveFocus(); fireEvent.click(accept);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(screen.queryByText('Similar travel topic')).not.toBeInTheDocument();
});
test('AI disabled leaves lexical search available and Noesis cannot be selected while it is not configured', async () => {
  vi.mocked(authenticatedRequest).mockImplementation(() => reply({ provider_mode: 'OFF' }));
  render(<KnowledgePanel onSelect={vi.fn()} onLinksChanged={vi.fn()} />); await open();
  fireEvent.change(screen.getByLabelText('Knowledge question or search'), { target: { value: 'Berlin' } });
  expect(screen.getByRole('button', { name: 'Ask Modulo' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Search' })).not.toBeDisabled();
  fireEvent.click(screen.getByLabelText('Knowledge provider'));
  expect(screen.getByRole('option', { name: /Noesis/ })).toHaveAttribute('aria-disabled', 'true');
});
test('notes go to Noesis only after consent, and the panel says when it does not answer', async () => {
  const noesis = { noesis_configured: true, noesis_reachable: true };
  vi.mocked(authenticatedRequest).mockImplementation((path, options) => path.includes('/search?')
    ? reply([{ noteId: 12, title: 'Found', excerpt: '', score: 1, lexicalScore: 1, vectorScore: 0, provider: 'local', model: 'm' }])
    : options?.method === 'PUT' ? reply({ ...noesis, provider_mode: 'REMOTE', noesis_reachable: false }) : reply({ ...noesis, provider_mode: 'LOCAL' }));
  render(<KnowledgePanel onSelect={vi.fn()} onLinksChanged={vi.fn()} />); await open();
  const puts = () => vi.mocked(authenticatedRequest).mock.calls.filter(([, options]) => options?.method === 'PUT');
  fireEvent.click(screen.getByLabelText('Knowledge provider'));
  fireEvent.click(screen.getByRole('option', { name: /Noesis/ }));
  expect(puts()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Send my notes to Noesis' }));
  expect(await screen.findByText(/Noesis does not answer/)).toBeVisible();
  expect(JSON.parse(puts()[0][1]!.body as string)).toEqual({ providerMode: 'REMOTE', remoteConsent: true, monthlyBudgetCents: 0 });
  fireEvent.change(screen.getByLabelText('Knowledge question or search'), { target: { value: 'Berlin' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByText('Found without Noesis, which gave no answer.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Found' })).toBeVisible();
});
test('renders active IntakeSessionPill and staged Askesis draft queue summary inside KnowledgePanel', async () => {
  startIntakeSession({ mode: 'exploration', durationMinutes: 90, decimalPacks: ['d330', 'd340'] });
  await stageAskesisDrafts([{
    id: 'fsrs-demo-1',
    kind: 'fsrs_card',
    status: 'draft',
    deck: 'Noesis · d330',
    front: 'What was the ECB deposit rate?',
    back: '3.25%',
    fsrs: { stability: 0.4, difficulty: 5, reps: 0, lapses: 0, intervalDays: 0, state: 'new' },
    source: { bundleSha256: 'a'.repeat(64), claim: 'ECB rate 3.25%', verdict: 'SUPPORTED', recordedAt: '2026-11-01T00:00:00Z' },
    decimalPacks: ['d330'],
    createdAt: '2026-11-01T00:00:00Z',
  }]);
  render(<KnowledgePanel onSelect={vi.fn()} onLinksChanged={vi.fn()} />);
  expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('Exploration · 90m left · d330, d340');
  await open();
  expect(screen.getByLabelText('Askesis draft queue')).toHaveTextContent('Askesis drafts: 1');
});
test('renders KB-scoped Wiki folders and bitemporal ChoraCanvas inside KnowledgePanel', async () => {
  const select = vi.fn();
  render(
    <KnowledgePanel
      onSelect={select}
      onLinksChanged={vi.fn()}
      wikiNotes={[{
        noteId: 77,
        title: 'Uniswap v4 PoolManager',
        version: 2,
        markdown: '---\nmodulo_schema: noesis.wiki-page.v1\nkb_id: mev_hooks_2026\ncustody_class: engagement_airgap\nvisibility: private_vault\n---\n# PoolManager',
      }]}
      bitemporalKg={{
        kbId: 'mev_hooks_2026',
        entities: [
          { id: 'e1', name: 'PoolManager', kind: 'software_pkg', kbId: 'mev_hooks_2026' },
          { id: 'e2', name: 'EIP-1153', kind: 'concept', kbId: 'mev_hooks_2026' },
        ],
        assertions: [{
          assertionId: 'a1',
          subjectId: 'e1',
          predicate: 'implements',
          objectId: 'e2',
          stance: 'SUPPORTS',
          derivationKind: 'LOGOS_INFERRED',
          originClusterId: 'o1',
          validFrom: '2025-01-01T00:00:00Z',
          validTo: null,
          recordedAt: '2025-06-01T00:00:00Z',
          supersededAt: null,
          logosReceiptId: 'lg_123',
        }],
      }}
    />,
  );
  await open();
  expect(screen.getByTestId('kb-folder-mev_hooks_2026')).toBeTruthy();
  expect(screen.getByTestId('bitemporal-graph-scrubber')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Uniswap v4 PoolManager' }));
  expect(select).toHaveBeenCalledWith(77);
});
