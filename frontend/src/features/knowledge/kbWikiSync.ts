/**
 * ADR-009 (MODULO-214): KB-scoped Wiki folder grouping, fenced `noesis:managed` region
 * parsing/diffing, non-destructive incremental sync planning, custody-propagated
 * Public Garden visibility gating, and batch `wiki_sync` Inbox proposal cards.
 */
import type { InboxCard } from '../approvals/inboxCards';

export type KbCustodyClass =
  | 'public_reference'
  | 'topical_corpus'
  | 'engagement_airgap'
  | 'owner_private';

export type WikiPageArchetype = 'index' | 'entity' | 'cluster' | 'contradictions';

export type WikiSyncActionKind = 'create' | 'update' | 'unchanged' | 'conflict';

export const BLOCKED_CUSTODY_CLASSES: ReadonlySet<KbCustodyClass> = new Set<KbCustodyClass>([
  'engagement_airgap',
  'owner_private',
]);

export interface ManagedBlock {
  section: string;
  sha256: string;
  /** Exact inner body between the start and end fence comments (trimmed of outer fence newlines). */
  content: string;
  /** Full raw text from `<!-- noesis:managed:start ... -->` through `<!-- noesis:managed:end -->`. */
  raw: string;
  startIndex: number;
  endIndex: number;
}

export interface ParsedWikiPage {
  moduloSchema: string | null;
  kbId: string | null;
  kbTitle: string | null;
  kbSnapshotSha256: string | null;
  entityId: string | null;
  entityKind: string | null;
  decimalDivision: string | null;
  custodyClass: KbCustodyClass | null;
  visibility: string | null;
  publicGardenBlocked: boolean;
  allowPublicGardenExport: boolean | null;
  archetype: WikiPageArchetype;
  managedBlocks: ManagedBlock[];
  hasUnclosedManagedFence: boolean;
  frontmatterRaw: string;
  bodyWithoutFrontmatter: string;
}

export interface ExistingWikiNote {
  noteId: number;
  title: string;
  markdown: string;
  version: number;
  visibility?: string | null;
  custodyClass?: KbCustodyClass | null;
  publicGardenBlocked?: boolean;
}

export interface CompiledWikiPage {
  slug: string;
  title: string;
  markdown: string;
  kbId: string;
  kbTitle?: string;
  custodyClass: KbCustodyClass;
  archetype?: WikiPageArchetype;
  decimalDivision?: string;
}

export interface WikiSyncPagePlan {
  slug: string;
  title: string;
  kbId: string;
  archetype: WikiPageArchetype;
  action: WikiSyncActionKind;
  existingNoteId: number | null;
  expectedVersion: number | null;
  mergedMarkdown: string;
  existingMarkdown: string | null;
  upstreamMarkdown: string;
  managedDigestBefore: string | null;
  managedDigestAfter: string | null;
  humanSectionsPreserved: boolean;
  conflictReasons: string[];
  diffLines: string[];
  custodyBlockedFromGarden: boolean;
}

export interface WikiSyncPlan {
  kbId: string;
  kbTitle: string;
  custodyClass: KbCustodyClass;
  custodyBlockedFromGarden: boolean;
  pages: WikiSyncPagePlan[];
  creates: number;
  updates: number;
  unchanged: number;
  conflicts: number;
  /** Exact count of note revisions that applying this plan will create (0 when all pages are unchanged/conflicted). */
  revisionsToCreate: number;
  snapshotSha256: string;
}

export interface WikiSyncPageSummary {
  slug: string;
  title: string;
  archetype: WikiPageArchetype;
  action: WikiSyncActionKind;
  existingNoteId: number | null;
  expectedVersion: number | null;
  managedDigestBefore: string | null;
  managedDigestAfter: string | null;
  humanSectionsPreserved: boolean;
  conflictReasons: string[];
  diffLines: string[];
}

