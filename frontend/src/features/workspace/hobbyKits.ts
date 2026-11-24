import type { LucideIcon } from 'lucide-react';
import {
  Aperture, AudioWaveform, BookOpen, Brain, Brush, Building2, Camera, ChefHat, CircuitBoard, Clapperboard, Cpu, Dices,
  FlaskConical, Footprints, Gamepad2, Grid3x3, Guitar, Joystick, Landmark, Languages, Leaf, Map as MapIcon, Mic, Music, Newspaper, NotebookPen,
  PenTool, Pickaxe, Piano, ScrollText, Server, ShieldAlert, Shirt, Sigma, Sparkles, Swords, TrendingUp, Users, Video, Dumbbell,
} from 'lucide-react';
import { randomId } from '../../lib/randomId';
import { addDays } from './planner';
import type { HOBBY_STACKS } from './hobbies';

/**
 * Hobby kits: one plugin per hobby lane. A kit declares what a session log
 * entry looks like for that hobby (lifts, rolls of film, tea sessions, Go
 * games…), which lists it keeps (repertoire, teas, spots…), which records
 * and tallies to show, and which existing tools it links to instead of
 * duplicating them. One engine renders every kit; each kit keeps its own
 * record (`hobby-kits/<kit id>`).
 */

export const HOBBY_KIT_NAMESPACE = 'hobby-kits';
export const HOBBY_KIT_SCHEMA = 'modulo.workspace.hobby-kit';

export type Stack = typeof HOBBY_STACKS[number];
export type KitFieldType = 'text' | 'textarea' | 'number' | 'select' | 'date' | 'duration' | 'rating' | 'url';
export interface KitField { key: string; label: string; type: KitFieldType; options?: readonly string[]; unit?: string; placeholder?: string; hint?: string; }
export interface KitCollection { key: string; label: string; singular: string; fields: KitField[]; /** Field shown as the row title. */ titleField: string; /** Select field used as a status badge and filter. */ statusField?: string; }

export type Period = 'week' | 'month' | 'year' | 'all';
export type MetricSpec =
  | { kind: 'sessions'; label: string; period: Period }
  | { kind: 'time'; label: string; period: Period }
  | { kind: 'streak'; label: string; unit: 'day' | 'week' }
  | { kind: 'sum'; label: string; field: string; period: Period; unit?: string }
  | { kind: 'best'; label: string; field: string; mode: 'max' | 'min'; unit?: string; format?: 'number' | 'pace' | 'duration' }
  | { kind: 'latest'; label: string; field: string }
  | { kind: 'tally'; label: string; field: string }
  | { kind: 'items'; label: string; collection: string; where?: { field: string; values: string[] } };
export interface RecordSpec { label: string; field: string; mode: 'max' | 'min'; groupBy: string; unit?: string; format?: 'number' | 'pace' | 'duration'; }
export interface KitLink { view: string; label: string; }

/** How a list is shown: rows, a board by status, cards, or progress toward a ready date. */
export type CollectionDisplay = 'list' | 'board' | 'cards' | 'batches';
/** Visuals drawn from the log. */
export type KitWidget =
  | { kind: 'heatmap'; label: string; by?: 'count' | 'minutes' }
  | { kind: 'trend'; label: string; field: string; mode: 'each' | 'weekly'; unit?: string; format?: 'number' | 'pace' | 'duration' | 'rank'; higherIsBetter?: boolean }
  | { kind: 'tally'; label: string; field: string }
  | { kind: 'winLoss'; label: string; field: string; win: string[]; loss: string[]; draw?: string[] }
  | { kind: 'records'; record: number }
  /** Groups whose latest value is worse than their best by more than `threshold` percent. */
  | { kind: 'regression'; label: string; field: string; groupBy: string; mode: 'min' | 'max'; threshold: number };
export interface KitPresentation {
  widgets: KitWidget[];
  /** Open on the hobby's main list (shelf-type hobbies) instead of its activity. */
  collectionFirst?: boolean;
  displays?: Record<string, CollectionDisplay>;
  /** Start and ready date fields for `batches` lists. */
  batchDates?: { start: string; end: string };
}

export interface HobbyKit {
  /** Plugin and view id. */
  id: string;
  /** Hobby Studio lane title this kit belongs to. */
  laneTitle: string;
  stack: Stack;
  /** Tab label. */
  title: string;
  icon: LucideIcon;
  description: string;
  log: { noun: string; fields: KitField[]; /** Ask for minutes spent (default true). */ minutes?: boolean };
  /** Extra numbers computed from a log entry, e.g. estimated 1RM or pace. */
  derive?: (values: Record<string, string>, minutes?: number) => Record<string, number>;
  collections?: KitCollection[];
  metrics: MetricSpec[];
  records?: RecordSpec[];
  links?: KitLink[];
  presentation?: KitPresentation;
}

// ── Field builders ─────────────────────────────────────────────────────────

const text = (key: string, label: string, placeholder?: string): KitField => ({ key, label, type: 'text', placeholder });
const area = (key: string, label: string, placeholder?: string): KitField => ({ key, label, type: 'textarea', placeholder });
const num = (key: string, label: string, unit?: string): KitField => ({ key, label, type: 'number', unit });
const pick = (key: string, label: string, options: readonly string[]): KitField => ({ key, label, type: 'select', options });
const day = (key: string, label: string): KitField => ({ key, label, type: 'date' });
const time = (key: string, label: string, hint = 'h:mm:ss or mm:ss'): KitField => ({ key, label, type: 'duration', hint });
const rating = (key = 'rating', label = 'Rating'): KitField => ({ key, label, type: 'rating' });
const link = (key = 'url', label = 'Link'): KitField => ({ key, label, type: 'url' });
const list = (key: string, label: string, singular: string, titleField: string, fields: KitField[], statusField?: string): KitCollection => ({ key, label, singular, titleField, fields, statusField });

const READING = list('readings', 'Reading list', 'reading', 'title', [text('title', 'Title'), text('author', 'Author'), pick('status', 'Status', ['To read', 'Reading', 'Done']), area('takeaway', 'Takeaway')], 'status');
const MILESTONES = list('milestones', 'Milestones', 'milestone', 'title', [text('title', 'Milestone'), text('project', 'Project'), pick('status', 'Status', ['Planned', 'In progress', 'Done']), day('target', 'Target date')], 'status');
const RESULT = pick('result', 'Result', ['Win', 'Loss', 'Draw']);
const STANDARD_METRICS = (noun = 'Sessions'): MetricSpec[] => [
  { kind: 'sessions', label: `${noun} this month`, period: 'month' },
  { kind: 'time', label: 'Time this month', period: 'month' },
  { kind: 'streak', label: 'Weekly streak', unit: 'week' },
];
const LANG_ACTIVITY = pick('activity', 'Activity', ['Reading', 'Listening', 'Speaking', 'Writing', 'Vocabulary', 'Film / TV', 'Class']);

/** Parse "h:mm:ss", "mm:ss" or plain minutes into seconds. */
export function parseDuration(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parts = value.trim().split(':').map(Number);
  if (parts.some((part) => !Number.isFinite(part) || part < 0)) return undefined;
  if (parts.length === 1) return parts[0] * 60;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}
