// The Planner journal entry model: plugin id and new entries (kept apart from the view for React fast refresh).
import { JOURNAL_CONFIG } from './lifeConfigs';
import { newLifeId, type LifeRecord } from './lifeStore';
import { REVIEW_CHECKLIST } from './para';

export type EntryKind = 'Daily' | 'Weekly';

export const JOURNAL_PLUGIN_ID = JOURNAL_CONFIG.id;

export function newJournalEntry(date: string, kind: EntryKind, signals: string[] = []): LifeRecord {
  return {
    id: newLifeId('record'),
    title: kind === 'Weekly' ? `Weekly review ${date}` : `Journal ${date}`,
    status: 'Draft', category: kind, date, recurrence: 'Once', favorite: false, tags: [], values: {}, log: [],
    checklist: kind === 'Weekly' ? REVIEW_CHECKLIST.map((title) => ({ id: newLifeId('check'), title, done: false })) : [],
    ...(kind === 'Weekly' && signals.length ? { notes: `Signals when the review started:\n${signals.map((signal) => `- ${signal}`).join('\n')}` } : {}),
  };
}