export interface WikiSyncInboxCardPayload extends Record<string, unknown> {
  kbId: string;
  kbTitle: string;
  custodyClass: KbCustodyClass;
  custodyBlockedFromGarden: boolean;
  creates: number;
  updates: number;
  unchanged: number;
  conflicts: number;
  revisionsToCreate: number;
  pages: WikiSyncPageSummary[];
  actions: ('APPROVED' | 'REJECTED')[];
}

export interface WikiSyncInboxProposalCard extends InboxCard {
  kind: 'wiki_sync';
  source: 'noesis';
  payload: WikiSyncInboxCardPayload;
}

export interface KbWikiFolderEntry {
  noteId: number;
  title: string;
  kbId: string;
  archetype: WikiPageArchetype;
  entityId: string | null;
  entityKind: string | null;
  decimalDivision: string | null;
  custodyClass: KbCustodyClass;
  custodyBlockedFromGarden: boolean;
  version: number;
}

export interface KbWikiFolder {
  kbId: string;
  kbTitle: string;
  custodyClass: KbCustodyClass;
  custodyBlockedFromGarden: boolean;
  notes: KbWikiFolderEntry[];
  countsByArchetype: Record<WikiPageArchetype, number>;
}

// ── Synchronous FIPS 180-4 SHA-256 (zero external runtime dependencies) ─────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const utf8 = new TextEncoder().encode(text);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

// ── Frontmatter & managed block parsing ────────────────────────────────────

const FRONTMATTER_RE = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m;
const MANAGED_START_RE = /<!--\s*noesis:managed:start\b([^>]*?)-->/g;
const MANAGED_END_RE = /<!--\s*noesis:managed:end\s*-->/g;

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function normalizeManagedContent(content: string): string {
  return normalizeLineEndings(content).trim();
}

/** Builds a canonical fenced `noesis:managed` Markdown block with an exact SHA-256 digest. */
export function buildManagedBlock(section: string, innerMarkdown: string): string {
  const normalized = normalizeManagedContent(innerMarkdown);
  const digest = sha256Hex(normalized);
  return `<!-- noesis:managed:start section="${section}" sha256="${digest}" -->\n${normalized}\n<!-- noesis:managed:end -->`;
}

function parseFrontmatterField(frontmatter: string, key: string): string | null {
  const re = new RegExp(`^[ \\t]*["']?${key}["']?[ \\t]*:[ \\t]*["']?([^"'#\\r\\n]*?)["']?[ \\t]*(?:#.*)?$`, 'im');
  const match = re.exec(frontmatter);
  return match ? match[1].trim() : null;
}

function parseCustodyClass(raw: string | null | undefined): KbCustodyClass | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (
    lower === 'public_reference'
    || lower === 'topical_corpus'
    || lower === 'engagement_airgap'
    || lower === 'owner_private'
  ) {
    return lower;
  }
  return null;
}

function parseBoolField(raw: string | null): boolean | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  return null;
}

function inferArchetype(title: string | undefined, explicitArchetype: string | null, entityId: string | null): WikiPageArchetype {
  const explicit = explicitArchetype?.trim().toLowerCase();
  if (explicit === 'index' || explicit === 'entity' || explicit === 'cluster' || explicit === 'contradictions') {
    return explicit;
  }
  const lowerTitle = (title ?? '').toLowerCase();
  if (lowerTitle.includes('contradictions') || lowerTitle.includes('abstentions')) return 'contradictions';
  if (lowerTitle.startsWith('cluster:') || lowerTitle.includes('— cluster')) return 'cluster';
  if (lowerTitle.includes('— index') || lowerTitle.endsWith(' index') || (lowerTitle.startsWith('kb:') && !entityId)) {
    return 'index';
  }
  return 'entity';
}

function parseFenceAttr(attrs: string, name: string): string {
  const quoted = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
  if (quoted) return quoted[1].trim();
  const single = new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(attrs);
  if (single) return single[1].trim();
  const bare = new RegExp(`\\b${name}\\s*=\\s*([^\\s>]+)`, 'i').exec(attrs);
  return bare ? bare[1].trim() : '';
}

