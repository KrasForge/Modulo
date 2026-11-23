export type DayBlockId = 'sleep' | 'morning-prime' | 'deep-work-a' | 'deep-work-b' | 'reset' | 'ops-people' | 'early-evening' | 'wind-down';

export interface DayBlockDefinition {
  id: DayBlockId;
  label: string;
  start: string;
  end: string;
  taskTypes: string;
  color: 'gray' | 'orange' | 'blue' | 'green' | 'purple' | 'yellow' | 'pink';
}

/** Mirrors the Block select and latest Day Blocks SOP in the Notion system. */
export const DAY_BLOCKS: DayBlockDefinition[] = [
  { id: 'sleep', label: 'Block 1: Sleep', start: '23:00', end: '06:15', taskTypes: 'Sleep and recovery', color: 'gray' },
  { id: 'morning-prime', label: 'Block 2: Morning Prime', start: '06:15', end: '08:45', taskTypes: 'Gym, transition, breakfast, and today’s deliverable', color: 'orange' },
  { id: 'deep-work-a', label: 'Block 3: Deep Work A', start: '08:45', end: '11:45', taskTypes: 'Priority A shipping; hardest work first', color: 'blue' },
  { id: 'deep-work-b', label: 'Block 4: Deep Work B', start: '11:45', end: '13:45', taskTypes: 'Continuation, integration, tests, and polish', color: 'blue' },
  { id: 'reset', label: 'Block 5: Reset', start: '13:45', end: '14:30', taskTypes: 'Lunch, walk, and mental reset', color: 'green' },
  { id: 'ops-people', label: 'Block 6: Ops & People', start: '14:30', end: '16:30', taskTypes: 'Meetings, reviews, coordination, and essential admin', color: 'purple' },
  { id: 'early-evening', label: 'Block 7: Early Evening', start: '16:30', end: '20:30', taskTypes: 'Deep Work C, logistics, recovery, or light social', color: 'yellow' },
  { id: 'wind-down', label: 'Block 8: Wind-down', start: '20:30', end: '23:00', taskTypes: 'Shutdown, tomorrow prep, reading, and sleep hygiene', color: 'pink' },
];

/** `link` is the PARA task marker of a synced item (see dayNoteTasks.ts); `text` never contains it. */
export interface DayBlockItem { text: string; done: boolean; link?: string; }

/** Trailing `<!-- task:<id> open|done -->` marker that links a day-note checkbox to a PARA task. */
export const TASK_MARKER_RE = /\s*<!--\s*task:([A-Za-z0-9_-]+)\s+(open|done)\s*-->\s*$/;
export function splitTaskMarker(text: string): { text: string; link?: string } {
  const match = TASK_MARKER_RE.exec(text);
  return match ? { text: text.slice(0, match.index).trim(), link: `task:${match[1]} ${match[2]}` } : { text: text.trim() };
}
export const withTaskMarker = (text: string, link?: string): string => link ? `${text} <!-- ${link} -->` : text;
export type DayBlockPlan = Record<DayBlockId, DayBlockItem[]>;
/** Per-day block times ("HH:MM"); a block without an entry uses its default from DAY_BLOCKS. */
export type DayBlockTimes = Partial<Record<DayBlockId, { start: string; end: string }>>;

/** "Morning Prime" from "Block 2: Morning Prime". */
export function dayBlockName(block: DayBlockDefinition): string {
  return block.label.replace(/^Block\s+\d+:\s*/, '');
}

/** Labels written before the colon form ("Block 2 — Morning Prime") are still recognized. */
function labelMatches(text: string, block: DayBlockDefinition): boolean {
  const normalized = text.replace(/^(Block\s+\d+)\s*[—–-]\s*/i, '$1: ').trim().toLowerCase();
  return normalized.startsWith(block.label.toLowerCase());
}

export function emptyDayBlockPlan(): DayBlockPlan {
  return {
    sleep: [],
    'morning-prime': [],
    'deep-work-a': [],
    'deep-work-b': [],
    reset: [],
    'ops-people': [],
    'early-evening': [],
    'wind-down': [],
  };
}

export function dayBlockIdFromLabel(value: string): DayBlockId | undefined {
  const normalized = value.trim().toLowerCase();
  return DAY_BLOCKS.find((block) => labelMatches(value, block) || normalized.includes(block.id.replace(/-/g, ' ')))?.id;
}

