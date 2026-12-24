import { readFileSync } from 'node:fs';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { createMemoryWorkspace } from '../../../../__tests__/helpers/memoryWorkspaceState';
import { dossierSource } from '../../drills/useDossierSource';
import { emptyLifeCollection, parseLifeCollection } from '../../lifeStore';
import { DossiersView } from '../DossiersView';
import { dossiersApi, type Dossier } from '../dossiersApi';
import { sectionsOf } from '../passages';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
vi.mock('../dossiersApi', async (original) => ({ ...await original<typeof import('../dossiersApi')>(), dossiersApi: { list: vi.fn(), body: vi.fn(), keep: vi.fn(), remove: vi.fn(), report: vi.fn(), tables: vi.fn(), table: vi.fn() } }));
vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ records: [], claims: [] }) })) }));

// The same files as in the tests of the backend, written by Noesis and Logos.
const file = (name: string) => JSON.parse(readFileSync(`../backend/src/test/resources/dossier/${name}`, 'utf8')) as unknown;
const report = (revision: number): Dossier => ({ sha256: String(revision).repeat(64), kind: 'noesis-report-export-v1', series: 'report:1', revision, title: `Report ${revision}`, madeAt: null, integrity: 'digest', createdAt: `2026-01-0${revision}T00:00:00Z` });
const api = vi.mocked(dossiersApi);

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  api.body.mockImplementation(async (sha256) => file(`report-${sha256[0]}.json`));
});

it('reads the documents as they are, without saying more than they do', () => {
  const [findings] = sectionsOf('noesis-report-export-v1', file('report-1.json'));
  expect(findings.passages[0]).toMatchObject({ id: 'a-1', text: 'Acme acquired Beta in 2024.', detail: expect.stringContaining('did not check') });
  const [result, statements] = sectionsOf('logos.receipt-v1', file('proof.json'));
  expect(result.passages[0]).toMatchObject({ text: 'Holds within the bounds', detail: expect.stringContaining('retries 5') });
  expect(statements.passages[0].text).toBe('never retries twice');
  expect(sectionsOf('logos.receipt-v1', {})[0].passages[0].text).toBe('Not decided');
  expect(sectionsOf('noesis-report-export-v1', null)).toEqual([]);
});

it('makes a card from a passage and marks it when a newer version says something else', async () => {
  api.list.mockResolvedValue({ items: [report(1)], sources: { noesis: false, metron: false } });
  const user = userEvent.setup();
  render(<DossiersView navigate={vi.fn()} query={new URLSearchParams({ dossier: report(1).sha256, passage: 'a-1' })} />);
  const passage = (await screen.findByText('Acme acquired Beta in 2024.')).closest('li')!;
  expect(passage.hasAttribute('data-passage')).toBe(true);
  await act(() => memory.current.flush());
  await user.click(within(passage).getByRole('button', { name: /^Learn/ }));
  await user.type(screen.getByLabelText('Question for this passage'), 'Who bought Beta?');
  await user.click(screen.getByRole('button', { name: 'Add card' }));
  expect(await screen.findByText('The card is in the review queue.')).toBeTruthy();
  await act(() => memory.current.flush());
  const [card] = parseLifeCollection(memory.current.value('life-collections', 'flashcards-spaced-repetition') ?? emptyLifeCollection()).records;
  expect(card.values).toMatchObject({ front: 'Who bought Beta?', back: 'Acme acquired Beta in 2024.' });

  expect(await dossierSource(card)).toMatchObject({ state: 'same', path: `/app/dossiers?dossier=${report(1).sha256}&passage=a-1` });
  api.list.mockResolvedValue({ items: [report(1), report(2)], sources: { noesis: false, metron: false } });
  expect(await dossierSource(card)).toMatchObject({ state: 'changed', now: expect.stringContaining('March 2024'), path: expect.stringContaining(report(2).sha256) });
  api.list.mockResolvedValue({ items: [], sources: { noesis: false, metron: false } });
  expect(await dossierSource(card)).toMatchObject({ state: 'gone' });
});

it('offers to fetch only what the account may fetch', async () => {
  api.list.mockResolvedValue({ items: [], sources: { noesis: false, metron: false } });
  const view = render(<DossiersView navigate={vi.fn()} query={new URLSearchParams()} />);
  await screen.findByText('No documents yet');
  expect(screen.queryByText('Fetch from Noesis or Metron')).toBeNull();
  view.unmount();
  api.list.mockResolvedValue({ items: [], sources: { noesis: true, metron: true } });
  render(<DossiersView navigate={vi.fn()} query={new URLSearchParams()} />);
  expect(await screen.findByText('Fetch from Noesis or Metron')).toBeTruthy();
});
