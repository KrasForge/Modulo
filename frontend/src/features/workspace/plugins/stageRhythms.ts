// Planner rhythms for the stages with a fixed cadence: a recurring reminder in a day block.
import { newLifeId, type LifeRecord } from '../lifeStore';
import type { DayBlockId } from '../dayBlocks';

export interface StageRhythm { stage: string; title: string; recurrence: 'Daily' | 'Weekly' | 'Monthly'; blockId: DayBlockId; view: string; firstDate: (today: Date) => Date }

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const STAGE_RHYTHMS: StageRhythm[] = [
  { stage: 'Awareness', title: 'Awareness: process feeds (15 min)', recurrence: 'Daily', blockId: 'morning-prime', view: 'daily-briefing', firstDate: (today) => today },
  { stage: 'Exploration', title: 'Exploration session (1–2 h)', recurrence: 'Weekly', blockId: 'early-evening', view: 'information-intake',
    firstDate: (today) => { const date = new Date(today); date.setDate(date.getDate() + ((6 - date.getDay() + 7) % 7)); return date; } },
  { stage: 'Maintenance', title: 'Maintenance run (30–60 min)', recurrence: 'Monthly', blockId: 'ops-people', view: 'workspace-health',
    firstDate: (today) => today.getDate() === 1 ? today : new Date(today.getFullYear(), today.getMonth() + 1, 1) },
];

/** The reminder that puts a stage's rhythm into the Planner. */
export function rhythmReminder(rhythm: StageRhythm, today: Date): LifeRecord {
  return { id: newLifeId('record'), title: rhythm.title, status: 'Scheduled', category: 'Task', date: iso(rhythm.firstDate(today)), recurrence: rhythm.recurrence,
    blockId: rhythm.blockId, favorite: false, tags: ['knowledge-rhythm'], checklist: [], log: [],
    values: { message: rhythm.title, channel: 'In app', linkedPlugin: rhythm.view, stage: rhythm.stage } };
}

export const hasRhythm = (records: LifeRecord[], rhythm: StageRhythm) =>
  records.some((record) => record.values.stage === rhythm.stage && record.tags.includes('knowledge-rhythm') && !['Done', 'Dismissed'].includes(record.status));
