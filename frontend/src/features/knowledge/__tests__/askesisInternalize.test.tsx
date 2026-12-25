import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Evidence } from '../../workspace/evidence/evidence';
import { NoesisEvidenceCard } from '../../workspace/evidence/EvidenceCard';
import {
  clearAskesisDraftQueue,
  computeBrierScore,
  getAskesisDraftQueue,
  internalizeEvidenceToAskesis,
  stageAskesisDrafts,
  toFlashcardLifeRecord,
} from '../askesisInternalize';

const verifiedEvidence: Evidence = {
  bundleSha256: 'd'.repeat(64),
  claim: 'ECB deposit facility rate stood at 3.25% in October 2026.',
  area: 'd330',
  verdict: 'SUPPORTED',
  reason: '',
  effectiveOrigins: 2,
  minIndependentOrigins: 2,
  recordedAt: '2026-11-01T08:00:00Z',
  vintageDate: '2026-10-31',
  contradictions: 0,
  missing: [],
  change: null,
  citations: [
    {
      pubId: 'ecb-press-1',
      sourceKey: 'ecb-2026-10',
      title: 'ECB Monetary Policy Decisions',
      url: 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261017.en.html',
      publisher: 'European Central Bank',
      originOrg: 'European Central Bank',
      originKind: 'primary',
      revision: 1,
      recordedAt: '2026-10-31T12:00:00Z',
      stance: 'supports',
      startChar: 40,
      endChar: 102,
      before: 'The Governing Council decided that ',
      quote: 'the interest rate on the deposit facility will be lowered to 3.25%.',
      after: ' Effective 23 October.',
      locator: { schema: 'locator.v1', kind: 'pdf', page: 1, bbox: [0.1, 0.25, 0.9, 0.31] },
    },
    {
      pubId: 'destatis-1',
      sourceKey: 'bundesbank-2026-10',
      title: 'Bundesbank Monthly Report',
      url: 'https://www.bundesbank.de/en',
      publisher: 'Deutsche Bundesbank',
      originOrg: 'Deutsche Bundesbank',
      originKind: 'primary',
      revision: 1,
      recordedAt: '2026-10-31T15:00:00Z',
      stance: 'supports',
      startChar: 200,
      endChar: 255,
      before: 'Table 4: ',
      quote: 'Deposit facility rate confirmed at 3.25% as of October 2026.',
      after: '',
    },
  ],
};

beforeEach(() => {
  clearAskesisDraftQueue();
});

afterEach(() => {
  cleanup();
  clearAskesisDraftQueue();
});

describe('internalizeEvidenceToAskesis (/internalize)', () => {
  it('distills verified evidence into atomic FSRS spaced-repetition cards and a Brier forecast card', () => {
    const result = internalizeEvidenceToAskesis(verifiedEvidence, {
      decimalPacks: ['d330'],
      now: new Date('2026-11-01T10:00:00Z'),
    });

    // 1 claim-level + 2 distinct origin span-level FSRS cards + 1 Brier forecast card
    expect(result.fsrsCards).toHaveLength(3);
    expect(result.forecastCards).toHaveLength(1);
    expect(result.skippedRetractedCount).toBe(0);

    const spanCard = result.fsrsCards[1];
    expect(spanCard.status).toBe('draft');
    expect(spanCard.fsrs).toEqual({
      stability: 0.4,
      difficulty: 5.0,
      reps: 0,
      lapses: 0,
      intervalDays: 0,
      state: 'new',
    });
    expect(spanCard.source.originOrg).toBe('European Central Bank');
    expect(spanCard.source.spanAddress).toBe('noesis://span/ecb-press-1#40-102');
    expect(spanCard.source.locator?.page).toBe(1);
    expect(spanCard.decimalPacks).toEqual(['d330']);

    const forecast = result.forecastCards[0];
    expect(forecast.kind).toBe('brier_forecast');
    expect(forecast.status).toBe('draft');
    expect(forecast.initialProbability).toBe(0.75);
    expect(forecast.resolveBy).toBe('2026-12-01');

    // Standard Brier score helper check
    expect(computeBrierScore(0.8, 1)).toBeCloseTo(0.04);
    expect(computeBrierScore(0.8, 0)).toBeCloseTo(0.64);

    // LifeRecord conversion preserves FSRS stability/difficulty & source citation
    const lifeRec = toFlashcardLifeRecord(spanCard);
    expect(lifeRec.status).toBe('Draft');
    expect(lifeRec.values.stability).toBe('0.4');
    expect(lifeRec.values.difficulty).toBe('5');
    expect(lifeRec.values.spanAddress).toBe('noesis://span/ecb-press-1#40-102');
  });

  it('excludes retracted citations from FSRS recall cards', () => {
    const retractedOnly: Evidence = {
      ...verifiedEvidence,
      verdict: 'ABSTAIN',
      abstainReason: 'retracted_origin',
      retractedOrigin: true,
      citations: [{ ...verifiedEvidence.citations[0], retracted: true }],
    };

    const result = internalizeEvidenceToAskesis(retractedOnly, { includeBrierForecast: false });
    expect(result.fsrsCards).toHaveLength(0);
    expect(result.skippedRetractedCount).toBe(1);
  });

  it('stages drafts non-destructively into the Askesis draft queue and invokes stageDraftHook', async () => {
    const hook = vi.fn().mockResolvedValue(undefined);
    const { items } = internalizeEvidenceToAskesis(verifiedEvidence);

    const first = await stageAskesisDrafts(items, {
      bundleSha256: verifiedEvidence.bundleSha256,
      stageDraftHook: hook,
    });
    expect(first).toEqual({ staged: 4, totalQueued: 4 });
    expect(getAskesisDraftQueue()).toHaveLength(4);
    expect(hook).toHaveBeenCalledOnce();
    expect(hook).toHaveBeenCalledWith({
      target: 'askesis_draft_queue',
      bundleSha256: verifiedEvidence.bundleSha256,
      items,
    });

    // Re-staging the same bundle is idempotent (deduplicated by draft id).
    const second = await stageAskesisDrafts(items, { bundleSha256: verifiedEvidence.bundleSha256 });
    expect(second).toEqual({ staged: 0, totalQueued: 4 });
  });

  it('provides 1-click "Internalize to Askesis" action on NoesisEvidenceCard', async () => {
    const hook = vi.fn().mockResolvedValue(undefined);
    render(<NoesisEvidenceCard evidence={verifiedEvidence} stageDraftHook={hook} />);

    fireEvent.click(screen.getByRole('button', { name: 'Internalize to Askesis' }));

    await waitFor(() => {
      expect(screen.getByTestId('askesis-staged-notice')).toHaveTextContent(
        'Staged 3 FSRS cards + 1 Brier forecast to Askesis draft queue.',
      );
    });
    expect(getAskesisDraftQueue()).toHaveLength(4);
    expect(hook).toHaveBeenCalledOnce();
  });
});
