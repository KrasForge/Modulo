/**
 * Media tags carry several kinds of information in one flat list: which
 * curated collection an item came from, its tier, priority, language, place,
 * reading intent and free topics. This sorts each tag into a facet so the tag
 * sidebar can show them as separate groups. Period tags are handled by the
 * Period select (see `periodSortKey` in mediaLibrary.ts).
 */

export type TagFacet =
  | "Lists"
  | "Collection"
  | "Tier"
  | "Priority"
  | "Difficulty"
  | "Narration"
  | "Language"
  | "Place"
  | "Prefixed"
  | "Topics";

export interface ClassifiedTag {
  tag: string;
  facet: TagFacet;
  /** Group heading. For prefixed tags it is the prefix, e.g. "Read" for "read: Skim". */
  group: string;
  /** Label without the prefix, e.g. "Skim". */
  label: string;
  /** Order within the group; lower first. */
  rank: number;
}

/** Facets whose values exclude each other: selecting two of them shows items with either. */
export const EXCLUSIVE_FACETS: ReadonlySet<TagFacet> = new Set([
  "Collection", "Tier", "Priority", "Difficulty", "Narration", "Language", "Place", "Prefixed",
]);

export const FACET_ORDER: readonly TagFacet[] = [
  "Lists", "Collection", "Tier", "Priority", "Difficulty", "Prefixed", "Narration", "Language", "Place", "Topics",
];

const LANGUAGES = new Set(
  "english german french italian spanish portuguese russian polish czech dutch swedish danish norwegian finnish icelandic greek latin ancient greek hebrew arabic persian turkish hindi urdu bengali chinese mandarin cantonese japanese korean vietnamese thai indonesian hungarian romanian serbian croatian ukrainian yiddish catalan basque irish welsh sanskrit swahili"
    .split(" ")
    .concat(["ancient greek", "old english", "middle english", "old norse"]),
);

const PLACES = new Set(
  [
    "usa", "us", "united states", "uk", "united kingdom", "england", "scotland", "wales", "ireland", "germany", "austria",
    "switzerland", "france", "belgium", "netherlands", "italy", "spain", "portugal", "greece", "poland", "czechia",
    "czech republic", "czechoslovakia", "hungary", "romania", "yugoslavia", "serbia", "croatia", "slovenia", "russia",
    "ussr", "soviet union", "ukraine", "sweden", "norway", "denmark", "finland", "iceland", "canada", "mexico", "brazil",
    "argentina", "chile", "colombia", "peru", "cuba", "japan", "china", "hong kong", "taiwan", "korea", "south korea",
    "india", "iran", "israel", "turkey", "egypt", "nigeria", "senegal", "south africa", "australia", "new zealand",
    "berlin", "london", "paris", "new york", "los angeles", "tokyo", "vienna", "rome", "moscow", "san francisco",
    "west germany", "east germany", "gdr", "dach", "europe", "international", "global", "german/berlin",
  ],
);

const COLLECTION = /^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-(\d{2,5})$/;
const TIER = /^(foundation|core|complete|deep(?: canon| \/ personal)?|canon|general canon|alternative expansion|canon backbone|scene \/ global expansion|milestone)(?:[\s-]+([\d,]+|[ivx]+))?$/i;
/** Prefixes written with a dash ("audio-Strong"); colon prefixes ("read: Skim") need no list. */
const DASH_PREFIXES = new Set(["audio", "priority", "difficulty", "relevance"]);
const NARRATION = new Set(["unabridged narration", "abridged", "full cast / ensemble", "author-read", "dramatized", "dramatised"]);
const LIST = /^to [a-z]+$/i;
const PREFIXED = /^([a-z][a-z ]{1,20}?)\s*(?::\s*|-)(\S.*)$/i;
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const TIER_ORDER = ["milestone", "foundation", "core", "canon", "canon backbone", "deep", "deep canon", "deep / personal", "complete", "general canon", "alternative expansion", "scene / global expansion"];