export const HEADING = /^###\s+(.+?)(?:\s+\((\d{2}:\d{2})\s*[–—-]\s*(\d{2}:\d{2})\))?\s*$/;

/** The block a `### Block N: Name (hh:mm–hh:mm)` heading names; undefined when the line is not one. */
export function dayBlockOfHeading(line: string): DayBlockId | undefined {
  const heading = HEADING.exec(line.trim());
  return heading ? DAY_BLOCKS.find((block) => labelMatches(heading[1], block))?.id : undefined;
}

export function dayBlockPlanOf(body: string): DayBlockPlan {
  const plan = emptyDayBlockPlan(); let inSection = false; let current: DayBlockId | undefined;
  for (const line of body.split('\n')) {
    if (/^##\s+day blocks\s*$/i.test(line.trim())) { inSection = true; current = undefined; continue; }
    if (inSection && /^##\s+/.test(line.trim())) break;
    if (!inSection) continue;
    const heading = HEADING.exec(line.trim());
    if (heading) { current = DAY_BLOCKS.find((block) => labelMatches(heading[1], block))?.id; continue; }
    const item = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line);
    if (current && item) { const { text, link } = splitTaskMarker(item[2]); plan[current].push({ text, done: item[1].toLowerCase() === 'x', ...(link ? { link } : {}) }); }
  }
  return plan;
}

/** Times written in the day's block headings, only where they differ from the defaults. */
export function dayBlockTimesOf(body: string): DayBlockTimes {
  const times: DayBlockTimes = {}; let inSection = false;
  for (const line of body.split('\n')) {
    if (/^##\s+day blocks\s*$/i.test(line.trim())) { inSection = true; continue; }
    if (inSection && /^##\s+/.test(line.trim())) break;
    if (!inSection) continue;
    const heading = HEADING.exec(line.trim());
    if (!heading || !heading[2]) continue;
    const block = DAY_BLOCKS.find((candidate) => labelMatches(heading[1], candidate));
    if (block && (heading[2] !== block.start || heading[3] !== block.end)) times[block.id] = { start: heading[2], end: heading[3] };
  }
  return times;
}

/** The times that apply on a day: its own where set, the defaults otherwise. */
export function effectiveDayBlockTimes(times: DayBlockTimes = {}): Record<DayBlockId, { start: string; end: string }> {
  return Object.fromEntries(DAY_BLOCKS.map((block) => [block.id, times[block.id] ?? { start: block.start, end: block.end }])) as Record<DayBlockId, { start: string; end: string }>;
}

export function dayBlocksMarkdown(plan: DayBlockPlan = emptyDayBlockPlan(), times: DayBlockTimes = {}): string {
  const effective = effectiveDayBlockTimes(times);
  const sections = DAY_BLOCKS.map((block) => {
    const items = plan[block.id].map((item) => `- [${item.done ? 'x' : ' '}] ${withTaskMarker(item.text, item.link)}`).join('\n');
    return `### ${block.label} (${effective[block.id].start}–${effective[block.id].end})\n_${block.taskTypes}_\n${items}`.trimEnd();
  });
  return `## Day blocks\n\n${sections.join('\n\n')}\n`;
}

/**
 * Writes the plan (and optionally new per-day times) back into the day's note. Times already in the
 * note are kept unless {@code times} replaces them, so editing an item never resets a block's time.
 */
export function replaceDayBlockPlan(body: string, plan: DayBlockPlan, times?: DayBlockTimes): string {
  const effectiveTimes = times ?? dayBlockTimesOf(body);
  const lines = body.split('\n'); const start = lines.findIndex((line) => /^##\s+day blocks\s*$/i.test(line.trim()));
  if (start >= 0) {
    let end = lines.findIndex((line, index) => index > start && /^##\s+/.test(line.trim()));
    if (end < 0) end = lines.length;
    return [...lines.slice(0, start), dayBlocksMarkdown(plan, effectiveTimes).trimEnd(), '', ...lines.slice(end)].join('\n');
  }
  const notes = lines.findIndex((line) => /^##\s+notes\s*$/i.test(line.trim()));
  const insertion = [dayBlocksMarkdown(plan, effectiveTimes).trimEnd(), ''];
  return notes >= 0 ? [...lines.slice(0, notes), ...insertion, ...lines.slice(notes)].join('\n') : `${body.trimEnd()}\n\n${dayBlocksMarkdown(plan, effectiveTimes)}`;
}
