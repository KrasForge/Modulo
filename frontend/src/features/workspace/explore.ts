// Handoff into Explore (Information Intake's Exploration).
/** Route that opens Explore prefilled: a page to visit, or just a topic to be curious about. */
export function exploreRoute(title: string, url?: string): string {
  const params = new URLSearchParams(url && /^https?:\/\//i.test(url) ? { explore: url, title } : { curiosity: title });
  return `information-intake?${params}`;
}
