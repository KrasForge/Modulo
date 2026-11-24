// Cross-feed deduplication for the Daily Briefing: stories from different sources about the same event
// (three outlets covering one clinical trial) collapse into one primary card with "+N sources".
//
// Two signals decide whether two stories (from different sources, within 48 hours) are the same:
// - a 64-bit SimHash of title and lead paragraph catches near-identical copies (syndication, reposts);
// - a TF-IDF vector of title (weighted up) and lead, compared by cosine, catches the same event worded
//   differently. Words frequent across the current briefing and dates get little or no weight, so
//   names ("Optimizely", "VX-880", "Myanmar") decide, not "november" or "trump".
// - across languages, multilingual sentence embeddings (server-side, see useStoryEmbeddings) combined
//   with rare names, which are written the same in every language (Myanmar, Kraftwerk, COP31): meaning
//   alone mixes up "same topic" and "same story", names alone join unrelated stories about one country.
// A cluster grows around its earliest story, which stays the primary card (and keeps its reviewed state).
import type { Signal, Story } from './model';

export const DEDUPE_WINDOW_HOURS = 48;
const LEAD_WORDS = 60;
/** Cosine similarity of the TF-IDF vectors above which two stories count as the same. */
export const COSINE_THRESHOLD = 0.32;
const MAX_CLUSTER = 8;

const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its just more most new not of on or our out over said says she so than that the their them then there these they this to up was we were what when where which who will with would you your about after also amid against all any back before being between both during each even first get gets got here him just like make many may much must now off once only other own same should since some still such take than through too under until us very via was way well while why year years ' +
  'der die das und ist nicht mit von den dem des ein eine einer eines zu im auf für als auch es sich wie bei aus nach vor über um durch le la les des et en du un une pour dans est que qui sur par').split(' '));

// Feed text often arrives with HTML entities ("R&#252;stungsfirma", "&#8217;").
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') { const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)); return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : match; }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}
/** Title and lead (first 60 words of the body) as the embedding input, entities decoded. */
export const storyText = (story: Story) => {
  const title = decodeEntities(story.title);
  const lead = decodeEntities(story.signals.map((signal) => signal.body).find(Boolean) ?? '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).slice(0, LEAD_WORDS).join(' ');
  return { title, lead, text: `${title}. ${lead}` };
};

const normalize = (text: string) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const stem = (word: string) => word.length > 5 ? word.replace(/(ings|ing|edly|ed|es|s)$/, '') : word;
/** Words of a text without stop words, lightly stemmed; numbers kept (trial phases, doses, years). */
export function words(text: string): string[] {
  return normalize(text).replace(/<[^>]+>/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !STOP.has(word)).map(stem);
}

// Two independent 32-bit FNV-1a hashes make one 64-bit feature hash.
function hash32(text: string, seed: number): number {
  let value = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 16777619) >>> 0;
  value ^= value >>> 13; value = Math.imul(value, 0x5bd1e995) >>> 0; value ^= value >>> 15;
  return value >>> 0;
}
export interface Fingerprint { high: number; low: number; distinctive: Set<string>; titleWords: Set<string> }

export function fingerprint(title: string, lead: string): Fingerprint {
  const titleWords = words(title);
  const leadWords = words(lead).slice(0, LEAD_WORDS);
  const weights = new Map<string, number>();
  const add = (feature: string, weight: number) => weights.set(feature, (weights.get(feature) ?? 0) + weight);
  titleWords.forEach((word, index) => { add(word, 3); if (titleWords[index + 1]) add(`${word} ${titleWords[index + 1]}`, 2); });
  leadWords.forEach((word, index) => { add(word, 1); if (leadWords[index + 1]) add(`${word} ${leadWords[index + 1]}`, 1); });
  const sums = new Array<number>(64).fill(0);
  for (const [feature, weight] of weights) {
    const parts = [hash32(feature, 2166136261), hash32(feature, 0x9747b28c)];
    for (let bit = 0; bit < 64; bit += 1) sums[bit] += (parts[bit >> 5] >>> (bit & 31)) & 1 ? weight : -weight;
  }
  let high = 0; let low = 0;
  for (let bit = 0; bit < 32; bit += 1) { if (sums[bit] > 0) high |= 1 << bit; if (sums[bit + 32] > 0) low |= 1 << bit; }
  const distinctive = new Set([...titleWords, ...leadWords].filter((word) => /\d/.test(word) || word.length >= 6));
  return { high: high >>> 0, low: low >>> 0, distinctive, titleWords: new Set(titleWords) };
}

