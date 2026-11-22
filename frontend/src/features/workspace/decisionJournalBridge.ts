// Decisions made in Information Intake's Decision Support land in the Decision Journal, so there is
// one place to review predictions against outcomes. One journal entry per Noesis decision, updated
// when the decision is revised; outcomes and review history recorded in the journal are kept.
import type { PluginStateClient, StateJson } from '../../services/pluginStateClient';
import type { LifeCollectionData, LifeRecord } from './lifeStore';
import { newLearningRecord } from './learningTools';
import { emptyDecisions, validateDecisions } from './workspaceTools/decisions';
import { object, request } from './workspaceTools/shared';

export interface NoesisDecisionSummary {
  decision_id: string;
  revision: number;
  content: {
    decision_context: { question: string; stakes: string; required_confidence: string; stop_condition: string; uncertainty: string; deadline_at_ms: number | null };
    options: { id: string; description: string }[];
    assumptions: string[];
    selected_action: string;
    rationale: string;
    review_conditions: string[];
  };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Insert or update the journal entry that mirrors a Noesis decision. */
export function upsertJournalEntry(journal: LifeCollectionData, decision: NoesisDecisionSummary): LifeCollectionData {
  const { content } = decision;
  const chosen = content.options.find((option) => option.id === content.selected_action);
  const others = content.options.filter((option) => option.id !== content.selected_action).map((option) => option.description);
  const confidence = /(\d{1,3})\s*%?/.exec(content.decision_context.required_confidence)?.[1] ?? '';
  const existing = journal.records.find((record) => record.values.noesisDecisionId === decision.decision_id);
  const base: LifeRecord = existing ?? newLearningRecord('Pending review', 'Decision Support');
  const next: LifeRecord = {
    ...base,
    title: content.decision_context.question,
    date: existing?.date ?? (content.decision_context.deadline_at_ms ? isoDay(content.decision_context.deadline_at_ms) : undefined),
    values: {
      ...base.values,
      choice: chosen?.description ?? content.selected_action,
      alternatives: others.join('\n'),
      evidence: content.rationale,
      assumptions: content.assumptions.join('\n'),
      expectedOutcome: content.review_conditions.join('\n') || `Revisit when: ${content.decision_context.stop_condition}`,
      confidence: Number(confidence) <= 100 ? confidence : '',
      noesisDecisionId: decision.decision_id,
      noesisRevision: String(decision.revision),
    },
  };
  return { ...journal, records: existing ? journal.records.map((record) => record.id === existing.id ? next : record) : [next, ...journal.records] };
}

/** Write the decision into the Decision Journal's plugin state. */
export async function saveDecisionToJournal(client: PluginStateClient, decision: NoesisDecisionSummary): Promise<void> {
  // Same record schema the journal view registers on first use.
  await request('/api/workspaces/personal/plugin-state-schemas/decision-journal/workspace-tool/1',
    { type: 'object', required: ['version', 'data'], additionalProperties: false,
      properties: { version: { type: 'integer', enum: [1] }, data: { type: 'object' } } }, 'PUT');
  await client.refreshAll();
  const entry = client.get('records');
  const journal = entry && !entry.deleted ? validateDecisions(object(entry.value).data) : emptyDecisions;
  const next = validateDecisions(upsertJournalEntry(journal, decision));
  await client.set('records', { version: 1, data: JSON.parse(JSON.stringify(next)) as StateJson }, 'workspace-tool', 1);
}
