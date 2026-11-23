// Decisions whose review date has come go to Iteration ("Review the outcome"), once per decision.
import { useEffect } from 'react';
import { useOptionalPlugins } from './plugins/PluginProvider';
import { useToolStore } from './workspaceTools/shared';
import { emptyDecisions, validateDecisions } from './workspaceTools/decisions';
import { decisionIsDue } from './learningTools';
import { useHandoffs } from './useHandoffs';
import { useTripwireSync } from './workspaceTools/useTripwireSync';

export function DecisionReviewDue() {
  const plugins = useOptionalPlugins();
  if (!plugins?.isEnabled('decision-journal')) return null;
  return <ReviewDue />;
}

function ReviewDue() {
  const store = useToolStore('decision-journal', emptyDecisions, validateDecisions);
  const flow = useHandoffs();
  // Trip assumption tripwires whose condition is met; a tripped decision is due right away.
  useTripwireSync(store.value.records, store.ready, (updates) => void store.save((previous) => ({ ...previous, records: previous.records.map((record) => updates.has(record.id) ? { ...record, values: { ...record.values, ...updates.get(record.id) } } : record) })).catch(() => undefined));
  const refs = new Set(flow.handoffs.map((handoff) => handoff.ref));
  const due = flow.ready && store.ready ? store.value.records.filter((record) => decisionIsDue(record) && !refs.has(`decision-review:${record.id}`)) : [];
  const key = due.map((record) => record.id).join('|');
  useEffect(() => {
    for (const record of due.slice(0, 20)) {
      void flow.add({ from: 'Decision Support', to: 'Iteration', kind: 'decision', title: `${record.values.tripped === 'yes' ? 'Tripwire tripped' : 'Review'}: ${record.title}`.slice(0, 500), ref: `decision-review:${record.id}`, origin: 'review date',
        note: [record.values.choice && `Decision: ${record.values.choice}`, record.values.expectedOutcome && `Expected: ${record.values.expectedOutcome}`, record.values.confidence && `Confidence: ${record.values.confidence}%`].filter(Boolean).join('\n').slice(0, 4000) }).catch(() => undefined);
    }
    // Hand each due decision over once; flow.add changes identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
