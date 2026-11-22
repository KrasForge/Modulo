import { describe, expect, it } from 'vitest';
import { upsertJournalEntry, type NoesisDecisionSummary } from '../decisionJournalBridge';
import { emptyDecisions } from '../workspaceTools/decisions';

const decision = (revision: number, rationale: string): NoesisDecisionSummary => ({
  decision_id: 'dec-1', revision,
  content: {
    decision_context: { question: 'Take the job?', stakes: 'High', required_confidence: '80%', stop_condition: 'Offer expires', uncertainty: 'Team fit', deadline_at_ms: Date.UTC(2026, 11, 1) },
    options: [{ id: 'yes', description: 'Accept' }, { id: 'no', description: 'Stay' }],
    assumptions: ['Remote stays possible'], selected_action: 'yes', rationale, review_conditions: ['Happier after three months'],
  },
});

describe('Decision Support → Decision Journal', () => {
  it('creates one journal entry per decision and updates it on revision without losing the review', () => {
    const first = upsertJournalEntry(emptyDecisions, decision(1, 'Better growth'));
    expect(first.records).toHaveLength(1);
    expect(first.records[0]).toMatchObject({ title: 'Take the job?', status: 'Pending review', date: '2026-12-01',
      values: { choice: 'Accept', alternatives: 'Stay', confidence: '80', expectedOutcome: 'Happier after three months', evidence: 'Better growth' } });
    const reviewed = { ...first, records: [{ ...first.records[0], status: 'Reviewed', values: { ...first.records[0].values, actualOutcome: 'Happier' } }] };
    const revised = upsertJournalEntry(reviewed, decision(2, 'Better growth and pay'));
    expect(revised.records).toHaveLength(1);
    expect(revised.records[0]).toMatchObject({ status: 'Reviewed', values: { evidence: 'Better growth and pay', actualOutcome: 'Happier', noesisRevision: '2' } });
  });
});
