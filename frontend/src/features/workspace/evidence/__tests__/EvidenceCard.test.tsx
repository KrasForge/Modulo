import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { CoreNote } from '@modulo/core';
import * as requests from '../../../../services/authenticatedRequest';
import { AffectedNotesPanel } from '../AffectedNotesPanel';
import { EvidenceCard } from '../EvidenceCard';
import { evidenceApi, parseEvidenceFence, type Evidence } from '../evidence';

const change = { at: '2026-01-03T00:00:00Z', recordedAt: '2026-01-03T00:00:00Z', verdict: 'ABSTAIN', effectiveOrigins: 1, gone: ['p2'], added: 1, problem: null };
const card: Evidence = {
  bundleSha256: 'a'.repeat(64), claim: 'Acme acquired Beta in 2024.', area: '', verdict: 'SUPPORTED', reason: '', effectiveOrigins: 2,
  minIndependentOrigins: 2, recordedAt: '2026-01-02T03:04:05.123456Z', contradictions: 0, missing: [], change: null,
  citations: [{ pubId: 'p1', sourceKey: 'paper1', title: 'Story 1', url: 'javascript:alert(1)', publisher: 'Paper 1', revision: 1,
    recordedAt: '', stance: 'supports', startChar: 24, endChar: 51, before: 'Done. ', quote: 'Acme acquired Beta in 2024.', after: ' Our reporter' }],
};
const block = 'claim: Acme acquired Beta in 2024.\n';

beforeEach(() => { vi.spyOn(evidenceApi, 'find').mockResolvedValue({ mayCheck: true, card }); });
afterEach(() => { vi.restoreAllMocks(); });

test('shows the exact passage, where it is, and the origins', async () => {
  render(<EvidenceCard source={block} />);
  expect(await screen.findByText('Acme acquired Beta in 2024.', { selector: 'mark' })).toBeTruthy();
  expect(screen.getByText(/characters 24–51/)).toBeTruthy();
  expect(screen.getByText(/2 independent origins, 2 needed · as of 2026-01-02 03:04 UTC/)).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull(); // not a web address
  expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
});

test('changed evidence is announced and can be compared as of both times', async () => {
  vi.mocked(evidenceApi.find).mockResolvedValue({ mayCheck: true, card: { ...card, change } });
  vi.spyOn(evidenceApi, 'compare').mockResolvedValue({
    fromRecordedAt: card.recordedAt, toRecordedAt: change.recordedAt, fromVerdict: 'SUPPORTED', toVerdict: 'ABSTAIN', fromOrigins: 2, toOrigins: 1, added: 1,
    documents: [{ sourceKey: 'paper2', title: 'Story 2', change: 'changed', fromRevision: 1, toRevision: 2, diff: ['--- from', '+++ to', '@@ -1 +1 @@', '-It was bought.', '+Correction.'] }],
  });
  render(<EvidenceCard source={block} />);
  expect(await screen.findByText('The evidence changed: the verdict is now ABSTAIN, 1 cited passage no longer counts, 1 new source.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  const drawer = await screen.findByRole('dialog');
  expect(await within(drawer).findByText('-It was bought.')).toBeTruthy();
  expect(within(drawer).getByText('+Correction.')).toBeTruthy();
  expect(within(drawer).getByText('2026-01-02 03:04 UTC (this note)')).toBeTruthy();
  expect(within(drawer).queryByText('--- from')).toBeNull();
});

test('a new claim is checked on request, and a failure keeps what was there', async () => {
  vi.mocked(evidenceApi.find).mockResolvedValue({ mayCheck: true, card: null });
  const check = vi.spyOn(evidenceApi, 'check').mockResolvedValueOnce(card).mockRejectedValueOnce(new Error('Noesis cannot be reached. Try again later.'));
  render(<EvidenceCard source={`${block}area: firms`} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check with Noesis' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('cannot be reached');
  expect(screen.getByText('SUPPORTED')).toBeTruthy();
  expect(check).toHaveBeenCalledWith('Acme acquired Beta in 2024.', 'firms');
});

test('other accounts see no button, and an empty block says what it needs', async () => {
  vi.mocked(evidenceApi.find).mockResolvedValue({ mayCheck: false, card: null });
  const { rerender } = render(<EvidenceCard source={block} />);
  await screen.findByText('This claim was not checked yet.');
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<EvidenceCard source="claim: " />);
  expect(screen.getByText(/needs a line/)).toBeTruthy();
  expect(parseEvidenceFence('claim: a: b\r\n area:  x ')).toEqual({ claim: 'a: b', area: 'x' });
});

test('an answer that is not a list of notes shows nothing', async () => {
  for (const answer of [[], {}, null]) {
    vi.spyOn(requests, 'authenticatedRequest').mockResolvedValueOnce(new Response(JSON.stringify(answer)));
    expect(await evidenceApi.affected()).toEqual([]);
  }
});

test('affected notes are listed from any note', async () => {
  vi.spyOn(evidenceApi, 'affected').mockResolvedValue([
    { noteId: 7, title: 'Deal', claim: card.claim, area: '', change }, { noteId: 8, title: 'Here', claim: 'B.', area: '', change }]);
  const open = vi.fn();
  render(<AffectedNotesPanel note={{ id: 8 } as CoreNote} onSelectNote={open} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Deal' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(7));
  expect(screen.getByText('This note')).toBeTruthy();
});