export function extractManagedBlocks(markdown: string): { blocks: ManagedBlock[]; hasUnclosed: boolean } {
  const normalized = normalizeLineEndings(markdown);
  const blocks: ManagedBlock[] = [];
  let hasUnclosed = false;

  MANAGED_START_RE.lastIndex = 0;
  let startMatch: RegExpExecArray | null;
  while ((startMatch = MANAGED_START_RE.exec(normalized)) !== null) {
    const startIndex = startMatch.index;
    const afterStart = startIndex + startMatch[0].length;
    MANAGED_END_RE.lastIndex = afterStart;
    const endMatch = MANAGED_END_RE.exec(normalized);
    if (!endMatch) {
      hasUnclosed = true;
      break;
    }
    const endIndex = endMatch.index + endMatch[0].length;
    const attrs = startMatch[1] ?? '';
    const section = parseFenceAttr(attrs, 'section') || `managed_${blocks.length}`;
    const sha256 = parseFenceAttr(attrs, 'sha256').toLowerCase();
    const content = normalized.slice(afterStart, endMatch.index);
    const raw = normalized.slice(startIndex, endIndex);
    blocks.push({ section, sha256, content, raw, startIndex, endIndex });
    MANAGED_START_RE.lastIndex = endIndex;
  }

  return { blocks, hasUnclosed };
}

export function parseWikiPage(markdown: string, title?: string): ParsedWikiPage {
  const normalized = normalizeLineEndings(markdown ?? '');
  const fmMatch = FRONTMATTER_RE.exec(normalized);
  const frontmatterRaw = fmMatch ? fmMatch[1] : '';
  const bodyWithoutFrontmatter = fmMatch ? normalized.slice(fmMatch[0].length) : normalized;

  const moduloSchema = parseFrontmatterField(frontmatterRaw, 'modulo_schema');
  const kbId = parseFrontmatterField(frontmatterRaw, 'kb_id');
  const kbTitle = parseFrontmatterField(frontmatterRaw, 'kb_title');
  const kbSnapshotSha256 = parseFrontmatterField(frontmatterRaw, 'kb_snapshot_sha256');
  const entityId = parseFrontmatterField(frontmatterRaw, 'entity_id');
  const entityKind = parseFrontmatterField(frontmatterRaw, 'entity_kind');
  const decimalDivision = parseFrontmatterField(frontmatterRaw, 'decimal_division');
  const custodyClass = parseCustodyClass(parseFrontmatterField(frontmatterRaw, 'custody_class'));
  const visibility = parseFrontmatterField(frontmatterRaw, 'visibility');
  const explicitBlocked = parseBoolField(parseFrontmatterField(frontmatterRaw, 'public_garden_blocked'));
  const allowPublicGardenExport = parseBoolField(
    parseFrontmatterField(frontmatterRaw, 'allow_public_garden_export')
    ?? parseFrontmatterField(frontmatterRaw, 'allow_garden_export'),
  );
  const explicitArchetype = parseFrontmatterField(frontmatterRaw, 'wiki_archetype');

  const publicGardenBlocked = explicitBlocked === true
    || allowPublicGardenExport === false
    || visibility?.toLowerCase() === 'private_vault'
    || (custodyClass !== null && BLOCKED_CUSTODY_CLASSES.has(custodyClass));

  const { blocks, hasUnclosed } = extractManagedBlocks(normalized);

  return {
    moduloSchema,
    kbId,
    kbTitle,
    kbSnapshotSha256,
    entityId,
    entityKind,
    decimalDivision,
    custodyClass,
    visibility,
    publicGardenBlocked,
    allowPublicGardenExport,
    archetype: inferArchetype(title, explicitArchetype, entityId),
    managedBlocks: blocks,
    hasUnclosedManagedFence: hasUnclosed,
    frontmatterRaw,
    bodyWithoutFrontmatter,
  };
}

// ── Custody-propagated Public Garden visibility gate ───────────────────────

export interface CustodyGateCandidate {
  markdown?: string | null;
  visibility?: string | null;
  custodyClass?: KbCustodyClass | null;
  publicGardenBlocked?: boolean;
  allowPublicGardenExport?: boolean | null;
}