// Dates and generic calendar words would join unrelated round-ups ("The Week Observed: November 13").
const DATE_WORD = /^(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|januar|februar|marz|juni|juli|oktober|dezember|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|week|weekly|daily|newsletter|edition|issue|review|roundup|(19|20)\d\d|\d{1,2}(st|nd|rd|th)?)$/;
/** Sparse TF-IDF vectors (title words count three times), normalised, with document frequency over the given texts. */
export function tfidf(texts: { title: string; lead: string }[]): Map<string, number>[] {
  const counts = texts.map(({ title, lead }) => {
    const tf = new Map<string, number>();
    for (const word of words(title)) if (!DATE_WORD.test(word)) tf.set(word, (tf.get(word) ?? 0) + 3);
    for (const word of words(lead).slice(0, LEAD_WORDS)) if (!DATE_WORD.test(word)) tf.set(word, (tf.get(word) ?? 0) + 1);
    return tf;
  });
  const df = new Map<string, number>();
  for (const tf of counts) for (const word of tf.keys()) df.set(word, (df.get(word) ?? 0) + 1);
  const total = Math.max(texts.length, 2);
  return counts.map((tf) => {
    const vector = new Map<string, number>();
    let norm = 0;
    for (const [word, count] of tf) { const weight = (1 + Math.log(count)) * Math.log(1 + total / (df.get(word) ?? 1)); vector.set(word, weight); norm += weight * weight; }
    norm = Math.sqrt(norm) || 1;
    for (const [word, weight] of vector) vector.set(word, weight / norm);
    return vector;
  });
}
export function cosine(a: Map<string, number>, b: Map<string, number>): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let sum = 0; for (const [word, weight] of small) sum += weight * (large.get(word) ?? 0);
  return sum;
}

const popcount = (value: number) => { let count = 0; let rest = value >>> 0; while (rest) { rest &= rest - 1; count += 1; } return count; };
export const hamming = (a: Fingerprint, b: Fingerprint) => popcount(a.high ^ b.high) + popcount(a.low ^ b.low);
const shared = (a: Set<string>, b: Set<string>) => { let count = 0; for (const word of a) if (b.has(word)) count += 1; return count; };
const jaccard = (a: Set<string>, b: Set<string>) => { const both = shared(a, b); const union = a.size + b.size - both; return union ? both / union : 0; };

/** Near-identical copies by fingerprint (same or almost the same title and lead). */
export function nearCopy(a: Fingerprint, b: Fingerprint): boolean {
  if (jaccard(a.titleWords, b.titleWords) >= 0.6 && Math.min(a.titleWords.size, b.titleWords.size) >= 3) return true;
  return hamming(a, b) <= 10 && shared(a.distinctive, b.distinctive) >= 3;
}
interface Item { print: Fingerprint; vector: Map<string, number> }
/** Whether two stories are the same: a near-identical copy, or the same event worded differently. */
export const sameStory = (a: Item, b: Item, threshold = COSINE_THRESHOLD) => nearCopy(a.print, b.print) || cosine(a.vector, b.vector) >= threshold;