export function formatSeconds(seconds: number): string {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${minutes}:${String(rest).padStart(2, '0')}`;
}
const number = (value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
};
/** Go ranks as numbers: 30k … 1k → −30 … −1, 1d … 9d → 1 … 9. */
export function rankValue(rank: string | undefined): number | undefined {
  const match = /^\s*(\d{1,2})\s*([kdp])/i.exec(rank ?? '');
  if (!match) return undefined;
  const value = Number(match[1]);
  return match[2].toLowerCase() === 'k' ? -value : value;
}
export const rankLabel = (value: number): string => value < 0 ? `${Math.round(-value)}k` : `${Math.max(1, Math.round(value))}d`;

/** Epley estimate of a one-rep max. */
export const estimatedOneRepMax = (weight: number, reps: number): number => reps <= 1 ? weight : Math.round(weight * (1 + reps / 30) * 10) / 10;

// ── The kits ───────────────────────────────────────────────────────────────

export const HOBBY_KITS: HobbyKit[] = [
  // 1. Deep-Tech & Systems
  { id: 'hobby-low-level', laneTitle: 'Low-level programming', stack: 'Deep-Tech & Systems', title: 'Low-level programming', icon: Cpu,
    description: 'C, C++17, Rust and assembly sessions, benchmarks, and milestones for Tessera and RADIAN/Courant.',
    log: { noun: 'Session', fields: [pick('language', 'Language', ['C', 'C++17', 'Rust', 'x86-64 asm', 'AArch64 asm']), text('project', 'Project', 'Tessera, Courant…'), text('worked', 'What I worked on'), text('benchmark', 'Benchmark or result', 'e.g. 1.8 µs per block')] },
    collections: [MILESTONES], metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Milestones done', collection: 'milestones', where: { field: 'status', values: ['Done'] } }] },
  { id: 'hobby-hardware-design', laneTitle: 'Hardware design: VHDL, FPGA & KiCad', stack: 'Deep-Tech & Systems', title: 'Hardware design', icon: CircuitBoard,
    description: 'FPGA designs and PCBs with their resource use, timing and status.',
    log: { noun: 'Session', fields: [pick('tool', 'Tool', ['VHDL / FPGA', 'KiCad', 'Simulation', 'Bring-up']), text('design', 'Design'), text('result', 'Result', 'timing met at 150 MHz, 62% LUTs…')] },
    collections: [list('designs', 'Designs', 'design', 'name', [text('name', 'Name'), pick('type', 'Type', ['FPGA', 'PCB', 'Module']), pick('status', 'Status', ['Idea', 'Design', 'Simulated', 'Fabricated', 'Working']), text('project', 'Project'), link()], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Working designs', collection: 'designs', where: { field: 'status', values: ['Working'] } }],
    links: [{ view: 'electronics-projects', label: 'Electronics projects' }, { view: 'electronics-parts', label: 'Parts' }] },
  { id: 'hobby-applied-math', laneTitle: 'Applied mathematics', stack: 'Deep-Tech & Systems', title: 'Applied mathematics', icon: Sigma,
    description: 'Derivations, numerics and Matlab work behind RADIAN/Courant and Charta.',
    log: { noun: 'Session', fields: [text('topic', 'Topic', 'Laplace, wave equation, CFL condition…'), pick('kind', 'Kind', ['Derivation', 'Proof', 'Simulation', 'Reading', 'Exercises']), text('result', 'Result')] },
    collections: [list('topics', 'Topics', 'topic', 'topic', [text('topic', 'Topic'), text('source', 'Source'), pick('status', 'Status', ['To learn', 'Learning', 'Solid']), area('notes', 'Key results')], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Topics solid', collection: 'topics', where: { field: 'status', values: ['Solid'] } }] },
  { id: 'hobby-security-research', laneTitle: 'Security research & AI tooling', stack: 'Deep-Tech & Systems', title: 'Security research', icon: ShieldAlert,
    description: 'Research sessions, findings and tools across audit-core, Praxis and Noesis.',
    log: { noun: 'Session', fields: [pick('area', 'Area', ['Smart-contract audit', 'Malware', 'Phishing', 'YARA', 'AI tooling / MCP', 'Sandboxing']), text('project', 'Project', 'audit-core, Praxis…'), text('outcome', 'Outcome')] },
    collections: [list('findings', 'Findings & tools', 'finding', 'title', [text('title', 'Title'), pick('type', 'Type', ['Finding', 'Rule set', 'Tool', 'Write-up']), pick('severity', 'Severity', ['Info', 'Low', 'Medium', 'High', 'Critical']), pick('status', 'Status', ['Draft', 'Confirmed', 'Reported', 'Published', 'Shipped']), link()], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Published or shipped', collection: 'findings', where: { field: 'status', values: ['Published', 'Shipped', 'Reported'] } }],
    links: [{ view: 'audit-core-findings', label: 'Audit findings' }, { view: 'cti-dashboard', label: 'Threat intelligence' }, { view: 'praxis-tasks', label: 'Praxis tasks' }] },
  { id: 'hobby-full-stack', laneTitle: 'Full-stack & homelab', stack: 'Deep-Tech & Systems', title: 'Full-stack & homelab', icon: Server,
    description: 'Build sessions and shipped features across Modulo and the homelab.',
    log: { noun: 'Build session', fields: [pick('stack', 'Stack', ['Java / Spring Boot', 'React / TypeScript', 'Go', 'C#', 'PHP', 'DuckDB', 'FastAPI', 'Homelab / Docker']), text('project', 'Project', 'Modulo…'), text('shipped', 'Shipped or learned')] },
    collections: [MILESTONES], metrics: [...STANDARD_METRICS('Build sessions'), { kind: 'tally', label: 'By stack', field: 'stack' }],
    links: [{ view: 'homelab-assets', label: 'Homelab assets' }, { view: 'homelab-operations', label: 'Homelab operations' }] },
  // 2. Audio & Music
  { id: 'hobby-jazz-piano', laneTitle: 'Jazz piano', stack: 'Audio & Music', title: 'Jazz piano', icon: Piano,
    description: 'Practice log and a repertoire of standards with key, form and readiness.',
    log: { noun: 'Practice', fields: [text('standard', 'Standard'), pick('focus', 'Focus', ['Voicings', 'Comping', 'Improvisation', 'Head / melody', 'Scales', 'Transcription', 'Sight-reading']), num('tempo', 'Tempo', 'bpm')] },
    collections: [list('repertoire', 'Repertoire', 'standard', 'title', [text('title', 'Standard'), text('key', 'Key'), text('form', 'Form', 'AABA 32'), pick('status', 'Status', ['Learning', 'Playable', 'Gig-ready'])], 'status')],
    metrics: [...STANDARD_METRICS('Practice sessions'), { kind: 'items', label: 'Gig-ready standards', collection: 'repertoire', where: { field: 'status', values: ['Gig-ready'] } }],
    records: [{ label: 'Fastest tempo per standard', field: 'tempo', mode: 'max', groupBy: 'standard', unit: 'bpm' }],
    links: [{ view: 'music-practice', label: 'Music practice' }] },
  { id: 'hobby-guitar', laneTitle: 'Guitar', stack: 'Audio & Music', title: 'Guitar', icon: Guitar,
    description: 'Practice log and songs you are learning.',
    log: { noun: 'Practice', fields: [text('song', 'Song or exercise'), pick('focus', 'Focus', ['Technique', 'Riffs', 'Chords', 'Soloing', 'Rhythm', 'Song']), num('tempo', 'Tempo', 'bpm')] },
    collections: [list('songs', 'Songs', 'song', 'title', [text('title', 'Song'), text('artist', 'Artist'), text('tuning', 'Tuning'), pick('status', 'Status', ['Learning', 'Playable', 'Nailed'])], 'status')],
    metrics: [...STANDARD_METRICS('Practice sessions'), { kind: 'items', label: 'Songs nailed', collection: 'songs', where: { field: 'status', values: ['Nailed'] } }],
    records: [{ label: 'Fastest clean tempo', field: 'tempo', mode: 'max', groupBy: 'song', unit: 'bpm' }],
    links: [{ view: 'music-practice', label: 'Music practice' }] },
  { id: 'hobby-rock-bands', laneTitle: 'Rock bands', stack: 'Audio & Music', title: 'Rock bands', icon: Users,
    description: 'Rehearsals, gigs and the set list.',
    log: { noun: 'Rehearsal or gig', fields: [pick('type', 'Type', ['Rehearsal', 'Gig', 'Recording']), text('band', 'Band'), text('venue', 'Venue'), rating('tightness', 'How tight')] },
    collections: [list('setlist', 'Set list', 'song', 'title', [text('title', 'Song'), text('key', 'Key'), pick('status', 'Status', ['New', 'Rehearsing', 'Ready'])], 'status'), list('gigs', 'Upcoming gigs', 'gig', 'venue', [text('venue', 'Venue'), day('date', 'Date'), text('band', 'Band'), pick('status', 'Status', ['Booked', 'Played', 'Cancelled'])], 'status')],
    metrics: [...STANDARD_METRICS('Rehearsals & gigs'), { kind: 'tally', label: 'By type', field: 'type' }] },
  { id: 'hobby-music-theory', laneTitle: 'Music theory', stack: 'Audio & Music', title: 'Music theory', icon: Music,
    description: 'Concepts studied and analysed in real pieces.',
    log: { noun: 'Study session', fields: [text('concept', 'Concept', 'tritone substitution, modal interchange…'), text('piece', 'Analysed in')] },
    collections: [list('concepts', 'Concepts', 'concept', 'concept', [text('concept', 'Concept'), pick('status', 'Status', ['To learn', 'Learning', 'Can use it']), area('example', 'Example')], 'status')],
    metrics: [...STANDARD_METRICS('Study sessions'), { kind: 'items', label: 'Concepts I can use', collection: 'concepts', where: { field: 'status', values: ['Can use it'] } }] },
  { id: 'hobby-production', laneTitle: 'Music production (hip-hop & rock)', stack: 'Audio & Music', title: 'Music production', icon: AudioWaveform,
    description: 'Studio sessions; tracks and samples live in the Track Lab.',
    log: { noun: 'Studio session', fields: [text('track', 'Track'), pick('stage', 'Stage', ['Sampling', 'Beat', 'Arrangement', 'Recording', 'Mixing', 'Mastering']), pick('genre', 'Genre', ['Hip-hop', 'Rock', 'Other'])] },
    metrics: [...STANDARD_METRICS('Studio sessions'), { kind: 'tally', label: 'By stage', field: 'stage' }],
    links: [{ view: 'music-track-lab', label: 'Track Lab' }, { view: 'music-library', label: 'Studio library' }] },
  { id: 'hobby-audio-dsp', laneTitle: 'Audio DSP & synthesis tech', stack: 'Audio & Music', title: 'Audio DSP & synthesis', icon: AudioWaveform,
    description: 'Benchmarks for Tessera DSP kernels and RADIAN/Courant synthesis: cycles, latency and CPU load per board and commit, with regressions flagged.',
    log: { noun: 'Benchmark run', minutes: false, fields: [pick('project', 'Project', ['Tessera', 'RADIAN/Courant', 'Other']), text('kernel', 'Kernel', 'biquad ×8, FDTD step…'), text('board', 'Board / target', 'STM32H7, Daisy Seed, Arty A7…'), text('commit', 'Commit'), num('blockSize', 'Block size', 'samples'), num('sampleRate', 'Sample rate', 'Hz'), num('cycles', 'Cycles per block'), num('latency', 'Latency', 'µs'), num('cpu', 'CPU load', '%')] },
    derive: (values): Record<string, number> => {
      const cycles = number(values.cycles);
      const block = number(values.blockSize);
      return cycles !== undefined && block ? { cyclesPerSample: Math.round((cycles / block) * 10) / 10 } : {};
    },
    collections: [MILESTONES],
    metrics: [{ kind: 'sessions', label: 'Runs this month', period: 'month' }, { kind: 'best', label: 'Fewest cycles per sample', field: 'cyclesPerSample', mode: 'min' }, { kind: 'latest', label: 'Latest CPU load', field: 'cpu' }, { kind: 'tally', label: 'By project', field: 'project' }],
    records: [{ label: 'Best cycles per block by kernel', field: 'cycles', mode: 'min', groupBy: 'kernel' }],
    links: [{ view: 'electronics-fpga', label: 'FPGA builds' }, { view: 'electronics-lab', label: 'Build & Test' }, { view: 'music-track-lab', label: 'Track Lab' }] },
  // 3. Visual, Design & Lifestyle
  { id: 'hobby-drawing', laneTitle: 'Drawing & painting', stack: 'Visual, Design & Lifestyle', title: 'Drawing & painting', icon: Brush,
    description: 'Sketchbook sessions, finished pieces and prompts.',
    log: { noun: 'Session', fields: [pick('medium', 'Medium', ['Pencil', 'Ink', 'Watercolour', 'Gouache', 'Acrylic', 'Oil', 'Digital']), text('subject', 'Subject'), rating()] },
    collections: [list('pieces', 'Pieces', 'piece', 'title', [text('title', 'Title'), text('medium', 'Medium'), pick('status', 'Status', ['Sketch', 'In progress', 'Finished']), link()], 'status'), list('prompts', 'Prompts', 'prompt', 'prompt', [text('prompt', 'Prompt'), pick('status', 'Status', ['Open', 'Done'])], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Finished pieces', collection: 'pieces', where: { field: 'status', values: ['Finished'] } }] },
  { id: 'hobby-design', laneTitle: 'UI/UX & graphic design', stack: 'Visual, Design & Lifestyle', title: 'UI/UX & graphic design', icon: PenTool,
    description: 'Design sessions and a portfolio of interfaces, posters and identities.',
    log: { noun: 'Session', fields: [pick('kind', 'Kind', ['UI', 'UX research', 'Graphic', 'Typography', 'Identity']), text('project', 'Project')] },
    collections: [list('designs', 'Designs', 'design', 'title', [text('title', 'Title'), pick('kind', 'Kind', ['UI', 'Poster', 'Identity', 'Illustration']), pick('status', 'Status', ['Idea', 'Draft', 'Done', 'Shipped']), link()], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Shipped', collection: 'designs', where: { field: 'status', values: ['Done', 'Shipped'] } }] },
  { id: 'hobby-cooking', laneTitle: 'Cooking', stack: 'Visual, Design & Lifestyle', title: 'Cooking', icon: ChefHat,
    description: 'Dishes cooked and techniques to try; meal plans and recipes live in Meals.',
    log: { noun: 'Dish', fields: [text('dish', 'Dish'), text('technique', 'Technique'), rating()] },
    collections: [list('totry', 'To try', 'dish', 'dish', [text('dish', 'Dish or technique'), text('source', 'Source'), pick('status', 'Status', ['To try', 'Tried', 'Keeper'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Dishes this month', period: 'month' }, { kind: 'items', label: 'Keepers', collection: 'totry', where: { field: 'status', values: ['Keeper'] } }],
    links: [{ view: 'meal-planner', label: 'Meals' }] },
  { id: 'hobby-alt-fashion', laneTitle: 'Alt fashion', stack: 'Visual, Design & Lifestyle', title: 'Alt fashion', icon: Shirt,
    description: 'Outfit experiments; your clothes live in Wardrobe.',
    log: { noun: 'Outfit experiment', fields: [text('look', 'Look'), text('pieces', 'Key pieces'), rating('felt', 'How it felt')], minutes: false },
    collections: [list('wishlist', 'Style ideas', 'idea', 'idea', [text('idea', 'Idea'), link('ref', 'Reference'), pick('status', 'Status', ['Idea', 'Tried', 'Adopted'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Experiments this month', period: 'month' }, { kind: 'items', label: 'Adopted ideas', collection: 'wishlist', where: { field: 'status', values: ['Adopted'] } }],
    links: [{ view: 'wardrobe-closet', label: 'Wardrobe' }, { view: 'style-studio', label: 'Style Studio' }] },
  { id: 'hobby-art-appreciation', laneTitle: 'Art appreciation', stack: 'Visual, Design & Lifestyle', title: 'Art appreciation', icon: Landmark,
    description: 'Exhibitions to see and visit notes.',
    log: { noun: 'Visit', fields: [text('exhibition', 'Exhibition'), text('venue', 'Venue'), rating(), area('impression', 'Impression')] },
    collections: [list('exhibitions', 'To see', 'exhibition', 'title', [text('title', 'Exhibition'), text('venue', 'Venue'), day('until', 'Until'), pick('status', 'Status', ['Want to see', 'Seen'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Visits this year', period: 'year' }, { kind: 'items', label: 'Still to see', collection: 'exhibitions', where: { field: 'status', values: ['Want to see'] } }] },
  { id: 'hobby-charta', laneTitle: 'Charta: sketches to 3D worlds', stack: 'Visual, Design & Lifestyle', title: 'Charta', icon: MapIcon,
    description: 'Pipeline runs from sketches and floor plans to 3D worlds.',
    log: { noun: 'Run', fields: [text('source', 'Sketch or plan'), pick('stage', 'Stage', ['Scan', 'Vectorise', 'Reconstruct', 'Render', 'Explore']), text('result', 'Result')] },
    collections: [MILESTONES, list('worlds', 'Worlds', 'world', 'name', [text('name', 'World'), text('source', 'From sketch'), pick('status', 'Status', ['Planned', 'Generated', 'Polished']), link()], 'status')],
    metrics: [...STANDARD_METRICS('Runs'), { kind: 'items', label: 'Worlds generated', collection: 'worlds', where: { field: 'status', values: ['Generated', 'Polished'] } }] },
  // 4. Physical & Exploration
  { id: 'hobby-weightlifting', laneTitle: 'Weightlifting', stack: 'Physical & Exploration', title: 'Weightlifting', icon: Dumbbell,
    description: 'Top sets per lift with estimated 1RM and your 5RM records.',
    log: { noun: 'Top set', fields: [pick('lift', 'Lift', ['Trap bar deadlift', 'Leg press', 'Row', 'Lat pulldown', 'DB bench press', 'DB shoulder press', 'Squat', 'Bench press', 'Other']), num('weight', 'Weight', 'kg'), num('reps', 'Reps'), num('sets', 'Sets'), num('rpe', 'RPE')], minutes: false },
    derive: (values): Record<string, number> => {
      const weight = number(values.weight);
      const reps = number(values.reps);
      return weight !== undefined && reps !== undefined && reps > 0 ? { e1rm: estimatedOneRepMax(weight, reps), fiveRm: reps >= 5 ? weight : NaN } : {};
    },
    metrics: [{ kind: 'sessions', label: 'Top sets this month', period: 'month' }, { kind: 'streak', label: 'Weekly streak', unit: 'week' }, { kind: 'sum', label: 'Sets this week', field: 'sets', period: 'week' }],
    records: [{ label: '5RM (heaviest set of 5+)', field: 'fiveRm', mode: 'max', groupBy: 'lift', unit: 'kg' }, { label: 'Estimated 1RM', field: 'e1rm', mode: 'max', groupBy: 'lift', unit: 'kg' }],
    links: [{ view: 'workout-planner', label: 'Workout planner' }] },
  { id: 'hobby-running', laneTitle: 'Running: 10k & half-marathon', stack: 'Physical & Exploration', title: 'Running', icon: Footprints,
    description: 'Runs with distance, time and pace; races and personal bests.',
    log: { noun: 'Run', fields: [pick('type', 'Type', ['Easy', 'Long', 'Tempo', 'Intervals', 'Race']), num('distance', 'Distance', 'km'), time('time', 'Time'), num('hr', 'Avg heart rate', 'bpm')], minutes: false },
    derive: (values): Record<string, number> => {
      const distance = number(values.distance);
      const seconds = parseDuration(values.time);
      if (!distance || !seconds) return {};
      return { pace: seconds / distance, ...(distance >= 10 ? { pace10k: seconds / distance } : {}), ...(distance >= 21.0975 ? { pace21k: seconds / distance } : {}) };
    },
    collections: [list('races', 'Races', 'race', 'name', [text('name', 'Race'), day('date', 'Date'), pick('distance', 'Distance', ['5k', '10k', 'Half marathon', 'Marathon', 'Other']), text('goal', 'Goal time'), text('result', 'Result'), pick('status', 'Status', ['Planned', 'Registered', 'Done'])], 'status')],
    metrics: [{ kind: 'sum', label: 'Kilometres this week', field: 'distance', period: 'week', unit: 'km' }, { kind: 'sum', label: 'Kilometres this month', field: 'distance', period: 'month', unit: 'km' }, { kind: 'best', label: 'Best pace over 10k+', field: 'pace10k', mode: 'min', format: 'pace' }, { kind: 'best', label: 'Longest run', field: 'distance', mode: 'max', unit: 'km' }],
    records: [{ label: 'Best pace by run type', field: 'pace', mode: 'min', groupBy: 'type', format: 'pace' }],
    links: [{ view: 'workout-planner', label: 'Workout planner' }] },
  { id: 'hobby-urbex', laneTitle: 'Urbex', stack: 'Physical & Exploration', title: 'Urbex', icon: Building2,
    description: 'Spots (coordinates stay private), safety checks and expeditions.',
    log: { noun: 'Expedition', fields: [text('spot', 'Spot'), text('companions', 'With'), pick('camera', 'Camera', ['Film', 'Digital', 'Phone', 'None']), area('notes', 'Field notes')] },
    collections: [list('spots', 'Spots', 'spot', 'name', [text('name', 'Spot'), text('area', 'Area'), text('coordinates', 'Coordinates (private)'), area('access', 'Access & hazards'), pick('status', 'Status', ['Scouting', 'Want to go', 'Visited', 'Demolished / closed'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Expeditions this year', period: 'year' }, { kind: 'items', label: 'Spots visited', collection: 'spots', where: { field: 'status', values: ['Visited'] } }, { kind: 'items', label: 'On the list', collection: 'spots', where: { field: 'status', values: ['Want to go', 'Scouting'] } }],
    links: [{ view: 'hobby-film-photography', label: 'Film photography' }] },
  // 5. Humanities & Rhetoric
  { id: 'hobby-psychoanalysis', laneTitle: 'Psychoanalysis', stack: 'Humanities & Rhetoric', title: 'Psychoanalysis', icon: Brain,
    description: 'Reading sessions and a reading list from Freud onward.',
    log: { noun: 'Reading session', fields: [text('text', 'Text'), num('pages', 'Pages'), area('note', 'Key idea')] },
    collections: [READING], metrics: [...STANDARD_METRICS('Reading sessions'), { kind: 'sum', label: 'Pages this month', field: 'pages', period: 'month' }, { kind: 'items', label: 'Texts finished', collection: 'readings', where: { field: 'status', values: ['Done'] } }],
    links: [{ view: 'reading-annotations', label: 'Reading annotations' }] },
  { id: 'hobby-critical-theory', laneTitle: 'Critical theory & philosophy', stack: 'Humanities & Rhetoric', title: 'Critical theory & philosophy', icon: ScrollText,
    description: 'Marx, Nietzsche and critical theory: reading sessions and a reading list.',
    log: { noun: 'Reading session', fields: [text('text', 'Text'), num('pages', 'Pages'), area('note', 'Key idea')] },
    collections: [READING], metrics: [...STANDARD_METRICS('Reading sessions'), { kind: 'sum', label: 'Pages this month', field: 'pages', period: 'month' }, { kind: 'items', label: 'Texts finished', collection: 'readings', where: { field: 'status', values: ['Done'] } }],
    links: [{ view: 'reading-annotations', label: 'Reading annotations' }] },
  { id: 'hobby-social-science', laneTitle: 'Psychology, politics & economics', stack: 'Humanities & Rhetoric', title: 'Psychology, politics & economics', icon: TrendingUp,
    description: 'Books and papers on minds, power and markets.',
    log: { noun: 'Reading session', fields: [pick('field', 'Field', ['Psychology', 'Politics', 'Economics']), text('text', 'Text'), num('pages', 'Pages'), area('note', 'Key idea')] },
    collections: [READING], metrics: [...STANDARD_METRICS('Reading sessions'), { kind: 'tally', label: 'By field', field: 'field' }],
    links: [{ view: 'reading-annotations', label: 'Reading annotations' }] },
  { id: 'hobby-debating', laneTitle: 'Competitive debating', stack: 'Humanities & Rhetoric', title: 'Debating', icon: Mic,
    description: 'Rounds with motion, side, result and speaker points; a motion bank for prep.',
    log: { noun: 'Round', fields: [text('motion', 'Motion'), pick('position', 'Position', ['OG', 'OO', 'CG', 'CO', 'Gov', 'Opp']), pick('result', 'Result', ['1st', '2nd', '3rd', '4th', 'Win', 'Loss']), num('speaks', 'Speaker points'), text('event', 'Club night or tournament'), area('feedback', 'Feedback')] },
    collections: [list('motions', 'Motion bank', 'motion', 'motion', [text('motion', 'Motion'), pick('area', 'Area', ['Politics', 'Economics', 'Philosophy', 'Social', 'International', 'Tech']), area('prop', 'For'), area('opp', 'Against'), pick('status', 'Status', ['To prep', 'Prepped', 'Debated'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Rounds this month', period: 'month' }, { kind: 'tally', label: 'Results', field: 'result' }, { kind: 'best', label: 'Best speaker points', field: 'speaks', mode: 'max' }, { kind: 'items', label: 'Motions prepped', collection: 'motions', where: { field: 'status', values: ['Prepped', 'Debated'] } }] },
  // 6. Language
  { id: 'hobby-native-languages', laneTitle: 'German, Russian & English', stack: 'Language', title: 'German, Russian & English', icon: Languages,
    description: 'Keep three fluent languages in active use.',
    log: { noun: 'Session', fields: [pick('language', 'Language', ['German', 'Russian', 'English']), LANG_ACTIVITY, text('material', 'Material')] },
    metrics: [...STANDARD_METRICS(), { kind: 'tally', label: 'By language', field: 'language' }] },
  { id: 'hobby-french', laneTitle: 'French (C1)', stack: 'Language', title: 'French', icon: Languages,
    description: 'Keep C1 active: reading, films and conversation.',
    log: { noun: 'Session', fields: [LANG_ACTIVITY, text('material', 'Material')] },
    collections: [list('queue', 'Queue', 'item', 'title', [text('title', 'Book, film or podcast'), pick('kind', 'Kind', ['Book', 'Film', 'Podcast', 'Article', 'Series']), pick('status', 'Status', ['Queued', 'In progress', 'Done'])], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'tally', label: 'By activity', field: 'activity' }],
    links: [{ view: 'media-family-watched', label: 'Films & series' }] },
  { id: 'hobby-mandarin', laneTitle: 'Mandarin Chinese (A2 → B1)', stack: 'Language', title: 'Mandarin', icon: Languages,
    description: 'Daily study toward B1 / HSK 3: characters known, listening, and immersion.',
    log: { noun: 'Study session', fields: [LANG_ACTIVITY, text('material', 'Material', 'HSK 3 lesson 4, podcast…'), num('characters', 'Characters known'), num('words', 'Words known')] },
    collections: [list('milestones', 'Milestones', 'milestone', 'title', [text('title', 'Milestone', 'HSK 3, first 10-minute conversation…'), day('target', 'Target'), pick('status', 'Status', ['Planned', 'Working on', 'Done'])], 'status')],
    metrics: [...STANDARD_METRICS('Study sessions'), { kind: 'streak', label: 'Daily streak', unit: 'day' }, { kind: 'latest', label: 'Characters known', field: 'characters' }, { kind: 'latest', label: 'Words known', field: 'words' }],
    links: [{ view: 'flashcards-spaced-repetition', label: 'Flashcards' }] },
  // 7. Gaming & Digital Culture
  { id: 'hobby-league', laneTitle: 'League of Legends', stack: 'Gaming & Digital Culture', title: 'League of Legends', icon: Swords,
    description: 'Games with champion, role and result.',
    log: { noun: 'Game', fields: [text('champion', 'Champion'), pick('role', 'Role', ['Top', 'Jungle', 'Mid', 'ADC', 'Support', 'ARAM']), RESULT, text('kda', 'K/D/A', '7/2/9'), text('with', 'Played with')] },
    metrics: [{ kind: 'sessions', label: 'Games this month', period: 'month' }, { kind: 'tally', label: 'Results', field: 'result' }, { kind: 'tally', label: 'By role', field: 'role' }],
    links: [{ view: 'media-family-played', label: 'Games in Media' }] },
  { id: 'hobby-among-us', laneTitle: 'Among Us', stack: 'Gaming & Digital Culture', title: 'Among Us', icon: Sparkles,
    description: 'Game nights: role, result and who played.',
    log: { noun: 'Game night', fields: [num('games', 'Games played'), num('impostorWins', 'Impostor wins'), num('crewWins', 'Crew wins'), text('with', 'With')] },
    metrics: [{ kind: 'sessions', label: 'Game nights this year', period: 'year' }, { kind: 'sum', label: 'Games this year', field: 'games', period: 'year' }, { kind: 'sum', label: 'Impostor wins this year', field: 'impostorWins', period: 'year' }] },
  { id: 'hobby-minecraft', laneTitle: 'Minecraft server hosting', stack: 'Gaming & Digital Culture', title: 'Minecraft server', icon: Pickaxe,
    description: 'Server maintenance, worlds and players; the server itself is a homelab asset.',
    log: { noun: 'Server task', fields: [pick('task', 'Task', ['Update', 'Backup', 'Plugin / mod', 'New world', 'Play session', 'Fix']), text('version', 'Version'), num('players', 'Players online')] },
    collections: [list('worlds', 'Worlds', 'world', 'name', [text('name', 'World'), text('seed', 'Seed'), text('version', 'Version'), pick('status', 'Status', ['Planned', 'Live', 'Archived'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Server tasks this month', period: 'month' }, { kind: 'latest', label: 'Version', field: 'version' }, { kind: 'best', label: 'Most players online', field: 'players', mode: 'max' }],
    links: [{ view: 'homelab-assets', label: 'Homelab assets' }, { view: 'homelab-operations', label: 'Homelab operations' }] },
  { id: 'hobby-pokemon', laneTitle: 'Pokémon', stack: 'Gaming & Digital Culture', title: 'Pokémon', icon: Gamepad2,
    description: 'Play sessions, games and Pokédex progress.',
    log: { noun: 'Session', fields: [text('game', 'Game'), num('dex', 'Pokédex caught'), text('milestone', 'Milestone', 'badge, champion, shiny…')] },
    collections: [list('games', 'Games', 'game', 'title', [text('title', 'Game'), pick('status', 'Status', ['Backlog', 'Playing', 'Beaten', 'Completed dex'])], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'latest', label: 'Pokédex', field: 'dex' }],
    links: [{ view: 'media-family-played', label: 'Games in Media' }] },
  { id: 'hobby-yugioh', laneTitle: 'Yu-Gi-Oh!', stack: 'Gaming & Digital Culture', title: 'Yu-Gi-Oh!', icon: Dices,
    description: 'Decks and duels.',
    log: { noun: 'Duel', fields: [text('deck', 'My deck'), text('opponent', 'Opponent deck'), RESULT, text('with', 'Against')] },
    collections: [list('decks', 'Decks', 'deck', 'name', [text('name', 'Deck'), text('archetype', 'Archetype'), pick('status', 'Status', ['Building', 'Playable', 'Retired']), link('list', 'Deck list')], 'status')],
    metrics: [{ kind: 'sessions', label: 'Duels this month', period: 'month' }, { kind: 'tally', label: 'Results', field: 'result' }] },
  { id: 'hobby-rpg-maker', laneTitle: 'RPG Maker', stack: 'Gaming & Digital Culture', title: 'RPG Maker', icon: Joystick,
    description: 'Making small games: sessions and milestones.',
    log: { noun: 'Session', fields: [text('project', 'Game'), pick('work', 'Worked on', ['Story', 'Maps', 'Events', 'Art', 'Music', 'Playtest'])] },
    collections: [list('games', 'Games', 'game', 'title', [text('title', 'Game'), pick('status', 'Status', ['Idea', 'In development', 'Playable', 'Released']), link()], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'tally', label: 'By kind of work', field: 'work' }] },
  { id: 'hobby-lets-plays', laneTitle: "Let's Plays & YouTube", stack: 'Gaming & Digital Culture', title: "Let's Plays", icon: Video,
    description: 'Recording sessions and videos from idea to published.',
    log: { noun: 'Recording session', fields: [text('game', 'Game'), pick('stage', 'Stage', ['Record', 'Edit', 'Thumbnail', 'Publish'])] },
    collections: [list('videos', 'Videos', 'video', 'title', [text('title', 'Title'), text('game', 'Game'), pick('status', 'Status', ['Idea', 'Recorded', 'Edited', 'Published']), link(), num('views', 'Views')], 'status')],
    metrics: [...STANDARD_METRICS('Sessions'), { kind: 'items', label: 'Published videos', collection: 'videos', where: { field: 'status', values: ['Published'] } }] },
  // 8. Analog & Archival
  { id: 'hobby-film-photography', laneTitle: '35mm film photography', stack: 'Analog & Archival', title: 'Film photography', icon: Camera,
    description: 'Rolls from loading to scans: camera, stock, ISO, development.',
    log: { noun: 'Shoot', fields: [text('roll', 'Roll'), text('where', 'Where'), num('frames', 'Frames')] },
    collections: [list('rolls', 'Rolls', 'roll', 'name', [text('name', 'Roll', 'Roll 12'), text('camera', 'Camera'), text('stock', 'Film stock', 'HP5+, Portra 400…'), num('iso', 'Shot at ISO'), pick('push', 'Push / pull', ['Box speed', '+1', '+2', '-1']), text('developer', 'Developer & time'), text('location', 'Where'), pick('status', 'Status', ['Loaded', 'Shot', 'Developed', 'Scanned'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Shoots this month', period: 'month' }, { kind: 'sum', label: 'Frames this year', field: 'frames', period: 'year' }, { kind: 'items', label: 'Rolls developed', collection: 'rolls', where: { field: 'status', values: ['Developed', 'Scanned'] } }, { kind: 'items', label: 'Waiting to develop', collection: 'rolls', where: { field: 'status', values: ['Shot'] } }],
    links: [{ view: 'hobby-urbex', label: 'Urbex spots' }, { view: 'hobby-darkroom', label: 'Darkroom' }] },
  { id: 'hobby-darkroom', laneTitle: 'Darkroom printing', stack: 'Analog & Archival', title: 'Darkroom', icon: Aperture,
    description: 'Prints with paper, filter grade and exposure, so good results can be repeated.',
    log: { noun: 'Print', fields: [text('negative', 'Negative', 'Roll 12 / frame 7'), text('paper', 'Paper'), text('grade', 'Filter grade'), num('exposure', 'Exposure', 's'), text('size', 'Size', '18×24'), rating('result', 'Result')] },
    metrics: [{ kind: 'sessions', label: 'Prints this month', period: 'month' }, { kind: 'time', label: 'Darkroom time this month', period: 'month' }],
    records: [{ label: 'Best print per negative', field: 'result', mode: 'max', groupBy: 'negative' }],
    links: [{ view: 'hobby-film-photography', label: 'Film rolls' }, { view: 'hobby-zines', label: 'Zines' }] },
  { id: 'hobby-zines', laneTitle: 'Zine-making', stack: 'Analog & Archival', title: 'Zines', icon: Newspaper,
    description: 'Issues from theme to printed copies.',
    log: { noun: 'Session', fields: [text('issue', 'Issue'), pick('stage', 'Stage', ['Collect', 'Layout', 'Print', 'Bind', 'Distribute'])] },
    collections: [list('issues', 'Issues', 'issue', 'title', [text('title', 'Title'), text('theme', 'Theme'), num('pages', 'Pages'), num('copies', 'Copies'), pick('status', 'Status', ['Idea', 'Collecting', 'Layout', 'Printed', 'Distributed'])], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'items', label: 'Issues printed', collection: 'issues', where: { field: 'status', values: ['Printed', 'Distributed'] } }] },
  // 9. Ritual & Chemistry
  { id: 'hobby-gongfu-tea', laneTitle: 'Gongfu tea', stack: 'Ritual & Chemistry', title: 'Gongfu tea', icon: Leaf,
    description: 'Tea sessions with leaf, water and steeps; your tea shelf.',
    log: { noun: 'Tea session', fields: [text('tea', 'Tea'), num('grams', 'Leaf', 'g'), num('water', 'Water', '°C'), num('steeps', 'Steeps'), pick('vessel', 'Vessel', ['Gaiwan', 'Yixing pot', 'Clay pot', 'Glass']), rating(), area('notes', 'Tasting notes')] },
    collections: [list('teas', 'Tea shelf', 'tea', 'name', [text('name', 'Tea'), pick('type', 'Type', ['Green', 'White', 'Yellow', 'Oolong', 'Black (hong)', 'Sheng puer', 'Shou puer', 'Heicha']), text('origin', 'Origin'), text('vendor', 'Vendor'), num('left', 'Left', 'g'), pick('status', 'Status', ['Want', 'On the shelf', 'Finished'])], 'status')],
    metrics: [...STANDARD_METRICS('Tea sessions'), { kind: 'items', label: 'Teas on the shelf', collection: 'teas', where: { field: 'status', values: ['On the shelf'] } }],
    records: [{ label: 'Best rated session per tea', field: 'rating', mode: 'max', groupBy: 'tea' }],
    links: [{ view: 'hobby-mandarin', label: 'Mandarin' }] },
  { id: 'hobby-fermentation', laneTitle: 'Fermentation: kimchi, hot sauce, sourdough', stack: 'Ritual & Chemistry', title: 'Fermentation', icon: FlaskConical,
    description: 'Batches with salt percentage and dates, checks and feedings.',
    log: { noun: 'Check or feeding', fields: [text('batch', 'Batch'), pick('action', 'Action', ['Start', 'Feed starter', 'Burp / check', 'Taste', 'Bake', 'Bottle', 'Discard']), num('temp', 'Room temperature', '°C'), area('notes', 'Notes')], minutes: false },
    collections: [list('batches', 'Batches', 'batch', 'name', [text('name', 'Batch'), pick('type', 'Type', ['Kimchi', 'Hot sauce', 'Sourdough', 'Sauerkraut', 'Kombucha', 'Other']), day('started', 'Started'), num('salt', 'Salt', '%'), day('ready', 'Ready around'), pick('status', 'Status', ['Fermenting', 'Ready', 'Eaten', 'Failed'])], 'status')],
    metrics: [{ kind: 'items', label: 'Fermenting now', collection: 'batches', where: { field: 'status', values: ['Fermenting'] } }, { kind: 'items', label: 'Ready to eat', collection: 'batches', where: { field: 'status', values: ['Ready'] } }, { kind: 'sessions', label: 'Checks this month', period: 'month' }],
    links: [{ view: 'meal-planner', label: 'Meals' }, { view: 'hobby-cooking', label: 'Cooking' }] },
  // 10. Abstract Strategy
  { id: 'hobby-go', laneTitle: 'Go (Baduk / Weiqi)', stack: 'Abstract Strategy', title: 'Go', icon: Grid3x3,
    description: 'Games with colour, result and rank; tsumego practice.',
    log: { noun: 'Game or practice', fields: [pick('kind', 'Kind', ['Game', 'Tsumego', 'Review', 'Lesson']), text('opponent', 'Opponent'), pick('color', 'My colour', ['Black', 'White']), pick('result', 'Result', ['Win', 'Loss']), num('size', 'Board', 'lines'), text('rank', 'My rank after', '18k'), num('problems', 'Problems solved'), link('sgf', 'SGF / game link')] },
    metrics: [{ kind: 'sessions', label: 'Sessions this month', period: 'month' }, { kind: 'streak', label: 'Daily streak', unit: 'day' }, { kind: 'tally', label: 'Results', field: 'result' }, { kind: 'latest', label: 'Rank', field: 'rank' }, { kind: 'sum', label: 'Tsumego this month', field: 'problems', period: 'month' }] },
  // 11. Repertory Cinema & Essay
  { id: 'hobby-arthouse', laneTitle: 'Arthouse & experimental film', stack: 'Repertory Cinema & Essay', title: 'Arthouse & experimental film', icon: Clapperboard,
    description: 'Screenings in Berlin repertory cinemas, viewing notes and a watchlist.',
    log: { noun: 'Screening', fields: [text('film', 'Film'), text('director', 'Director'), pick('cinema', 'Cinema', ['Arsenal', 'Babylon', 'Zeughauskino', 'Il Kino', 'Wolf', 'fsk', 'Lichtblick', 'b-ware!', 'Other', 'At home']), pick('language', 'Language', ['French', 'Russian', 'Chinese', 'German', 'English', 'Other']), rating(), area('notes', 'Notes')] },
    collections: [list('watchlist', 'Watchlist', 'film', 'title', [text('title', 'Film'), text('director', 'Director'), text('where', 'Cinema / date'), pick('status', 'Status', ['Want to see', 'Scheduled', 'Seen'])], 'status')],
    metrics: [{ kind: 'sessions', label: 'Screenings this month', period: 'month' }, { kind: 'sessions', label: 'Screenings this year', period: 'year' }, { kind: 'tally', label: 'By language', field: 'language' }],
    links: [{ view: 'media-family-watched', label: 'Films in Media' }, { view: 'hobby-video-essays', label: 'Essays' }] },
  { id: 'hobby-film-theory', laneTitle: 'Film theory', stack: 'Repertory Cinema & Essay', title: 'Film theory', icon: BookOpen,
    description: 'Reading sessions and a film-theory reading list.',
    log: { noun: 'Reading session', fields: [text('text', 'Text'), num('pages', 'Pages'), area('note', 'Key idea')] },
    collections: [READING], metrics: [...STANDARD_METRICS('Reading sessions'), { kind: 'items', label: 'Texts finished', collection: 'readings', where: { field: 'status', values: ['Done'] } }],
    links: [{ view: 'reading-annotations', label: 'Reading annotations' }] },
  { id: 'hobby-video-essays', laneTitle: 'Video & written essays', stack: 'Repertory Cinema & Essay', title: 'Essays', icon: NotebookPen,
    description: 'Essays from idea to published, written or on video.',
    log: { noun: 'Writing or editing session', fields: [text('essay', 'Essay'), pick('stage', 'Stage', ['Research', 'Outline', 'Draft', 'Edit', 'Record', 'Publish']), num('words', 'Words written')] },
    collections: [list('essays', 'Essays', 'essay', 'title', [text('title', 'Title'), pick('format', 'Format', ['Written', 'Video']), text('subject', 'Film or idea'), pick('status', 'Status', ['Idea', 'Outline', 'Draft', 'Published']), link()], 'status')],
    metrics: [...STANDARD_METRICS(), { kind: 'sum', label: 'Words this month', field: 'words', period: 'month' }, { kind: 'items', label: 'Published', collection: 'essays', where: { field: 'status', values: ['Published'] } }],
    links: [{ view: 'writing-manuscripts', label: 'Writing' }] },
];

// ── Presentation: each hobby gets visuals and list layouts that fit it ─────

const heat = (label = 'Activity', by: 'count' | 'minutes' = 'count'): KitWidget => ({ kind: 'heatmap', label, by });
const tally = (field: string, label: string): KitWidget => ({ kind: 'tally', field, label });
const weekly = (field: string, label: string, unit?: string): KitWidget => ({ kind: 'trend', field, label, mode: 'weekly', unit });
const each = (field: string, label: string, extra: Partial<Extract<KitWidget, { kind: 'trend' }>> = {}): KitWidget => ({ kind: 'trend', field, label, mode: 'each', ...extra });
const winLoss = (field = 'result', win = ['Win'], loss = ['Loss'], draw = ['Draw']): KitWidget => ({ kind: 'winLoss', label: 'Record', field, win, loss, draw });
const READING_SHELF: KitPresentation = { widgets: [weekly('pages', 'Pages per week'), heat('Reading days')], collectionFirst: true, displays: { readings: 'board' } };

export const KIT_PRESENTATION: Record<string, KitPresentation> = {
  'hobby-low-level': { widgets: [heat(), tally('language', 'By language')], displays: { milestones: 'board' } },
  'hobby-hardware-design': { widgets: [tally('tool', 'By tool')], collectionFirst: true, displays: { designs: 'board' } },
  'hobby-applied-math': { widgets: [heat('Study days'), tally('kind', 'By kind of work')], displays: { topics: 'board' } },
  'hobby-security-research': { widgets: [tally('area', 'By area'), heat()], collectionFirst: true, displays: { findings: 'board' } },
  'hobby-full-stack': { widgets: [heat('Build days'), tally('stack', 'By stack')], displays: { milestones: 'board' } },
  'hobby-jazz-piano': { widgets: [heat('Practice days', 'minutes'), tally('focus', 'Practice focus')], displays: { repertoire: 'board' } },
  'hobby-guitar': { widgets: [heat('Practice days', 'minutes'), tally('focus', 'Practice focus')], displays: { songs: 'board' } },
  'hobby-rock-bands': { widgets: [tally('type', 'Rehearsals, gigs, recordings')], collectionFirst: true, displays: { gigs: 'cards', setlist: 'board' } },
  'hobby-music-theory': { widgets: [heat('Study days')], displays: { concepts: 'board' } },
  'hobby-production': { widgets: [tally('stage', 'Where the time goes'), heat('Studio days', 'minutes')] },
  'hobby-audio-dsp': { widgets: [{ kind: 'regression', label: 'Regressions', field: 'cycles', groupBy: 'kernel', mode: 'min', threshold: 5 }, each('cpu', 'CPU load per run', { unit: '%' })], displays: { milestones: 'board' } },
  'hobby-drawing': { widgets: [heat('Drawing days'), tally('medium', 'By medium')], displays: { pieces: 'cards' } },
  'hobby-design': { widgets: [tally('kind', 'By kind')], collectionFirst: true, displays: { designs: 'cards' } },
  'hobby-cooking': { widgets: [heat('Cooking days')], displays: { totry: 'board' } },
  'hobby-alt-fashion': { widgets: [heat('Experiments')], collectionFirst: true, displays: { wishlist: 'cards' } },
  'hobby-art-appreciation': { widgets: [heat('Visits')], collectionFirst: true, displays: { exhibitions: 'cards' } },
  'hobby-charta': { widgets: [tally('stage', 'By pipeline stage')], collectionFirst: true, displays: { worlds: 'cards', milestones: 'board' } },
  'hobby-weightlifting': { widgets: [{ kind: 'records', record: 0 }, heat('Training days')] },
  'hobby-running': { widgets: [weekly('distance', 'Kilometres per week', 'km'), each('pace', 'Pace per run', { format: 'pace', higherIsBetter: false })], displays: { races: 'cards' } },
  'hobby-urbex': { widgets: [heat('Expeditions')], collectionFirst: true, displays: { spots: 'cards' } },
  'hobby-psychoanalysis': READING_SHELF,
  'hobby-critical-theory': READING_SHELF,
  'hobby-social-science': { ...READING_SHELF, widgets: [tally('field', 'By field'), weekly('pages', 'Pages per week')] },
  'hobby-debating': { widgets: [winLoss('result', ['1st', '2nd', 'Win'], ['3rd', '4th', 'Loss']), each('speaks', 'Speaker points')], displays: { motions: 'board' } },
  'hobby-native-languages': { widgets: [tally('language', 'By language'), heat()] },
  'hobby-french': { widgets: [tally('activity', 'By activity'), heat()], displays: { queue: 'board' } },
  'hobby-mandarin': { widgets: [each('characters', 'Characters known'), heat('Study days')], displays: { milestones: 'board' } },
  'hobby-league': { widgets: [winLoss(), tally('role', 'By role')] },
  'hobby-among-us': { widgets: [each('games', 'Games per night'), each('impostorWins', 'Impostor wins per night')] },
  'hobby-minecraft': { widgets: [each('players', 'Players online')], collectionFirst: true, displays: { worlds: 'cards' } },
  'hobby-pokemon': { widgets: [each('dex', 'Pokédex')], displays: { games: 'board' } },
  'hobby-yugioh': { widgets: [winLoss()], collectionFirst: true, displays: { decks: 'cards' } },
  'hobby-rpg-maker': { widgets: [tally('work', 'Where the time goes')], collectionFirst: true, displays: { games: 'board' } },
  'hobby-lets-plays': { widgets: [heat('Recording days')], collectionFirst: true, displays: { videos: 'board' } },
  'hobby-film-photography': { widgets: [weekly('frames', 'Frames per week')], collectionFirst: true, displays: { rolls: 'board' } },
  'hobby-darkroom': { widgets: [heat('Darkroom sessions'), tally('paper', 'By paper')] },
  'hobby-zines': { widgets: [tally('stage', 'By stage')], collectionFirst: true, displays: { issues: 'board' } },
  'hobby-gongfu-tea': { widgets: [heat('Tea sessions')], collectionFirst: true, displays: { teas: 'cards' } },
  'hobby-fermentation': { widgets: [tally('action', 'Checks and feedings')], collectionFirst: true, displays: { batches: 'batches' }, batchDates: { start: 'started', end: 'ready' } },
  'hobby-go': { widgets: [each('rank', 'Rank', { format: 'rank' }), winLoss(), heat('Go days')] },
  'hobby-arthouse': { widgets: [tally('language', 'By language'), tally('cinema', 'By cinema')], displays: { watchlist: 'cards' } },
  'hobby-film-theory': READING_SHELF,
  'hobby-video-essays': { widgets: [weekly('words', 'Words per week')], collectionFirst: true, displays: { essays: 'board' } },
};
for (const kit of HOBBY_KITS) kit.presentation = KIT_PRESENTATION[kit.id];

/** Hub section id for each stack (Hobbies → stack heading). */
export const STACK_SECTION_IDS: Record<Stack, string> = {
  'Deep-Tech & Systems': 'hobby-stack-deep-tech',
  'Audio & Music': 'hobby-stack-audio',
  'Visual, Design & Lifestyle': 'hobby-stack-visual',
  'Physical & Exploration': 'hobby-stack-physical',
  'Humanities & Rhetoric': 'hobby-stack-humanities',
  Language: 'hobby-stack-language',
  'Gaming & Digital Culture': 'hobby-stack-gaming',
  'Analog & Archival': 'hobby-stack-analog',
  'Ritual & Chemistry': 'hobby-stack-ritual',
  'Abstract Strategy': 'hobby-stack-strategy',
  'Repertory Cinema & Essay': 'hobby-stack-cinema',
};

export const hobbyKit = (id: string): HobbyKit | undefined => HOBBY_KITS.find((kit) => kit.id === id);

// ── Store ──────────────────────────────────────────────────────────────────

export interface KitEntry { id: string; date: string; minutes?: number; values: Record<string, string>; notes?: string; /** Hobby Studio session mirrored from this entry. */ sessionId?: string; }
export interface KitItem { id: string; collection: string; values: Record<string, string>; createdAt: string; }
export interface KitData { version: 1; entries: KitEntry[]; items: KitItem[]; }

export const emptyKitData = (): KitData => ({ version: 1, entries: [], items: [] });
export const newKitId = (prefix: 'entry' | 'item'): string => `${prefix}-${randomId()}`;

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const strings = (value: unknown): Record<string, string> => Object.fromEntries(Object.entries(object(value)).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== ''));

export function parseKitData(value: unknown): KitData {
  const raw = object(value);
  const entries = Array.isArray(raw.entries) ? raw.entries.map(object) : [];
  const items = Array.isArray(raw.items) ? raw.items.map(object) : [];
  return {
    version: 1,
    entries: entries.filter((item) => typeof item.id === 'string' && typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date)).map((item) => {
      const minutes = Number(item.minutes);
      return {
        id: item.id as string, date: item.date as string, minutes: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : undefined,
        values: strings(item.values), notes: typeof item.notes === 'string' && item.notes.trim() ? item.notes : undefined,
        sessionId: typeof item.sessionId === 'string' ? item.sessionId : undefined,
      };
    }),
    items: items.filter((item) => typeof item.id === 'string' && typeof item.collection === 'string').map((item) => ({
      id: item.id as string, collection: item.collection as string, values: strings(item.values), createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
    })),
  };
}

// ── Calculations ───────────────────────────────────────────────────────────

const periodStart = (period: Period, today: string): string => {
  if (period === 'all') return '0000-01-01';
  if (period === 'year') return `${today.slice(0, 4)}-01-01`;
  if (period === 'month') return `${today.slice(0, 7)}-01`;
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(today, -weekday);
};

export const entryNumbers = (kit: HobbyKit, entry: KitEntry): Record<string, number> => {
  const numbers: Record<string, number> = {};
  for (const [key, value] of Object.entries(entry.values)) {
    const field = kit.log.fields.find((item) => item.key === key);
    const parsed = field?.type === 'duration' ? parseDuration(value) : number(value);
    if (parsed !== undefined) numbers[key] = parsed;
  }
  const derived = kit.derive?.(entry.values, entry.minutes) ?? {};
  for (const [key, value] of Object.entries(derived)) if (Number.isFinite(value)) numbers[key] = value;
  return numbers;
};

/** Consecutive days or ISO weeks with at least one entry, ending today/this week (or yesterday/last week). */
export function streak(entries: KitEntry[], unit: 'day' | 'week', today: string): number {
  const keys = new Set(entries.map((entry) => unit === 'day' ? entry.date : periodStart('week', entry.date)));
  const step = unit === 'day' ? 1 : 7;
  let cursor = unit === 'day' ? today : periodStart('week', today);
  if (!keys.has(cursor)) cursor = addDays(cursor, -step);
  let count = 0;
  while (keys.has(cursor)) { count += 1; cursor = addDays(cursor, -step); }
  return count;
}

export function formatValue(value: number, format: 'number' | 'pace' | 'duration' = 'number', unit?: string): string {
  if (format === 'pace') return `${formatSeconds(value)} /km`;
  if (format === 'duration') return formatSeconds(value);
  const rounded = Math.round(value * 10) / 10;
  return unit ? `${rounded} ${unit}` : String(rounded);
}

export interface MetricResult { label: string; value: string; detail?: string; }

export function computeMetric(kit: HobbyKit, data: KitData, spec: MetricSpec, today: string): MetricResult {
  const within = (period: Period) => data.entries.filter((entry) => entry.date >= periodStart(period, today) && entry.date <= today);
  switch (spec.kind) {
    case 'sessions': return { label: spec.label, value: String(within(spec.period).length) };
    case 'time': {
      const minutes = within(spec.period).reduce((sum, entry) => sum + (entry.minutes ?? 0), 0);
      return { label: spec.label, value: minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min` };
    }
    case 'streak': { const count = streak(data.entries, spec.unit, today); return { label: spec.label, value: `${count} ${spec.unit}${count === 1 ? '' : 's'}` }; }
    case 'sum': {
      const total = within(spec.period).reduce((sum, entry) => sum + (entryNumbers(kit, entry)[spec.field] ?? 0), 0);
      return { label: spec.label, value: formatValue(total, 'number', spec.unit) };
    }
    case 'best': {
      const values = data.entries.map((entry) => entryNumbers(kit, entry)[spec.field]).filter((value): value is number => value !== undefined && Number.isFinite(value));
      if (!values.length) return { label: spec.label, value: '—' };
      const best = spec.mode === 'max' ? Math.max(...values) : Math.min(...values);
      return { label: spec.label, value: formatValue(best, spec.format, spec.unit) };
    }
    case 'latest': {
      const latest = [...data.entries].filter((entry) => entry.values[spec.field]).sort((a, b) => b.date.localeCompare(a.date))[0];
      return { label: spec.label, value: latest?.values[spec.field] ?? '—', detail: latest ? `on ${latest.date}` : undefined };
    }
    case 'tally': {
      const counts = new Map<string, number>();
      for (const entry of data.entries) { const key = entry.values[spec.field]; if (key) counts.set(key, (counts.get(key) ?? 0) + 1); }
      const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      return { label: spec.label, value: sorted.length ? sorted.slice(0, 3).map(([key, count]) => `${key} ${count}`).join(' · ') : '—', detail: sorted.length > 3 ? `+${sorted.length - 3} more` : undefined };
    }
    case 'items': {
      const items = data.items.filter((item) => item.collection === spec.collection && (!spec.where || spec.where.values.includes(item.values[spec.where.field] ?? '')));
      return { label: spec.label, value: String(items.length) };
    }
  }
}

