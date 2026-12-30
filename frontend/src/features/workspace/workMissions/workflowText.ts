/** `https://github.com/Owner/name.git` or `Owner/name`; nothing for a path on somebody's disk. */
export function repositoryName(bound: string | undefined): string {
  return /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(bound?.trim() ?? '')?.[1] ?? '';
}

/** What /implement answers: a summary, and a patch to apply. Anything else is shown as it came. */
export function readAnswer(text: string): { text: string; patch: string | null } {
  try {
    const { summary, patch, open } = JSON.parse(text) as { summary?: unknown; patch?: unknown; open?: unknown };
    if (typeof summary !== 'string' || typeof patch !== 'string') return { text, patch: null };
    const left = Array.isArray(open) ? open.filter(one => typeof one === 'string').map(one => `- ${one}`) : [];
    return { text: left.length ? `${summary}\n\nStill open:\n${left.join('\n')}` : summary, patch };
  } catch {
    return { text, patch: null };
  }
}