const title = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function classifyTag(tag: string): ClassifiedTag {
  const value = tag.trim();
  const lower = value.toLowerCase();
  const plain = (facet: TagFacet, rank = 0): ClassifiedTag => ({ tag, facet, group: facet, label: value, rank });

  if (LIST.test(value)) return plain("Lists");
  const tier = TIER.exec(value);
  if (tier) {
    const base = TIER_ORDER.indexOf(tier[1].toLowerCase());
    const step = tier[2] ? (ROMAN[tier[2].toLowerCase()] ?? Number(tier[2].replace(/,/g, ""))) : 0;
    return plain("Tier", base * 10_000 + step);
  }
  const collection = COLLECTION.exec(lower);
  if (collection && Number(collection[1]) >= 20) return plain("Collection");
  if (NARRATION.has(lower)) return plain("Narration");
  if (LANGUAGES.has(lower)) return plain("Language");
  if (PLACES.has(lower)) return plain("Place");
  const prefixed = PREFIXED.exec(value);
  if (prefixed) {
    const prefix = prefixed[1].trim().toLowerCase();
    const rest = prefixed[2].trim();
    const number = Number(rest);
    if (prefix === "priority") {
      const named = ["essential", "high", "medium", "low"].indexOf(rest.toLowerCase());
      return { tag, facet: "Priority", group: "Priority", label: rest, rank: Number.isFinite(number) ? -number : named >= 0 ? named - 100 : 0 };
    }
    if (!value.includes(":") && !DASH_PREFIXES.has(prefix)) return plain("Topics");
    if (prefix === "relevance") {
      const named = ["very high", "high", "medium", "low"].indexOf(rest.toLowerCase());
      return { tag, facet: "Prefixed", group: "Relevance", label: rest, rank: named };
    }
    if (prefix === "difficulty")
      return { tag, facet: "Difficulty", group: "Difficulty", label: rest, rank: Number.isFinite(number) ? number : 0 };
    if (/^[a-z]+$/.test(prefix))
      return { tag, facet: "Prefixed", group: title(prefix), label: rest, rank: Number.isFinite(number) ? number : 0 };
  }
  return plain("Topics");
}

export interface FacetGroup {
  facet: TagFacet;
  group: string;
  tags: Array<ClassifiedTag & { count: number }>;
}

/** Groups tag counts by facet. A prefix only forms its own group when it has two or more values. */
export function groupTagFacets(facets: Array<{ tag: string; count: number }>): FacetGroup[] {
  const groups = new Map<string, FacetGroup>();
  const classified = facets.map((facet) => ({ ...classifyTag(facet.tag), count: facet.count }));
  const prefixSizes = new Map<string, number>();
  for (const entry of classified)
    if (entry.facet === "Prefixed") prefixSizes.set(entry.group, (prefixSizes.get(entry.group) ?? 0) + 1);
  for (const raw of classified) {
    const entry = raw.facet === "Prefixed" && (prefixSizes.get(raw.group) ?? 0) < 2
      ? { ...raw, facet: "Topics" as const, group: "Topics", label: raw.tag, rank: 0 }
      : raw;
    const key = `${entry.facet}:${entry.group}`;
    const group = groups.get(key) ?? { facet: entry.facet, group: entry.group, tags: [] };
    group.tags.push(entry);
    groups.set(key, group);
  }
  const ordered = [...groups.values()];
  for (const group of ordered)
    group.tags.sort((a, b) =>
      group.facet === "Topics" || group.facet === "Language" || group.facet === "Place" || group.facet === "Lists" || group.facet === "Narration"
        ? b.count - a.count || a.label.localeCompare(b.label)
        : a.rank - b.rank || a.label.localeCompare(b.label, undefined, { numeric: true }),
    );
  return ordered.sort(
    (a, b) => FACET_ORDER.indexOf(a.facet) - FACET_ORDER.indexOf(b.facet) || a.group.localeCompare(b.group),
  );
}

/** Group key a tag's selection is combined under: OR inside an exclusive group, AND across groups. */
export function selectionGroup(tag: string): string | null {
  const entry = classifyTag(tag);
  return EXCLUSIVE_FACETS.has(entry.facet) ? `${entry.facet}:${entry.group}` : null;
}