export interface RecordRow { group: string; value: number; formatted: string; date: string; }

/** Best value per group (per lift, per standard…), with the date it was set. */
export function computeRecords(kit: HobbyKit, data: KitData, spec: RecordSpec): RecordRow[] {
  const best = new Map<string, { value: number; date: string }>();
  for (const entry of data.entries) {
    const group = entry.values[spec.groupBy];
    const value = entryNumbers(kit, entry)[spec.field];
    if (!group || value === undefined || !Number.isFinite(value)) continue;
    const current = best.get(group);
    if (!current || (spec.mode === 'max' ? value > current.value : value < current.value) || (value === current.value && entry.date < current.date)) best.set(group, { value, date: entry.date });
  }
  return [...best.entries()].map(([group, item]) => ({ group, value: item.value, formatted: formatValue(item.value, spec.format, spec.unit), date: item.date })).sort((a, b) => a.group.localeCompare(b.group));
}

export interface RegressionRow { group: string; latest: number; best: number; change: number; regressed: boolean; date: string; commit?: string; }

/** Per group: the latest value against the best before it; worse by more than `threshold` % is a regression. */
export function computeRegressions(kit: HobbyKit, data: KitData, spec: { field: string; groupBy: string; mode: 'min' | 'max'; threshold: number }): RegressionRow[] {
  const groups = new Map<string, KitEntry[]>();
  for (const entry of [...data.entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const group = entry.values[spec.groupBy];
    if (group && entryNumbers(kit, entry)[spec.field] !== undefined) groups.set(group, [...(groups.get(group) ?? []), entry]);
  }
  const rows: RegressionRow[] = [];
  for (const [group, entries] of groups) {
    if (entries.length < 2) continue;
    const latestEntry = entries[entries.length - 1];
    const latest = entryNumbers(kit, latestEntry)[spec.field];
    const earlier = entries.slice(0, -1).map((entry) => entryNumbers(kit, entry)[spec.field]);
    const best = spec.mode === 'min' ? Math.min(...earlier) : Math.max(...earlier);
    if (!best) continue;
    const change = Math.round(((latest - best) / Math.abs(best)) * 1000) / 10;
    const worse = spec.mode === 'min' ? change : -change;
    rows.push({ group, latest, best, change, regressed: worse > spec.threshold, date: latestEntry.date, commit: latestEntry.values.commit });
  }
  return rows.sort((a, b) => Number(b.regressed) - Number(a.regressed) || a.group.localeCompare(b.group));
}

/** One-line summary of a log entry: its fields in order, plus derived values worth showing. */
export function entrySummary(kit: HobbyKit, entry: KitEntry): string {
  const parts = kit.log.fields.filter((field) => field.type !== 'textarea' && field.type !== 'url' && entry.values[field.key]).map((field) => {
    const value = entry.values[field.key];
    if (field.type === 'rating') return `${'★'.repeat(Number(value) || 0)}`;
    return field.unit ? `${value} ${field.unit}` : value;
  });
  const numbers = entryNumbers(kit, entry);
  if (numbers.e1rm !== undefined) parts.push(`e1RM ${formatValue(numbers.e1rm, 'number', 'kg')}`);
  if (numbers.pace !== undefined) parts.push(formatValue(numbers.pace, 'pace'));
  return parts.join(' · ');
}
