import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';

export const HOBBY_STORE_KEY = 'modulo-hobbies-v1';

export const HOBBY_LAYERS = ['Kernel', 'Hardware', 'Network', 'Fuel', 'Output', 'Interface', 'Database', 'Exploration', 'Aesthetics', 'R&D', 'Multiplayer', 'Combat', 'Vertical', 'Fermentation', 'Custom'] as const;
export type HobbyLayer = typeof HOBBY_LAYERS[number];
/** The hobby stacks lanes are grouped into, in display order. */
export const HOBBY_STACKS = [
  'Deep-Tech & Systems', 'Audio & Music', 'Visual, Design & Lifestyle', 'Physical & Exploration', 'Humanities & Rhetoric', 'Language',
  'Gaming & Digital Culture', 'Analog & Archival', 'Ritual & Chemistry', 'Abstract Strategy', 'Repertory Cinema & Essay',
] as const;
export const HOBBY_STATUSES = ['Active', 'Queued', 'Trial', 'Paused', 'Retired'] as const;
export type HobbyStatus = typeof HOBBY_STATUSES[number];
export const HOBBY_ANCHORS = ['Artifact', 'Body', 'People', 'None'] as const;
export type HobbyAnchor = typeof HOBBY_ANCHORS[number];
export const HOBBY_ENERGIES = ['Low', 'Medium', 'High'] as const;
export type HobbyEnergy = typeof HOBBY_ENERGIES[number];
export const ENERGY_EFFECTS = ['Restorative', 'Neutral', 'Demanding'] as const;
export type EnergyEffect = typeof ENERGY_EFFECTS[number];
export const SOCIAL_MODES = ['Solo', 'Social', 'Flexible'] as const;
export type SocialMode = typeof SOCIAL_MODES[number];
export const HOBBY_SESSION_STATUSES = ['Planned', 'Done', 'Skipped'] as const;
export type HobbySessionStatus = typeof HOBBY_SESSION_STATUSES[number];

export interface HobbyLane {
  id: string;
  /** The stack this lane belongs to, e.g. "Deep-Tech & Systems" (see HOBBY_STACKS). */
  stack?: string;
  layer: HobbyLayer;
  title: string;
  purpose: string;
  status: HobbyStatus;
  anchor: HobbyAnchor;
  energy: HobbyEnergy;
  energyEffect: EnergyEffect;
  socialMode: SocialMode;
  artifactTarget: string;
  cadence: string;
  trialStart?: string;
  trialEnd?: string;
  setup: string;
  location: string;
  nextAction: string;
  projectId?: string;
  areaId?: string;
}

export interface HobbySession {
  id: string;
  hobbyId?: string;
  funActivityId?: string;
  date: string;
  durationMinutes: number;
  blockId?: DayBlockId;
  status: HobbySessionStatus;
  energyBefore?: HobbyEnergy;
  energyAfter?: HobbyEnergy;
  enjoyment?: number;
  people: string[];
  notes: string;
}

export interface HobbyArtifact {
  id: string;
  hobbyId: string;
  title: string;
  type: string;
  date: string;
  url?: string;
  notes: string;
}

export interface FunActivity {
  id: string;
  title: string;
  energy: HobbyEnergy;
  socialMode: SocialMode;
  restorative: boolean;
  screenBased: boolean;
  defaultMinutes: number;
  notes: string;
}

export interface HobbyData {
  version: 1;
  hobbies: HobbyLane[];
  sessions: HobbySession[];
  artifacts: HobbyArtifact[];
  funMenu: FunActivity[];
}