/**
 * Unconditional ADR-009 §5.1 custody gate: returns `true` whenever a note belongs to
 * `engagement_airgap` or `owner_private`, declares `visibility: private_vault`, or sets
 * `public_garden_blocked: true` / `allow_public_garden_export: false`.
 */
export function isCustodyBlockedFromPublicGarden(note: CustodyGateCandidate): boolean {
  if (note.publicGardenBlocked === true || note.allowPublicGardenExport === false) return true;
  if (note.custodyClass && BLOCKED_CUSTODY_CLASSES.has(note.custodyClass)) return true;
  if (note.visibility && note.visibility.trim().toLowerCase() === 'private_vault') return true;
  if (note.markdown) {
    const parsed = parseWikiPage(note.markdown);
    if (parsed.publicGardenBlocked) return true;
  }
  return false;
}

/**
 * Filters a set of notes for `GET /api/garden/site.zip` export:
 * - Blocks all `engagement_airgap` / `owner_private` / `private_vault` / `public_garden_blocked` notes unconditionally.
 * - Allows only notes explicitly declared `public_garden` (and not contradicted by frontmatter).
 */
export function filterPublicGardenNotes<T extends CustodyGateCandidate>(
  notes: readonly T[],
): { eligible: T[]; blocked: T[] } {
  const eligible: T[] = [];
  const blocked: T[] = [];
  for (const note of notes) {
    if (isCustodyBlockedFromPublicGarden(note)) {
      blocked.push(note);
      continue;
    }
    const parsed = note.markdown ? parseWikiPage(note.markdown) : null;
    const declared: string[] = [];
    if (note.visibility) declared.push(note.visibility.trim());
    if (parsed?.visibility) declared.push(parsed.visibility.trim());
    if (declared.length > 0 && declared.every((v) => v === 'public_garden')) {
      eligible.push(note);
    } else {
      blocked.push(note);
    }
  }
  return { eligible, blocked };
}

/**
 * Enforces ADR-009 §5.1 frontmatter custody headers on compiled Markdown:
 * `engagement_airgap` and `owner_private` KBs always receive `visibility: private_vault`
 * and `public_garden_blocked: true`.
 */
export function enforceCustodyFrontmatter(markdown: string, custodyClass: KbCustodyClass): string {
  const normalized = normalizeLineEndings(markdown);
  if (!BLOCKED_CUSTODY_CLASSES.has(custodyClass)) return normalized;
  const fmMatch = FRONTMATTER_RE.exec(normalized);
  if (!fmMatch) {
    return `---\nmodulo_schema: noesis.wiki-page.v1\ncustody_class: ${custodyClass}\nvisibility: private_vault\npublic_garden_blocked: true\n---\n${normalized}`;
  }
  let header = fmMatch[1].replace(/\n+$/, '');
  const upsert = (key: string, value: string) => {
    const re = new RegExp(`^[ \\t]*${key}[ \\t]*:.*$`, 'im');
    if (re.test(header)) {
      header = header.replace(re, `${key}: ${value}`);
    } else {
      header = `${header}\n${key}: ${value}`;
    }
  };
  upsert('custody_class', custodyClass);
  upsert('visibility', 'private_vault');
  upsert('public_garden_blocked', 'true');
  return `---\n${header}\n---\n${normalized.slice(fmMatch[0].length)}`;
}

// ── Non-destructive fenced managed region diff & sync planner ──────────────

function computeLineDiff(before: string, after: string): string[] {
  const oldLines = normalizeLineEndings(before).split('\n');
  const newLines = normalizeLineEndings(after).split('\n');
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  const diff: string[] = [];
  for (const line of oldLines) {
    if (!newSet.has(line)) diff.push(`- ${line}`);
  }
  for (const line of newLines) {
    if (!oldSet.has(line)) diff.push(`+ ${line}`);
  }
  return diff;
}

function digestOfBlocks(blocks: readonly ManagedBlock[]): string | null {
  if (blocks.length === 0) return null;
  return sha256Hex(
    blocks.map((block) => `${block.section}:${sha256Hex(normalizeManagedContent(block.content))}`).join('\n'),
  );
}

