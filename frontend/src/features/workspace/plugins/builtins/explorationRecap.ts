// Markdown recap of an Exploration trail.
export interface RecapVisit { source_id: string; url: string; title: string; note?: string; discovered_via?: string }

export function recapMarkdown(intent: string, visits: RecapVisit[], minutes: number, when: Date): { title: string; content: string } {
  const day = when.toISOString().slice(0, 10);
  const title = `Exploration: ${intent || 'Browse freely'} (${day})`;
  const line = (visit: RecapVisit) => `- [${visit.title.replace(/[[\]]/g, '')}](${visit.url})${visit.note ? ` — ${visit.note.replace(/\n+/g, ' ')}` : ''}`;
  const direct = visits.filter((visit) => !visit.discovered_via);
  const followed = visits.filter((visit) => visit.discovered_via);
  const content = [
    `# ${title}`, '', `Time box: ${minutes} minutes · ${visits.length} ${visits.length === 1 ? 'page' : 'pages'} visited.`, '',
    '## Trail', ...(direct.length ? direct.map(line) : ['- (none)']),
    ...(followed.length ? ['', '## Followed suggestions', ...followed.map(line)] : []),
    '', '## What I take away', '', '- ',
  ].join('\n');
  return { title, content };
}