export const emptyHobbyData = (): HobbyData => ({ version: 1, hobbies: [], sessions: [], artifacts: [], funMenu: [] });
export const newHobbyId = (prefix: 'hobby' | 'session' | 'artifact' | 'fun'): string => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const optionalText = (value: unknown): string | undefined => text(value) || undefined;
const strings = (value: unknown): string[] => array(value).filter((item): item is string => typeof item === 'string' && item.length > 0);
const number = (value: unknown, fallback = 0): number => Number.isFinite(Number(value)) ? Number(value) : fallback;
const choice = <T extends string>(value: unknown, values: readonly T[], fallback: T): T => values.includes(value as T) ? value as T : fallback;
const blockId = (value: unknown): DayBlockId | undefined => DAY_BLOCKS.some((block) => block.id === value) ? value as DayBlockId : undefined;

export function parseHobbyData(value: unknown): HobbyData {
  const raw = object(value);
  return {
    version: 1,
    hobbies: array(raw.hobbies).map(object).filter((item) => text(item.id) && text(item.title)).map((item) => ({
      id: text(item.id), stack: optionalText(item.stack), layer: choice(item.layer, HOBBY_LAYERS, 'Custom'), title: text(item.title), purpose: text(item.purpose),
      status: choice(item.status, HOBBY_STATUSES, 'Queued'), anchor: choice(item.anchor, HOBBY_ANCHORS, 'None'), energy: choice(item.energy, HOBBY_ENERGIES, 'Medium'),
      energyEffect: choice(item.energyEffect, ENERGY_EFFECTS, 'Neutral'), socialMode: choice(item.socialMode, SOCIAL_MODES, 'Flexible'), artifactTarget: text(item.artifactTarget), cadence: text(item.cadence),
      trialStart: optionalText(item.trialStart), trialEnd: optionalText(item.trialEnd), setup: text(item.setup), location: text(item.location), nextAction: text(item.nextAction), projectId: optionalText(item.projectId), areaId: optionalText(item.areaId),
    })),
    sessions: array(raw.sessions).map(object).filter((item) => text(item.id) && text(item.date)).map((item) => ({
      id: text(item.id), hobbyId: optionalText(item.hobbyId), funActivityId: optionalText(item.funActivityId), date: text(item.date), durationMinutes: Math.max(0, number(item.durationMinutes)), blockId: blockId(item.blockId),
      status: choice(item.status, HOBBY_SESSION_STATUSES, 'Planned'), energyBefore: HOBBY_ENERGIES.includes(item.energyBefore as HobbyEnergy) ? item.energyBefore as HobbyEnergy : undefined,
      energyAfter: HOBBY_ENERGIES.includes(item.energyAfter as HobbyEnergy) ? item.energyAfter as HobbyEnergy : undefined, enjoyment: item.enjoyment === undefined ? undefined : Math.min(5, Math.max(1, number(item.enjoyment, 3))), people: strings(item.people), notes: text(item.notes),
    })),
    artifacts: array(raw.artifacts).map(object).filter((item) => text(item.id) && text(item.hobbyId) && text(item.title)).map((item) => ({
      id: text(item.id), hobbyId: text(item.hobbyId), title: text(item.title), type: text(item.type), date: text(item.date), url: optionalText(item.url), notes: text(item.notes),
    })),
    funMenu: array(raw.funMenu).map(object).filter((item) => text(item.id) && text(item.title)).map((item) => ({
      id: text(item.id), title: text(item.title), energy: choice(item.energy, HOBBY_ENERGIES, 'Medium'), socialMode: choice(item.socialMode, SOCIAL_MODES, 'Flexible'), restorative: Boolean(item.restorative), screenBased: Boolean(item.screenBased), defaultMinutes: Math.max(5, number(item.defaultMinutes, 60)), notes: text(item.notes),
    })),
  };
}

type Seed = Omit<HobbyLane, 'id' | 'trialStart' | 'trialEnd' | 'projectId' | 'areaId'>;
const lane = (stack: typeof HOBBY_STACKS[number], layer: HobbyLayer, title: string, purpose: string, status: HobbyStatus, anchor: HobbyAnchor, energy: HobbyEnergy, energyEffect: EnergyEffect, socialMode: SocialMode, artifactTarget: string, cadence: string, setup: string, location: string, nextAction: string): Seed => ({ stack, layer, title, purpose, status, anchor, energy, energyEffect, socialMode, artifactTarget, cadence, setup, location, nextAction });