function isManagedBlockIntact(block: ManagedBlock): boolean {
  if (!block.sha256) return false;
  if (!/^[0-9a-f]{16,64}$/i.test(block.sha256)) return false;
  const actual = sha256Hex(normalizeManagedContent(block.content));
  return actual.startsWith(block.sha256.toLowerCase());
}

function mergeManagedFrontmatter(existingMarkdown: string, upstreamMarkdown: string, custodyClass: KbCustodyClass): string {
  const existingNorm = normalizeLineEndings(existingMarkdown);
  const upstreamParsed = parseWikiPage(upstreamMarkdown);
  const fmMatch = FRONTMATTER_RE.exec(existingNorm);
  if (!fmMatch) return enforceCustodyFrontmatter(existingNorm, custodyClass);

  let header = fmMatch[1].replace(/\n+$/, '');
  if (upstreamParsed.kbSnapshotSha256) {
    const re = /^[ \t]*kb_snapshot_sha256[ \t]*:.*$/im;
    if (re.test(header)) {
      header = header.replace(re, `kb_snapshot_sha256: ${upstreamParsed.kbSnapshotSha256}`);
    } else {
      header = `${header}\nkb_snapshot_sha256: ${upstreamParsed.kbSnapshotSha256}`;
    }
  }
  const updated = `---\n${header}\n---\n${existingNorm.slice(fmMatch[0].length)}`;
  return enforceCustodyFrontmatter(updated, custodyClass);
}

function spliceManagedBlocks(existingMarkdown: string, upstreamBlocks: readonly ManagedBlock[]): string {
  const normalized = normalizeLineEndings(existingMarkdown);
  const { blocks: existingBlocks } = extractManagedBlocks(normalized);
  const upstreamBySection = new Map<string, ManagedBlock>();
  for (const block of upstreamBlocks) upstreamBySection.set(block.section, block);

  // Replace existing managed blocks back-to-front so string offsets stay exact,
  // preserving 100% of human-authored sections outside the fenced comments.
  let result = normalized;
  const replacedSections = new Set<string>();
  for (let i = existingBlocks.length - 1; i >= 0; i--) {
    const existing = existingBlocks[i];
    const replacement = upstreamBySection.get(existing.section);
    if (!replacement) continue;
    replacedSections.add(existing.section);
    result = `${result.slice(0, existing.startIndex)}${replacement.raw}${result.slice(existing.endIndex)}`;
  }

  // Append any brand-new managed sections without disturbing existing human prose.
  const newBlocks = upstreamBlocks.filter((block) => !replacedSections.has(block.section));
  if (newBlocks.length > 0) {
    const suffix = result.endsWith('\n') ? '\n' : '\n\n';
    result = `${result}${suffix}${newBlocks.map((b) => b.raw).join('\n\n')}\n`;
  }
  return result;
}

function matchExistingNote(
  page: CompiledWikiPage,
  upstreamParsed: ParsedWikiPage,
  existingNotes: readonly ExistingWikiNote[],
): ExistingWikiNote | undefined {
  const normalizedTitle = page.title.trim().toLowerCase();
  const byTitle = existingNotes.find((note) => note.title.trim().toLowerCase() === normalizedTitle);
  if (byTitle) return byTitle;
  if (upstreamParsed.entityId) {
    return existingNotes.find((note) => parseWikiPage(note.markdown, note.title).entityId === upstreamParsed.entityId);
  }
  return undefined;
}

export interface PlanKbWikiSyncInput {
  kbId: string;
  kbTitle?: string;
  custodyClass: KbCustodyClass;
  compiledPages: readonly CompiledWikiPage[];
  existingNotes: readonly ExistingWikiNote[];
}

