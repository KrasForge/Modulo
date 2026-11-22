// The ten information modes as Knowledge stages: the question each answers, its rhythm, and when it is done.
export interface StageGuide { question: string; cadence: string; doneWhen: string; links?: { label: string; view: string }[] }

export const STAGE_GUIDES: Record<string, StageGuide> = {
  Awareness: { question: 'What’s happening? What’s changing?', cadence: 'Daily, 15 minutes max', doneWhen: 'Feeds processed: everything touched, decided.' },
  Exploration: { question: 'What’s down this rabbit hole?', cadence: 'Weekly, time-boxed 1–2 hours', doneWhen: 'Time’s up, or you found something worth escalating.' },
  'Deep Research': { question: 'What is known about X? How confident should I be?', cadence: 'Deep work sessions, at most 3 active topics', doneWhen: 'Definition of Done met: you can say what is known, uncertain and unresolved.' },
  'Decision Support': { question: 'Should I do X? A or B?', cadence: 'When a decision is pending', doneWhen: 'Decision made, rationale documented.' },
  'Problem-Solving': { question: 'How do I fix this? How do I get unstuck?', cadence: 'On demand; interrupts other work', doneWhen: 'It works and you’re unblocked. Capture the fix if it will recur.' },
  Creation: { question: 'What am I making? What does it need to become?', cadence: 'Project-driven', doneWhen: 'The thing exists and meets its purpose.' },
  Externalization: { question: 'How do I make this automatic, accessible without recall?', cadence: 'After Problem-Solving, Creation or Research', doneWhen: 'The knowledge is encoded somewhere you trust and works without memory.',
    links: [{ label: 'Blueprints (automation)', view: 'blueprints' }] },
  Internalization: { question: 'Can I do this without looking it up?', cadence: 'Ongoing practice and spaced repetition', doneWhen: 'You can execute and teach it without notes.' },
  Iteration: { question: 'Did it work? What did I learn? What needs to change?', cadence: 'Ongoing, whenever you use what you built', doneWhen: 'Never fully; stable when iterations bring diminishing changes.' },
  Maintenance: { question: 'What’s stale? What’s broken? What needs pruning?', cadence: 'Monthly, time-boxed 30–60 minutes', doneWhen: 'Checklist complete, system health acceptable.' },
};

export const stageGuideText = (guide: StageGuide) => `${guide.question} · ${guide.cadence} · Done when: ${guide.doneWhen}`;