/** The documented hobby profile (2026-11-24): eleven stacks, one lane per hobby. */
export const DOCUMENTED_HOBBY_STACK: Seed[] = [
  // 1. Deep-Tech & Systems
  lane('Deep-Tech & Systems', 'Kernel', 'Low-level programming', 'C, C++17, Rust, x86-64 and AArch64 assembly — close to the metal.', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Working kernel, tool, or benchmark (Tessera, RADIAN/Courant)', 'Weekly deep-work block', 'Toolchains, debugger, and target board ready', 'Desk', 'Pick the next Tessera or Courant milestone.'),
  lane('Deep-Tech & Systems', 'R&D', 'Hardware design: VHDL, FPGA & KiCad', 'Digital logic, FPGA pipelines, and PCB design.', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Synthesised design or routed PCB (RADIAN/Courant)', 'Project sprints', 'Vendor tools, dev board, and KiCad libraries ready', 'Desk / makerspace', 'Define the next module to synthesise or route.'),
  lane('Deep-Tech & Systems', 'R&D', 'Applied mathematics', 'Laplace transforms, PDEs, and numerics behind RADIAN/Courant and Charta; Matlab.', 'Active', 'Artifact', 'Medium', 'Demanding', 'Solo', 'Derivation, notebook, or verified simulation', 'Alongside projects', 'Notebook, Matlab, and the paper being worked through', 'Desk', 'Write down the next equation to derive or verify.'),
  lane('Deep-Tech & Systems', 'Kernel', 'Security research & AI tooling', 'Python, JavaScript, YARA, MCP, smart-contract auditing, malware and phishing research, sandboxed execution (audit-core, Praxis, Noesis).', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Finding, rule set, write-up, or shipped tool', 'Weekly build block', 'Isolated lab, Tor route, and tooling ready', 'Desk', 'Choose the next finding or tool to ship.'),
  lane('Deep-Tech & Systems', 'Kernel', 'Full-stack & homelab', 'Java/Spring Boot, React/TypeScript, Go, C#, PHP, DuckDB, FastAPI — and the homelab that runs Modulo.', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Deployed service, feature, or automation (Modulo)', 'Weekly build block', 'Dev environment and homelab access ready', 'Desk', 'Pick the next Modulo feature or homelab task.'),
  // 2. Audio & Music
  lane('Audio & Music', 'Interface', 'Jazz piano', 'Harmony, voicings, comping, and improvisation.', 'Active', 'None', 'Medium', 'Restorative', 'Solo', 'Standard learned or recorded take', 'Short daily practice', 'Keyboard open, lead sheet on the stand', 'Home', 'Choose the standard and the voicing exercise for today.'),
  lane('Audio & Music', 'Interface', 'Guitar', 'Technique, riffs, and songs.', 'Active', 'None', 'Medium', 'Restorative', 'Solo', 'Song or technique demonstrated', 'Short recurring practice', 'Guitar on a stand, tuned', 'Home', 'Pick one song or technique.'),
  lane('Audio & Music', 'Multiplayer', 'Rock bands', 'Playing with others: rehearsals and gigs.', 'Active', 'People', 'High', 'Restorative', 'Social', 'Rehearsed set or gig', 'Weekly rehearsal', 'Gear packed, setlist shared', 'Rehearsal room', 'Confirm the next rehearsal and setlist.'),
  lane('Audio & Music', 'Database', 'Music theory', 'Harmony, form, and analysis that feed piano, guitar, and production.', 'Active', 'None', 'Low', 'Restorative', 'Solo', 'Analysis note or exercise set', 'Short sessions', 'Theory book or score open', 'Home', 'Pick the next concept to analyse in a real piece.'),
  lane('Audio & Music', 'Output', 'Music production (hip-hop & rock)', 'DAW workflows: sampling, arrangement, mixing.', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Track sketch or finished track', 'Weekly studio block', 'DAW template and samples ready', 'Studio', 'Pre-select the sample or demo to work on.'),
  lane('Audio & Music', 'R&D', 'Audio DSP & synthesis tech', 'Bare-metal DSP audio kernels (Tessera) and real-time FPGA wave-equation synthesis (RADIAN/Courant).', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Running audio kernel or synthesised sound', 'Project sprints', 'Board, audio interface, and scope ready', 'Desk', 'Define the next audible milestone.'),
  // 3. Visual, Design & Lifestyle
  lane('Visual, Design & Lifestyle', 'Aesthetics', 'Drawing & painting', 'Observation, line, and colour; screen-free.', 'Active', 'Artifact', 'Low', 'Restorative', 'Solo', 'Sketch or finished piece', 'Several short sessions / week', 'Sketchbook and pens within reach', 'Home', 'Pick a subject or prompt.'),
  lane('Visual, Design & Lifestyle', 'Aesthetics', 'UI/UX & graphic design', 'Interfaces, layout, typography, and visual identity.', 'Active', 'Artifact', 'Medium', 'Neutral', 'Solo', 'Design, mock-up, or shipped UI', 'With projects', 'Design tool and reference board ready', 'Desk', 'Choose the screen or piece to design next.'),
  lane('Visual, Design & Lifestyle', 'Fuel', 'Cooking', 'Nutrition, technique, and chemistry.', 'Active', 'None', 'Medium', 'Restorative', 'Flexible', 'Dish, recipe, or batch prep', 'Weekly rotation', 'Meal plan and ingredients ready', 'Kitchen', 'Choose the next dish or batch.'),
  lane('Visual, Design & Lifestyle', 'Aesthetics', 'Alt fashion', 'Identity, silhouette, and style experiments.', 'Active', 'None', 'Low', 'Restorative', 'Solo', 'Outfit experiment or style-playbook update', 'Seasonal sprint', 'Wardrobe visible, experiment defined', 'Home', 'Define the next outfit experiment.'),
  lane('Visual, Design & Lifestyle', 'Exploration', 'Art appreciation', "Museums, galleries, and exhibitions in Berlin.", 'Active', 'None', 'Low', 'Restorative', 'Flexible', 'Visit note', 'Monthly', 'Exhibition list', 'Berlin', 'Pick the next exhibition.'),
  lane('Visual, Design & Lifestyle', 'R&D', 'Charta: sketches to 3D worlds', 'Turning hand-drawn sketches and floor plans into 3D worlds.', 'Active', 'Artifact', 'High', 'Demanding', 'Solo', 'Generated world from a real sketch', 'Project sprints', 'Scanner, sketches, and pipeline ready', 'Desk', 'Run the pipeline on the next sketch.'),
  // 4. Physical & Exploration
  lane('Physical & Exploration', 'Hardware', 'Weightlifting', '5RMs: trap bar deadlift 130 kg, leg press 220 kg, row/pulldown 70 kg, DB bench 28 kg, DB shoulder press 22 kg.', 'Active', 'Body', 'High', 'Restorative', 'Solo', 'New 5RM', 'Program schedule', 'Program and gym bag ready', 'Gym', 'Complete the next programmed session.'),
  lane('Physical & Exploration', 'Network', 'Running: 10k & half-marathon', '4:30/km 10k pace; half-marathons. Cardio and decompression.', 'Active', 'Body', 'Medium', 'Restorative', 'Flexible', 'Race or personal best', '2–3 runs / week', 'Shoes and route ready', 'Outdoors', 'Schedule the next easy or quality run.'),
  lane('Physical & Exploration', 'Exploration', 'Urbex', 'Adventure, observation, and photography — feeds film photography.', 'Active', 'People', 'High', 'Restorative', 'Flexible', 'Photo set or field note', 'Monthly expedition', 'Safe route, camera, companion plan', 'Berlin & Brandenburg', 'Select a safe, legal-to-access location.'),
  // 5. Humanities & Rhetoric
  lane('Humanities & Rhetoric', 'Database', 'Psychoanalysis', 'Freud and after.', 'Active', 'None', 'Low', 'Restorative', 'Solo', 'Processed reading note', 'Several short sessions / week', 'Reading queue and capture path ready', 'Home', 'Choose the next text.'),
  lane('Humanities & Rhetoric', 'Database', 'Critical theory & philosophy', 'Marx, Nietzsche, and critical theory.', 'Active', 'None', 'Low', 'Restorative', 'Solo', 'Processed reading note or essay idea', 'Several short sessions / week', 'Reading queue ready', 'Home', 'Choose the next text.'),
  lane('Humanities & Rhetoric', 'Database', 'Psychology, politics & economics', 'Models of minds, power, and markets.', 'Active', 'None', 'Low', 'Restorative', 'Solo', 'Processed reading note', 'Weekly', 'Reading queue ready', 'Home', 'Choose the next book or paper.'),
  lane('Humanities & Rhetoric', 'Multiplayer', 'Competitive debating', 'HU Berlin debate club: argument, speed, and rhetoric.', 'Active', 'People', 'High', 'Demanding', 'Social', 'Debated round or tournament', 'Weekly club night', 'Motion prep notes ready', 'HU Berlin', 'Prepare for the next club night.'),
  // 6. Language
  lane('Language', 'Interface', 'German, Russian & English', 'Fluent; keep all three in active use.', 'Active', 'People', 'Low', 'Neutral', 'Flexible', 'Read, written, or spoken piece in each', 'Ongoing', 'Media in each language', 'Everywhere', 'Pick one long read or film in Russian.'),
  lane('Language', 'Interface', 'French (C1)', 'Keep C1 active: reading, film, conversation.', 'Active', 'People', 'Low', 'Restorative', 'Flexible', 'Film, book, or conversation in French', 'Weekly', 'French film or book queued', 'Berlin', 'Watch one film or read one essay in French.'),
  lane('Language', 'Interface', 'Mandarin Chinese (A2 → B1)', 'Grammar, characters, listening; immersion through tea and film.', 'Active', 'None', 'Medium', 'Neutral', 'Flexible', 'HSK level or conversation milestone', 'Daily short sessions', 'Flashcards and course material ready', 'Home', 'Do today’s flashcards and one listening session.'),
  // 7. Gaming & Digital Culture
  lane('Gaming & Digital Culture', 'Multiplayer', 'League of Legends', 'Team play with friends.', 'Active', 'People', 'High', 'Neutral', 'Social', 'Session with friends', 'Occasional', 'Group arranged', 'Online', 'Arrange the next session.'),
  lane('Gaming & Digital Culture', 'Multiplayer', 'Among Us', 'Social deduction nights.', 'Active', 'People', 'Medium', 'Restorative', 'Social', 'Game night', 'Occasional', 'Lobby and friends', 'Online', 'Propose the next game night.'),
  lane('Gaming & Digital Culture', 'Multiplayer', 'Minecraft server hosting', 'Running a server for friends.', 'Active', 'Artifact', 'Medium', 'Neutral', 'Social', 'Running server or world', 'As needed', 'Server on the homelab', 'Homelab', 'Check the server and plan the next world.'),
  lane('Gaming & Digital Culture', 'Multiplayer', 'Pokémon', 'Games and collecting.', 'Active', 'None', 'Low', 'Restorative', 'Flexible', 'Completed game or collection goal', 'Occasional', 'Console charged', 'Home', 'Pick up the current game.'),
  lane('Gaming & Digital Culture', 'Multiplayer', 'Yu-Gi-Oh!', 'Card game: decks and duels.', 'Active', 'People', 'Medium', 'Restorative', 'Social', 'Deck or duel night', 'Occasional', 'Deck ready', 'Home / card shop', 'Tune a deck or arrange a duel.'),
  lane('Gaming & Digital Culture', 'Output', 'RPG Maker', 'Making small games.', 'Active', 'Artifact', 'Medium', 'Restorative', 'Solo', 'Playable game or prototype', 'Occasional', 'Project open', 'Desk', 'Define the next scene or mechanic.'),
  lane('Gaming & Digital Culture', 'Output', "Let's Plays & YouTube", 'Recording and sharing play.', 'Active', 'Artifact', 'Medium', 'Neutral', 'Solo', 'Published video', 'Occasional', 'Capture setup ready', 'Desk', 'Pick the next game to record.'),
  // 8. Analog & Archival
  lane('Analog & Archival', 'Aesthetics', '35mm film photography', 'Slow, tactile photography; bridges urbex, art, and fashion.', 'Trial', 'Artifact', 'Medium', 'Restorative', 'Flexible', 'Developed roll', 'A roll every few weeks', 'Camera loaded, film in the bag', 'Berlin', 'Load a roll and take it on the next walk or urbex trip.'),
  lane('Analog & Archival', 'Aesthetics', 'Darkroom printing', 'Enlarging and printing your own negatives.', 'Trial', 'Artifact', 'Medium', 'Restorative', 'Solo', 'Finished print', 'Monthly darkroom session', 'Darkroom booked, negatives selected', 'Community darkroom', 'Book a darkroom slot.'),
  lane('Analog & Archival', 'Output', 'Zine-making', 'Small printed issues from photos, drawings, and text.', 'Trial', 'Artifact', 'Medium', 'Restorative', 'Flexible', 'Printed issue', 'Per issue', 'Theme and material collected', 'Home', 'Choose the theme of the first issue.'),
  // 9. Ritual & Chemistry
  lane('Ritual & Chemistry', 'Fuel', 'Gongfu tea', 'Chinese tea ceremony: slow, screen-free downregulation; ties into Mandarin.', 'Trial', 'None', 'Low', 'Restorative', 'Flexible', 'Tasting note', 'Several sessions / week', 'Gaiwan, kettle, and tea ready', 'Home', 'Brew one session with a new tea.'),
  lane('Ritual & Chemistry', 'Fermentation', 'Fermentation: kimchi, hot sauce, sourdough', 'Iterative food chemistry and patience; upgrades cooking.', 'Trial', 'Artifact', 'Low', 'Restorative', 'Solo', 'Finished batch', 'Batch cadence', 'Jars, salt, scale, and starter ready', 'Kitchen', 'Start the first batch.'),
  // 10. Abstract Strategy
  lane('Abstract Strategy', 'Custom', 'Go (Baduk / Weiqi)', 'Pattern recognition and reading; Chinese culture, no motor-skill barrier.', 'Trial', 'None', 'Low', 'Neutral', 'Flexible', 'Played and reviewed game, or rank milestone', 'A few games / week', 'Account on a Go server, tsumego book', 'Online / Go club', 'Play one game and review it.'),
  // 11. Repertory Cinema & Essay
  lane('Repertory Cinema & Essay', 'Exploration', 'Arthouse & experimental film', "Berlin's repertory cinemas; films in French, Russian, and Chinese.", 'Trial', 'None', 'Low', 'Restorative', 'Flexible', 'Viewing note', 'Weekly screening', 'Cinema programmes checked', 'Berlin repertory cinemas', 'Pick this week’s screening.'),
  lane('Repertory Cinema & Essay', 'Database', 'Film theory', 'Theory that gives critical theory and psychoanalysis an outlet.', 'Trial', 'None', 'Low', 'Restorative', 'Solo', 'Processed reading note', 'Weekly', 'Reading queue ready', 'Home', 'Choose the next text.'),
  lane('Repertory Cinema & Essay', 'Output', 'Video & written essays', 'Short-form essays on films and ideas.', 'Trial', 'Artifact', 'Medium', 'Demanding', 'Solo', 'Published essay', 'Per essay', 'Notes and footage collected', 'Desk', 'Outline the first essay.'),
];

export function mergeDocumentedHobbyStack(data: HobbyData): HobbyData {
  const existing = new Set(data.hobbies.map((item) => item.title.toLocaleLowerCase()));
  const additions = DOCUMENTED_HOBBY_STACK.filter((item) => !existing.has(item.title.toLocaleLowerCase())).map((item, index) => ({ ...item, id: `documented-hobby-${index + 1}` }));
  const starterFun: FunActivity[] = data.funMenu.length ? [] : [
    { id: 'fun-gongfu-tea', title: 'Gongfu tea session', energy: 'Low', socialMode: 'Solo', restorative: true, screenBased: false, defaultMinutes: 40, notes: 'Screen-free downregulation.' },
    { id: 'fun-sketch', title: 'Sketch or draw', energy: 'Low', socialMode: 'Solo', restorative: true, screenBased: false, defaultMinutes: 45, notes: 'Sketchbook within reach.' },
    { id: 'fun-piano', title: 'Play piano without a plan', energy: 'Low', socialMode: 'Solo', restorative: true, screenBased: false, defaultMinutes: 30, notes: 'No metronome, no goal.' },
    { id: 'fun-easy-run', title: 'Easy run', energy: 'Medium', socialMode: 'Solo', restorative: true, screenBased: false, defaultMinutes: 45, notes: 'Conversational pace.' },
    { id: 'fun-film-walk', title: 'Film-camera walk', energy: 'Medium', socialMode: 'Flexible', restorative: true, screenBased: false, defaultMinutes: 90, notes: 'One roll, one neighbourhood.' },
    { id: 'fun-repertory', title: 'Repertory cinema screening', energy: 'Low', socialMode: 'Flexible', restorative: true, screenBased: true, defaultMinutes: 150, notes: 'Check this week’s programme.' },
    { id: 'fun-game-night', title: 'Game night with friends', energy: 'Medium', socialMode: 'Social', restorative: true, screenBased: true, defaultMinutes: 120, notes: 'Among Us, LoL, or Yu-Gi-Oh!.' },
    { id: 'fun-go', title: 'One game of Go', energy: 'Low', socialMode: 'Flexible', restorative: false, screenBased: true, defaultMinutes: 40, notes: 'Play, then review.' },
  ];
  return { ...data, hobbies: [...data.hobbies, ...additions], funMenu: [...data.funMenu, ...starterFun] };
}

export const hobbySessionsOn = (data: HobbyData, date: string): HobbySession[] => data.sessions.filter((session) => session.date === date).sort((a, b) => {
  const order = (id?: DayBlockId) => id ? DAY_BLOCKS.findIndex((block) => block.id === id) : DAY_BLOCKS.length;
  return order(a.blockId) - order(b.blockId);
});
export const completedSessions = (data: HobbyData, hobbyId: string): number => data.sessions.filter((session) => session.hobbyId === hobbyId && session.status === 'Done').length;
export const trialProgress = (data: HobbyData, hobbyId: string): number => Math.min(100, completedSessions(data, hobbyId) / 6 * 100);
export const peopleYouCanText = (data: HobbyData): string[] => [...new Set(data.sessions.filter((session) => session.status === 'Done').flatMap((session) => session.people).map((person) => person.trim()).filter(Boolean))].sort();
export const weeklyHobbySessions = (data: HobbyData, start: string, end: string): HobbySession[] => data.sessions.filter((session) => session.date >= start && session.date <= end && session.status === 'Done');
export const restorativeRatio = (data: HobbyData, sessions: HobbySession[]): number => {
  if (!sessions.length) return 0;
  const restorative = sessions.filter((session) => session.funActivityId ? data.funMenu.find((item) => item.id === session.funActivityId)?.restorative : data.hobbies.find((item) => item.id === session.hobbyId)?.energyEffect === 'Restorative').length;
  return restorative / sessions.length;
};