/**
 * Deterministic non-destructive KB-to-Modulo Wiki sync planner (ADR-009 §5.1, §5.4):
 * - Unchanged managed SHA-256 -> `unchanged` (0 writes, 0 extra note revisions).
 * - Intact managed block + updated upstream -> `update` splicing ONLY managed fences and preserving 100% of human prose.
 * - Human edit inside a managed block (SHA mismatch or broken fence) -> `conflict` diff card (never silently overwrites).
 * - Missing note -> `create` with custody-propagated visibility headers enforced.
 */
export function planKbWikiSync(input: PlanKbWikiSyncInput): WikiSyncPlan {
  const custodyBlocked = BLOCKED_CUSTODY_CLASSES.has(input.custodyClass);
  const pages: WikiSyncPagePlan[] = [];

  for (const page of input.compiledPages) {
    const guardedUpstream = enforceCustodyFrontmatter(page.markdown, input.custodyClass);
    const upstreamParsed = parseWikiPage(guardedUpstream, page.title);
    const archetype = page.archetype ?? upstreamParsed.archetype;
    const upstreamDigest = digestOfBlocks(upstreamParsed.managedBlocks);
    const existing = matchExistingNote(page, upstreamParsed, input.existingNotes);

    if (!existing) {
      pages.push({
        slug: page.slug,
        title: page.title,
        kbId: input.kbId,
        archetype,
        action: 'create',
        existingNoteId: null,
        expectedVersion: null,
        mergedMarkdown: guardedUpstream,
        existingMarkdown: null,
        upstreamMarkdown: guardedUpstream,
        managedDigestBefore: null,
        managedDigestAfter: upstreamDigest,
        humanSectionsPreserved: true,
        conflictReasons: [],
        diffLines: computeLineDiff('', guardedUpstream),
        custodyBlockedFromGarden: custodyBlocked || upstreamParsed.publicGardenBlocked,
      });
      continue;
    }

    const existingParsed = parseWikiPage(existing.markdown, existing.title);
    const existingDigest = digestOfBlocks(existingParsed.managedBlocks);
    const conflictReasons: string[] = [];

    if (existingParsed.hasUnclosedManagedFence) {
      conflictReasons.push('Unclosed <!-- noesis:managed:start --> fence detected in existing note.');
    }
    for (const block of existingParsed.managedBlocks) {
      if (!isManagedBlockIntact(block)) {
        conflictReasons.push(
          `Managed block "${block.section}" was modified locally (expected sha256 prefix ${block.sha256 || 'missing'}).`,
        );
      }
    }

    if (conflictReasons.length > 0) {
      const existingManagedText = existingParsed.managedBlocks.map((b) => b.content).join('\n');
      const upstreamManagedText = upstreamParsed.managedBlocks.map((b) => b.content).join('\n');
      pages.push({
        slug: page.slug,
        title: page.title,
        kbId: input.kbId,
        archetype,
        action: 'conflict',
        existingNoteId: existing.noteId,
        expectedVersion: existing.version,
        mergedMarkdown: existing.markdown,
        existingMarkdown: existing.markdown,
        upstreamMarkdown: guardedUpstream,
        managedDigestBefore: existingDigest,
        managedDigestAfter: upstreamDigest,
        humanSectionsPreserved: true,
        conflictReasons,
        diffLines: computeLineDiff(existingManagedText, upstreamManagedText),
        custodyBlockedFromGarden: custodyBlocked || existingParsed.publicGardenBlocked,
      });
      continue;
    }

    const custodyAlreadySatisfied = !custodyBlocked || existingParsed.publicGardenBlocked;
    const digestsMatch = existingDigest !== null && upstreamDigest !== null
      ? existingDigest === upstreamDigest
      : normalizeLineEndings(existing.markdown).trim() === normalizeLineEndings(guardedUpstream).trim();

    if (digestsMatch && custodyAlreadySatisfied) {
      pages.push({
        slug: page.slug,
        title: page.title,
        kbId: input.kbId,
        archetype,
        action: 'unchanged',
        existingNoteId: existing.noteId,
        expectedVersion: existing.version,
        mergedMarkdown: existing.markdown,
        existingMarkdown: existing.markdown,
        upstreamMarkdown: guardedUpstream,
        managedDigestBefore: existingDigest,
        managedDigestAfter: upstreamDigest,
        humanSectionsPreserved: true,
        conflictReasons: [],
        diffLines: [],
        custodyBlockedFromGarden: custodyBlocked || existingParsed.publicGardenBlocked,
      });
      continue;
    }

    const spliced = spliceManagedBlocks(existing.markdown, upstreamParsed.managedBlocks);
    const merged = mergeManagedFrontmatter(spliced, guardedUpstream, input.custodyClass);
    const existingManagedText = existingParsed.managedBlocks.map((b) => b.content).join('\n');
    const upstreamManagedText = upstreamParsed.managedBlocks.map((b) => b.content).join('\n');

    pages.push({
      slug: page.slug,
      title: page.title,
      kbId: input.kbId,
      archetype,
      action: 'update',
      existingNoteId: existing.noteId,
      expectedVersion: existing.version,
      mergedMarkdown: merged,
      existingMarkdown: existing.markdown,
      upstreamMarkdown: guardedUpstream,
      managedDigestBefore: existingDigest,
      managedDigestAfter: upstreamDigest,
      humanSectionsPreserved: true,
      conflictReasons: [],
      diffLines: computeLineDiff(existingManagedText || existing.markdown, upstreamManagedText || merged),
      custodyBlockedFromGarden: custodyBlocked || parseWikiPage(merged, page.title).publicGardenBlocked,
    });
  }

  const creates = pages.filter((p) => p.action === 'create').length;
  const updates = pages.filter((p) => p.action === 'update').length;
  const unchanged = pages.filter((p) => p.action === 'unchanged').length;
  const conflicts = pages.filter((p) => p.action === 'conflict').length;
  const revisionsToCreate = creates + updates;

  const snapshotSha256 = sha256Hex(
    JSON.stringify({
      kbId: input.kbId,
      custodyClass: input.custodyClass,
      pages: pages.map((p) => ({
        slug: p.slug,
        action: p.action,
        expectedVersion: p.expectedVersion,
        managedDigestAfter: p.managedDigestAfter,
      })),
    }),
  );

  return {
    kbId: input.kbId,
    kbTitle: input.kbTitle?.trim() || input.kbId,
    custodyClass: input.custodyClass,
    custodyBlockedFromGarden: custodyBlocked,
    pages,
    creates,
    updates,
    unchanged,
    conflicts,
    revisionsToCreate,
    snapshotSha256,
  };
}