// ── Names (language-independent evidence) ─────────────────────────────────
const NAME_STOP = new Set('the a an and or but in on at to of for with from by as is are was were be it its this that these those how why what when where who which new our your my we you they he she der die das ein eine und le la les un une des du et il elle dans pour sur ce cette mr ms dr us uk eu ai could would should will can may'.split(' '));
const nameKey = (word: string) => normalize(word).replace(/['’]s$/, '');
/** Capitalised words inside sentences, words with digits, acronyms; "COP 31" also as "cop31", "Berlin-Mitte" also as "berlin". */
export function capitalised(text: string, skipFirst = true): Set<string> {
  const out = new Set<string>();
  for (const sentence of text.split(/(?<=[.!?:;])\s+/)) {
    const tokens = sentence.match(/[\p{L}\p{N}'’-]+/gu) ?? [];
    tokens.forEach((raw, index) => {
      const word = raw.replace(/^['’-]+|['’-]+$/g, '');
      const isName = (/\d/.test(word) && /\p{L}/u.test(word)) || (word.length >= 3 && word === word.toUpperCase() && /\p{L}/u.test(word)) || (/^\p{Lu}/u.test(word) && (index > 0 || !skipFirst));
      if (!isName) return;
      const keys = [word, ...(word.includes('-') ? word.split('-') : [])];
      const next = tokens[index + 1];
      if (next && /^\d{1,4}$/.test(next) && /^\p{L}+$/u.test(word)) keys.push(`${word}${next}`);
      for (const key of keys.map(nameKey)) if (key.length >= 3 && !NAME_STOP.has(key)) out.add(key);
    });
  }
  return out;
}

// ── Semantic rules (with embeddings) ───────────────────────────────────────
/** Meaning similarity alone, high enough to be the same story. */
export const SEMANTIC_ALONE = 0.8;
/** Meaning similarity that, with one shared rare name, is the same story. */
export const SEMANTIC_WITH_NAME = 0.62;
/** Meaning similarity that, with two rare names in both headlines, is the same story (cross-lingual headlines). */
export const SEMANTIC_WITH_HEADLINE_NAMES = 0.45;
const dot = (a: Float32Array, b: Float32Array) => { let sum = 0; for (let index = 0; index < Math.min(a.length, b.length); index += 1) sum += a[index] * b[index]; return sum; };
interface Semantic { embedding?: Float32Array; names: Set<string>; titleNames: Set<string> }
export function semanticSame(a: Semantic, b: Semantic, rare: (name: string) => boolean, rareHeadline: (name: string) => boolean): boolean {
  if (!a.embedding || !b.embedding) return false;
  const similarity = dot(a.embedding, b.embedding);
  if (similarity >= SEMANTIC_ALONE) return true;
  if (similarity >= SEMANTIC_WITH_NAME && [...a.names].some((name) => b.names.has(name) && rare(name))) return true;
  if (similarity >= SEMANTIC_WITH_HEADLINE_NAMES && [...a.titleNames].filter((name) => b.titleNames.has(name) && a.names.has(name) && b.names.has(name) && rareHeadline(name)).length >= 2) return true;
  return false;
}

/** Where a signal comes from (feed name, newsletter sender, page host), for "+N sources". */
export const originOf = (signal: Signal) => signal.origin || (() => { try { return new URL(signal.url).hostname.replace(/^www\./, ''); } catch { return signal.source; } })();
const timeOf = (signal: Signal) => Date.parse(signal.date) || Date.parse(signal.ingestedAt ?? '') || 0;
const storyTime = (story: Story) => Math.min(...story.signals.map(timeOf).map((value) => value || Infinity));

export interface DedupedStory extends Story { /** Signals of the collapsed stories, primary's excluded. */ coverage: Signal[]; /** Other sources covering it. */ extraSources: string[] }

/**
 * Collapses stories from different sources about the same event. Only stories within 48 hours of the
 * primary (the earliest) are compared, and only if they come from a source the cluster lacks.
 */
export function collapseStories(stories: Story[], embeddings?: Map<string, Float32Array>, windowHours = DEDUPE_WINDOW_HOURS): DedupedStory[] {
  const window = windowHours * 3_600_000;
  const texts = stories.map(storyText);
  const vectors = tfidf(texts);
  // Names: capitalised inside the lead's sentences, or headline words that are rare overall (title case
  // would otherwise turn "Nuclear" or "Troops" into names).
  const leadNames = texts.map((text) => capitalised(text.lead));
  const titleNames = texts.map((text) => capitalised(text.title, false));
  const seen = new Map<string, number>();
  [...leadNames, ...titleNames].forEach((set) => set.forEach((name) => seen.set(name, (seen.get(name) ?? 0) + 1)));
  const names = leadNames.map((lead, index) => new Set([...lead, ...[...titleNames[index]].filter((name) => lead.has(name) || (seen.get(name) ?? 0) <= 2)]));
  const df = new Map<string, number>();
  names.forEach((set) => set.forEach((name) => df.set(name, (df.get(name) ?? 0) + 1)));
  const rare = (name: string) => (df.get(name) ?? 0) <= Math.max(3, Math.floor(stories.length * 0.01));
  const rareHeadline = (name: string) => (df.get(name) ?? 0) <= Math.max(3, Math.floor(stories.length * 0.02));
  const ordered = stories.map((story, index) => ({ story, time: storyTime(story), print: fingerprint(texts[index].title, texts[index].lead), vector: vectors[index],
    embedding: embeddings?.get(story.key), names: names[index], titleNames: titleNames[index] }))
    .sort((a, b) => (Number.isFinite(a.time) ? a.time : Infinity) - (Number.isFinite(b.time) ? b.time : Infinity));
  const clusters: { primary: (typeof ordered)[number]; members: (typeof ordered)[number][]; origins: Set<string> }[] = [];
  for (const entry of ordered) {
    const origins = new Set(entry.story.signals.map(originOf));
    // The server's event clusters (FeedTriage.java) join directly, also two articles from one feed.
    const serverCluster = entry.story.signals.find((signal) => signal.clusterId)?.clusterId;
    const joined = serverCluster ? clusters.find((cluster) => [cluster.primary, ...cluster.members].some((member) => member.story.signals.some((signal) => signal.clusterId === serverCluster))) : undefined;
    const home = joined ?? (Number.isFinite(entry.time) ? clusters.find((cluster) => Number.isFinite(cluster.primary.time) && Math.abs(entry.time - cluster.primary.time) <= window
      && cluster.members.length + 1 < MAX_CLUSTER && ![...origins].some((origin) => cluster.origins.has(origin))
      && [cluster.primary, ...cluster.members].some((member) => sameStory(member, entry) || semanticSame(member, entry, rare, rareHeadline))) : undefined);
    if (home) { home.members.push(entry); origins.forEach((origin) => home.origins.add(origin)); }
    else clusters.push({ primary: entry, members: [], origins });
  }
  const order = new Map(stories.map((story, index) => [story.key, index]));
  return clusters.map(({ primary, members, origins }) => {
    const coverage = members.flatMap((member) => member.story.signals);
    const primaryOrigins = new Set(primary.story.signals.map(originOf));
    return { ...primary.story, signals: [...primary.story.signals, ...coverage], coverage, extraSources: [...origins].filter((origin) => !primaryOrigins.has(origin)) };
  }).sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
}
