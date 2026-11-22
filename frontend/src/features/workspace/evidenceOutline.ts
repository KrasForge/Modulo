// Builds a Markdown outline for a manuscript from selected claims and reading annotations, citing the
// sources they rest on (Pandoc-style [@citationKey] when a key exists, otherwise the source title).
import type { LifeRecord } from './lifeStore';

const cite = (source: LifeRecord) => source.values.citationKey?.trim() ? `[@${source.values.citationKey.trim()}]` : `(${source.title})`;

function referenceLine(source: LifeRecord): string {
  if (source.values.formatted?.trim()) return `- ${source.values.formatted.trim()}`;
  const authors = source.values.authors?.split('\n').map((item) => item.trim()).filter(Boolean).join(', ');
  return `- ${[authors, source.values.year && `(${source.values.year})`, source.title].filter(Boolean).join(' ')}${source.values.doi ? `. https://doi.org/${source.values.doi}` : source.values.url ? `. ${source.values.url}` : ''}`;
}

/** Sources a claim refers to: its sourceIds field may hold record IDs, citation keys or titles, comma or newline separated. */
export function claimSources(claim: LifeRecord, sources: LifeRecord[]): LifeRecord[] {
  const refs = (claim.values.sourceIds ?? '').split(/[,\n]/).map((item) => item.trim().toLocaleLowerCase()).filter(Boolean);
  return sources.filter((source) => refs.some((ref) => ref === source.id.toLocaleLowerCase() || ref === source.values.citationKey?.toLocaleLowerCase() || ref === source.title.toLocaleLowerCase()));
}

export function outlineMarkdown(manuscript: LifeRecord, claims: LifeRecord[], annotations: LifeRecord[], sources: LifeRecord[]): { title: string; content: string } {
  const usedSources = new Map<string, LifeRecord>();
  const lines = [`# Outline: ${manuscript.title}`, ''];
  if (manuscript.values.premise?.trim()) lines.push(`> ${manuscript.values.premise.trim().replace(/\n+/g, ' ')}`, '');
  for (const claim of claims) {
    const backing = claimSources(claim, sources); backing.forEach((source) => usedSources.set(source.id, source));
    lines.push(`## ${claim.title}`);
    const meta = [claim.status, claim.values.confidence && `${claim.values.confidence} confidence`].filter(Boolean).join(' · ');
    if (meta) lines.push(`*${meta}*`);
    if (claim.values.scope?.trim()) lines.push('', claim.values.scope.trim());
    lines.push('', backing.length ? `Evidence: ${backing.map(cite).join('; ')}` : 'Evidence: _none linked yet_', '');
  }
  if (annotations.length) {
    lines.push('## Quotes and notes', '');
    for (const annotation of annotations) {
      const source = sources.find((item) => item.id === annotation.values.citationId);
      if (source) usedSources.set(source.id, source);
      const where = [annotation.values.workTitle, annotation.values.locator].filter(Boolean).join(', ');
      lines.push(`> ${(annotation.values.excerpt || annotation.title).trim().replace(/\n+/g, ' ')}`, `> — ${where || annotation.title}${source ? ` ${cite(source)}` : ''}`, '');
      if (annotation.values.interpretation?.trim()) lines.push(annotation.values.interpretation.trim(), '');
    }
  }
  if (usedSources.size) lines.push('## References', '', ...[...usedSources.values()].map(referenceLine), '');
  return { title: `Outline: ${manuscript.title}`, content: lines.join('\n') };
}