// ── Batch `wiki_sync` Inbox proposal card builder ──────────────────────────

export function buildWikiSyncInboxCard(
  plan: WikiSyncPlan,
  options: { createdAt?: string; externalId?: string; id?: string } = {},
): WikiSyncInboxProposalCard {
  const timestamp = options.createdAt ?? new Date().toISOString();
  const externalId = options.externalId ?? `wiki_sync:${plan.kbId}:${plan.snapshotSha256.slice(0, 12)}`;
  const id = options.id ?? `card-${externalId}`;

  const summaryParts = [
    `${plan.creates} new`,
    `${plan.updates} updated`,
    `${plan.unchanged} unchanged (0 revisions)`,
  ];
  if (plan.conflicts > 0) summaryParts.push(`${plan.conflicts} conflict${plan.conflicts === 1 ? '' : 's'} require review`);
  if (plan.custodyBlockedFromGarden) summaryParts.push(`custody: ${plan.custodyClass} (Public Garden blocked)`);

  const payload: WikiSyncInboxCardPayload = {
    kbId: plan.kbId,
    kbTitle: plan.kbTitle,
    custodyClass: plan.custodyClass,
    custodyBlockedFromGarden: plan.custodyBlockedFromGarden,
    creates: plan.creates,
    updates: plan.updates,
    unchanged: plan.unchanged,
    conflicts: plan.conflicts,
    revisionsToCreate: plan.revisionsToCreate,
    pages: plan.pages.map((p) => ({
      slug: p.slug,
      title: p.title,
      archetype: p.archetype,
      action: p.action,
      existingNoteId: p.existingNoteId,
      expectedVersion: p.expectedVersion,
      managedDigestBefore: p.managedDigestBefore,
      managedDigestAfter: p.managedDigestAfter,
      humanSectionsPreserved: p.humanSectionsPreserved,
      conflictReasons: p.conflictReasons,
      diffLines: p.diffLines,
    })),
    actions: ['APPROVED', 'REJECTED'],
  };

  return {
    id,
    source: 'noesis',
    externalId,
    kind: 'wiki_sync',
    title: `Wiki sync: ${plan.kbTitle} (${plan.kbId})`,
    summary: summaryParts.join(' · '),
    artifactRef: `noesis://kb/${plan.kbId}/wiki-sync/${plan.snapshotSha256.slice(0, 12)}`,
    artifactSha256: plan.snapshotSha256,
    payload,
    revision: 1,
    state: 'OPEN',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

// ── KB-scoped Wiki folder grouping ─────────────────────────────────────────

const ARCHETYPE_ORDER: Record<WikiPageArchetype, number> = {
  index: 0,
  entity: 1,
  cluster: 2,
  contradictions: 3,
};

/**
 * Groups Modulo notes compiled from Noesis KBs (`modulo_schema: noesis.wiki-page.v1` or `kb_id` frontmatter)
 * into deterministic KB-scoped folders for `Knowledge` (`Alt+4`).
 */
export function groupNotesIntoKbWikiFolders(notes: readonly ExistingWikiNote[]): KbWikiFolder[] {
  const byKb = new Map<string, { kbTitle: string; custodyClass: KbCustodyClass; blocked: boolean; entries: KbWikiFolderEntry[] }>();

  for (const note of notes) {
    const parsed = parseWikiPage(note.markdown, note.title);
    if (!parsed.kbId && parsed.moduloSchema !== 'noesis.wiki-page.v1') continue;
    const kbId = parsed.kbId ?? 'main';
    const custodyClass: KbCustodyClass = note.custodyClass ?? parsed.custodyClass ?? 'topical_corpus';
    const custodyBlocked = isCustodyBlockedFromPublicGarden({
      markdown: note.markdown,
      visibility: note.visibility ?? parsed.visibility,
      custodyClass,
      publicGardenBlocked: note.publicGardenBlocked ?? parsed.publicGardenBlocked,
    });

    let bucket = byKb.get(kbId);
    if (!bucket) {
      bucket = {
        kbTitle: parsed.kbTitle ?? kbId,
        custodyClass,
        blocked: custodyBlocked,
        entries: [],
      };
      byKb.set(kbId, bucket);
    } else {
      if (parsed.kbTitle && bucket.kbTitle === kbId) bucket.kbTitle = parsed.kbTitle;
      if (custodyBlocked) bucket.blocked = true;
      if (BLOCKED_CUSTODY_CLASSES.has(custodyClass)) bucket.custodyClass = custodyClass;
    }

    bucket.entries.push({
      noteId: note.noteId,
      title: note.title,
      kbId,
      archetype: parsed.archetype,
      entityId: parsed.entityId,
      entityKind: parsed.entityKind,
      decimalDivision: parsed.decimalDivision,
      custodyClass,
      custodyBlockedFromGarden: custodyBlocked,
      version: note.version,
    });
  }

  return [...byKb.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kbId, bucket]) => {
      const sorted = [...bucket.entries].sort(
        (a, b) => ARCHETYPE_ORDER[a.archetype] - ARCHETYPE_ORDER[b.archetype] || a.title.localeCompare(b.title),
      );
      const countsByArchetype: Record<WikiPageArchetype, number> = {
        index: 0,
        entity: 0,
        cluster: 0,
        contradictions: 0,
      };
      for (const entry of sorted) countsByArchetype[entry.archetype] += 1;
      return {
        kbId,
        kbTitle: bucket.kbTitle,
        custodyClass: bucket.custodyClass,
        custodyBlockedFromGarden: bucket.blocked,
        notes: sorted,
        countsByArchetype,
      };
    });
}
