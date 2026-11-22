// A Deep Research topic's bundle: the claims, sources and annotations linked to it, sorted into what is
// known, uncertain and unresolved, plus its L1 brief and mental model.
import type { LifeRecord } from './lifeStore';
import { claimSources } from './evidenceOutline';

export const MAX_ACTIVE_TOPICS = 3;

export interface Bundle { known: LifeRecord[]; uncertain: LifeRecord[]; unresolved: LifeRecord[]; refuted: LifeRecord[]; sources: LifeRecord[]; annotations: LifeRecord[] }

/** Claims linked to the topic by their Research topic field, grouped by how settled they are. */
export function bundleFor(topicId: string, claims: LifeRecord[], sources: LifeRecord[], annotations: LifeRecord[]): Bundle {
  const mine = (item: LifeRecord) => item.values.researchProjectId === topicId;
  const linked = claims.filter(mine);
  return {
    known: linked.filter((claim) => ['Supported', 'Accepted'].includes(claim.status) && claim.values.confidence !== 'Low'),
    uncertain: linked.filter((claim) => claim.status === 'Contested' || (['Supported', 'Accepted'].includes(claim.status) && claim.values.confidence === 'Low')),
    unresolved: linked.filter((claim) => claim.status === 'Draft'),
    refuted: linked.filter((claim) => claim.status === 'Refuted'),
    sources: sources.filter(mine),
    annotations: annotations.filter(mine),
  };
}

const cite = (source: LifeRecord) => source.values.citationKey?.trim() ? `[@${source.values.citationKey.trim()}]` : `(${source.title})`;

export function bundleMarkdown(topic: LifeRecord, bundle: Bundle, allSources: LifeRecord[]): { title: string; content: string } {
  const claimLine = (claim: LifeRecord) => {
    const evidence = claimSources(claim, allSources);
    return `- ${claim.title}${claim.values.confidence ? ` (${claim.values.confidence} confidence)` : ''}${evidence.length ? ` ${evidence.map(cite).join('; ')}` : ''}`;
  };
  const section = (title: string, items: LifeRecord[], empty: string) => [`## ${title}`, '', ...(items.length ? items.map(claimLine) : [`- ${empty}`]), ''];
  const lines = [`# Research bundle: ${topic.title}`, '',
    '## L1 brief', '', topic.values.brief?.trim() || '_Not written yet._', '',
    '## Mental model', '', topic.values.mentalModel?.trim() || '_Not written yet._', '',
    ...section('Known', bundle.known, 'Nothing settled yet'),
    ...section('Uncertain', bundle.uncertain, 'Nothing contested'),
    ...section('Unresolved', bundle.unresolved, 'No open claims'),
    ...(bundle.refuted.length ? section('Refuted', bundle.refuted, '') : []),
  ];
  if (bundle.annotations.length) lines.push('## Evidence cards', '', ...bundle.annotations.map((card) => `> ${(card.values.excerpt || card.title).replace(/\n+/g, ' ')}\n> — ${[card.values.workTitle, card.values.locator].filter(Boolean).join(', ') || card.title}`), '');
  if (bundle.sources.length) lines.push('## Sources', '', ...bundle.sources.map((source) => `- ${source.title}${source.values.citationKey ? ` [@${source.values.citationKey}]` : ''}${source.values.url ? ` ${source.values.url}` : ''}`), '');
  return { title: `Research bundle: ${topic.title}`, content: lines.join('\n') };
}
