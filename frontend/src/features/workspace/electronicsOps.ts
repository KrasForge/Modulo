import { parseCsv } from './finance';
import {
  newElectronicsId,
  type BoardRevision,
  type BomItem,
  type ElectronicsData,
  type ElectronicsPart,
  type Erratum,
  type FpgaBuild,
  type FpgaDesign,
} from './electronicsWorkbench';

/**
 * Board revisions and fab orders, KiCad BOM import with stock matching and
 * per-vendor shopping lists, and FPGA build tracking. Pure functions over
 * the electronics store.
 */

// ── Board revisions ────────────────────────────────────────────────────────

export const DEFAULT_BOARD_CHECKLIST = [
  'ERC clean',
  'DRC clean against the fab’s design rules',
  'Footprints checked against datasheets',
  'Pin 1 and polarity marks on the silkscreen',
  '3D and mechanical fit checked (holes, connectors, enclosure)',
  'BOM matches the schematic (MPNs, DNP)',
  'Board name, revision and date on the silkscreen',
  'Test points on power rails and key signals',
  'Gerbers and drill files reviewed in a viewer',
];

/** A → B → … → Z → AA. Numeric revisions count up. */
export function nextRevision(revision: string): string {
  if (/^\d+$/.test(revision)) return String(Number(revision) + 1);
  const letters = revision.toUpperCase().replace(/[^A-Z]/g, '') || 'A';
  const chars = letters.split('');
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    if (chars[index] !== 'Z') { chars[index] = String.fromCharCode(chars[index].charCodeAt(0) + 1); return chars.join(''); }
    chars[index] = 'A';
  }
  return `A${chars.join('')}`;
}

export function boardRevisions(data: ElectronicsData, board: string): BoardRevision[] {
  return data.boards.filter((item) => item.board.toLowerCase() === board.toLowerCase()).sort((a, b) => revisionOrder(a.revision) - revisionOrder(b.revision));
}
const revisionOrder = (revision: string): number => /^\d+$/.test(revision) ? Number(revision) : revision.toUpperCase().split('').reduce((sum, char) => sum * 26 + (char.charCodeAt(0) - 64), 0);

export function boardNames(data: ElectronicsData): string[] {
  return [...new Set(data.boards.map((item) => item.board))].sort((a, b) => a.localeCompare(b));
}

export function newBoardRevision(board: string, revision = 'A', projectId?: string): BoardRevision {
  return {
    id: newElectronicsId('board'), projectId, board, revision, status: 'Design', fab: 'JLCPCB', quantity: 5, notes: '',
    checklist: DEFAULT_BOARD_CHECKLIST.map((label) => ({ id: newElectronicsId('check'), label, done: false })), errata: [],
  };
}

/**
 * Start the next revision of a board: same fab, quantity and project, a fresh
 * checklist, and every erratum not yet fixed carried over as a to-do — the
 * new revision is where it should get fixed.
 */
export function spinRevision(data: ElectronicsData, fromId: string): { data: ElectronicsData; revision?: BoardRevision } {
  const from = data.boards.find((item) => item.id === fromId);
  if (!from) return { data };
  const existing = new Set(boardRevisions(data, from.board).map((item) => item.revision.toUpperCase()));
  let revision = nextRevision(from.revision);
  while (existing.has(revision.toUpperCase())) revision = nextRevision(revision);
  const next: BoardRevision = {
    ...newBoardRevision(from.board, revision, from.projectId), fab: from.fab, quantity: from.quantity, repository: from.repository,
    errata: openErrata(data, from.board).map((erratum) => ({ ...erratum, id: newElectronicsId('erratum'), bodge: false, text: `From rev ${from.revision}: ${erratum.text}` })),
  };
  return { data: { ...data, boards: [...data.boards, next] }, revision: next };
}

/** Errata on any revision of a board that no later revision marks as fixed. */
export function openErrata(data: ElectronicsData, board: string): Erratum[] {
  const revisions = boardRevisions(data, board);
  return revisions.flatMap((item) => item.errata.filter((erratum) => !erratum.fixedIn && !erratum.text.startsWith('From rev ')));
}

export const checklistDone = (board: BoardRevision): boolean => board.checklist.length > 0 && board.checklist.every((item) => item.done);

// ── KiCad BOM import ───────────────────────────────────────────────────────

export interface KicadBomLine { references: string[]; value: string; footprint: string; quantity: number; mpn?: string; manufacturer?: string; lcsc?: string; }

const norm = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const COLUMNS: Record<string, string[]> = {
  references: ['reference', 'references', 'ref', 'refs', 'designator', 'designators', 'refdes'],
  value: ['value', 'val', 'comment'],
  footprint: ['footprint', 'package'],
  quantity: ['qty', 'quantity', 'quantityperpcb', 'count'],
  dnp: ['dnp', 'donotpopulate', 'excludefrombom', 'dnf'],
  mpn: ['mpn', 'manufacturerpartnumber', 'manufacturerpart', 'mfrpart', 'mfrno', 'mfr', 'partnumber', 'manfpartnumber', 'mfgpartnumber'],
  manufacturer: ['manufacturer', 'manufacturername', 'mfg', 'manf'],
  lcsc: ['lcsc', 'lcscpart', 'lcscpartnumber', 'lcscpartno'],
};

/** Parse a KiCad BOM CSV (built-in BOM export or a BOM plugin). DNP lines are skipped. */
export function parseKicadBom(text: string): { lines: KicadBomLine[]; errors: string[] } {
  const rows = parseCsv(text);
  const headerIndex = rows.findIndex((row) => row.some((cell) => COLUMNS.references.includes(norm(cell))));
  if (headerIndex < 0) return { lines: [], errors: ['No “Reference” column found. Export the BOM from KiCad as CSV with at least Reference, Value and Footprint.'] };
  const header = rows[headerIndex].map(norm);
  const column = (key: string) => header.findIndex((cell) => COLUMNS[key].includes(cell));
  const index = Object.fromEntries(Object.keys(COLUMNS).map((key) => [key, column(key)])) as Record<string, number>;
  const lines: KicadBomLine[] = [];
  const errors: string[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const cell = (key: string) => index[key] >= 0 ? (row[index[key]] ?? '').trim() : '';
    const references = cell('references').split(/[\s,;]+/).filter(Boolean);
    if (!references.length) continue;
    const dnp = cell('dnp').toLowerCase();
    if (dnp && !['', '0', 'no', 'false', '-'].includes(dnp)) continue;
    const quantity = Number(cell('quantity')) || references.length;
    lines.push({ references, value: cell('value'), footprint: cell('footprint'), quantity, mpn: cell('mpn') || undefined, manufacturer: cell('manufacturer') || undefined, lcsc: cell('lcsc') || undefined });
  }
  if (!lines.length) errors.push('The file has a header but no component lines.');
  return { lines, errors };
}

const shortFootprint = (footprint: string): string => footprint.includes(':') ? footprint.split(':').slice(1).join(':') : footprint;

/** Stock part for a BOM line: same MPN, else same value and footprint. */
export function matchPart(parts: ElectronicsPart[], line: Pick<KicadBomLine, 'mpn' | 'value' | 'footprint'>): ElectronicsPart | undefined {
  if (line.mpn) {
    const byMpn = parts.find((part) => part.manufacturerPart && norm(part.manufacturerPart) === norm(line.mpn!));
    if (byMpn) return byMpn;
  }
  const footprint = norm(shortFootprint(line.footprint));
  return parts.find((part) => {
    const partFootprint = norm(shortFootprint(part.footprint ?? ''));
    const valueMatches = norm(part.name) === norm(line.value) || norm(part.name).startsWith(norm(line.value)) && norm(line.value).length >= 3;
    return valueMatches && (!footprint || !partFootprint || partFootprint === footprint);
  });
}

export interface BomImportResult { data: ElectronicsData; lines: number; matched: number; short: number; }

/**
 * Replace a project's imported BOM lines with a new KiCad export (manual BOM
 * lines stay). Quantities are per board × boards to build; each line is
 * matched to stock, priced from it, and marked In stock or Need.
 */
export function importKicadBom(data: ElectronicsData, projectId: string, lines: KicadBomLine[], boards = 1): BomImportResult {
  const kept = data.bom.filter((item) => item.projectId !== projectId || !item.references);
  let matched = 0;
  let short = 0;
  const imported: BomItem[] = lines.map((line) => {
    const part = matchPart(data.parts, line);
    const quantity = line.quantity * Math.max(1, boards);
    if (part) matched += 1;
    const enough = !!part && part.quantity >= quantity;
    if (!enough) short += 1;
    return {
      id: newElectronicsId('bom'), projectId, partId: part?.id,
      description: [line.value, shortFootprint(line.footprint)].filter(Boolean).join(' · ') || line.references.join(' '),
      quantity, status: enough ? 'In stock' : 'Need', vendor: line.lcsc ? 'LCSC' : undefined,
      references: line.references, value: line.value || undefined, footprint: line.footprint || undefined, mpn: line.mpn ?? line.lcsc, unitPrice: part?.unitCost,
    };
  });
  return { data: { ...data, bom: [...kept, ...imported] }, lines: imported.length, matched, short };
}

export interface ProjectCost { total: number; unpriced: number; lines: number; }

export function projectCost(data: ElectronicsData, projectId: string): ProjectCost {
  const lines = data.bom.filter((item) => item.projectId === projectId);
  let total = 0;
  let unpriced = 0;
  for (const item of lines) {
    const price = item.unitPrice ?? data.parts.find((part) => part.id === item.partId)?.unitCost;
    if (price === undefined) unpriced += 1; else total += price * item.quantity;
  }
  return { total: Math.round(total * 100) / 100, unpriced, lines: lines.length };
}

export interface Shortage { part?: ElectronicsPart; description: string; mpn?: string; needed: number; inStock: number; missing: number; projects: string[]; }

/** What open BOM lines need beyond current stock, summed across projects per part. */
export function shortages(data: ElectronicsData): Shortage[] {
  const open = data.bom.filter((item) => item.status === 'Need' || item.status === 'Ordered');
  const groups = new Map<string, Shortage>();
  for (const item of open) {
    const part = data.parts.find((candidate) => candidate.id === item.partId);
    const key = part ? `part:${part.id}` : `line:${norm(item.mpn ?? item.description)}`;
    const project = data.projects.find((candidate) => candidate.id === item.projectId)?.title ?? 'Unknown project';
    const current = groups.get(key) ?? { part, description: part?.name ?? item.description, mpn: part?.manufacturerPart ?? item.mpn, needed: 0, inStock: part?.quantity ?? 0, missing: 0, projects: [] };
    current.needed += item.quantity;
    if (!current.projects.includes(project)) current.projects.push(project);
    groups.set(key, current);
  }
  return [...groups.values()].map((group) => ({ ...group, missing: Math.max(0, group.needed - group.inStock) })).filter((group) => group.missing > 0).sort((a, b) => b.missing - a.missing);
}

export interface CartLine { description: string; mpn?: string; quantity: number; unitPrice?: number; projects: string[]; bomIds: string[]; }
export interface VendorCart { vendor: string; lines: CartLine[]; subtotal: number; unpriced: number; freeShippingAt?: number; /** Still to add for free shipping; 0 once reached. */ toFreeShipping?: number; }

/** One cart per vendor from BOM lines still needed, merged by part number. */
export function vendorCarts(data: ElectronicsData): VendorCart[] {
  const carts = new Map<string, Map<string, CartLine>>();
  for (const item of data.bom.filter((entry) => entry.status === 'Need')) {
    const part = data.parts.find((candidate) => candidate.id === item.partId);
    const vendor = item.vendor || 'Unassigned';
    const mpn = item.mpn ?? part?.manufacturerPart;
    const key = norm(mpn ?? item.description);
    // Only what stock does not cover; lines already covered are not ordered.
    const missing = part ? Math.max(0, item.quantity - Math.max(0, part.quantity)) : item.quantity;
    if (missing === 0) continue;
    const project = data.projects.find((candidate) => candidate.id === item.projectId)?.title ?? 'Unknown project';
    const cart = carts.get(vendor) ?? new Map<string, CartLine>();
    const line = cart.get(key) ?? { description: part?.name ?? item.description, mpn, quantity: 0, unitPrice: item.unitPrice ?? part?.unitCost, projects: [], bomIds: [] };
    line.quantity += missing;
    if (!line.projects.includes(project)) line.projects.push(project);
    line.bomIds.push(item.id);
    cart.set(key, line);
    carts.set(vendor, cart);
  }
  return [...carts.entries()].map(([vendor, cart]) => {
    const lines = [...cart.values()].sort((a, b) => a.description.localeCompare(b.description));
    const subtotal = Math.round(lines.reduce((sum, line) => sum + (line.unitPrice ?? 0) * line.quantity, 0) * 100) / 100;
    const freeShippingAt = data.vendors.find((item) => item.name === vendor)?.freeShippingAt;
    return {
      vendor, lines, subtotal, unpriced: lines.filter((line) => line.unitPrice === undefined).length, freeShippingAt,
      toFreeShipping: freeShippingAt === undefined ? undefined : Math.max(0, Math.round((freeShippingAt - subtotal) * 100) / 100),
    };
  }).sort((a, b) => (a.vendor === 'Unassigned' ? 1 : 0) - (b.vendor === 'Unassigned' ? 1 : 0) || b.subtotal - a.subtotal);
}

const csvCell = (value: string): string => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** Part number and quantity first: the two columns every vendor's BOM upload asks to map. */
export function cartCsv(cart: VendorCart): string {
  const rows = [['Manufacturer Part Number', 'Quantity', 'Description', 'Projects']];
  for (const line of cart.lines) rows.push([line.mpn ?? '', String(line.quantity), line.description, line.projects.join('; ')]);
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}

/** Mark a cart's lines as ordered, with the order reference. */
export function markCartOrdered(data: ElectronicsData, cart: VendorCart, orderReference?: string): ElectronicsData {
  const ids = new Set(cart.lines.flatMap((line) => line.bomIds));
  return { ...data, bom: data.bom.map((item) => ids.has(item.id) ? { ...item, status: 'Ordered', orderReference: orderReference || item.orderReference, vendor: item.vendor ?? (cart.vendor === 'Unassigned' ? undefined : cart.vendor) } : item) };
}

// ── FPGA builds ────────────────────────────────────────────────────────────

export type Resource = 'lut' | 'ff' | 'bram' | 'dsp';
export const RESOURCES: Array<{ key: Resource; label: string }> = [{ key: 'lut', label: 'LUT' }, { key: 'ff', label: 'FF' }, { key: 'bram', label: 'BRAM' }, { key: 'dsp', label: 'DSP' }];

export function designBuilds(data: ElectronicsData, designId: string): FpgaBuild[] {
  return data.fpgaBuilds.filter((build) => build.designId === designId).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Percent of the device used per resource; undefined when the count or capacity is unknown. */
export function utilisation(design: FpgaDesign, build: FpgaBuild): Record<Resource, number | undefined> {
  const percent = (used?: number, capacity?: number) => used === undefined || !capacity ? undefined : Math.round((used / capacity) * 1000) / 10;
  return { lut: percent(build.lut, design.capacity.lut), ff: percent(build.ff, design.capacity.ff), bram: percent(build.bram, design.capacity.bram), dsp: percent(build.dsp, design.capacity.dsp) };
}

/** Timing is met when slack is non-negative, or Fmax reaches the target clock. */
export function timingMet(design: FpgaDesign, build: FpgaBuild): boolean | undefined {
  if (build.slack !== undefined) return build.slack >= 0;
  if (build.fmax !== undefined && design.targetMhz !== undefined) return build.fmax >= design.targetMhz;
  return undefined;
}

export interface BuildCheck { met?: boolean; fmaxDrop?: number; lutGrowth?: number; }

/** Compare the latest build with the previous one: Fmax lost (%) and LUTs added (%). */
export function latestBuildCheck(data: ElectronicsData, design: FpgaDesign): BuildCheck | undefined {
  const builds = designBuilds(data, design.id);
  const latest = builds.at(-1);
  if (!latest) return undefined;
  const previous = builds.at(-2);
  const change = (now?: number, before?: number) => now === undefined || !before ? undefined : Math.round(((now - before) / before) * 1000) / 10;
  const fmaxChange = change(latest.fmax, previous?.fmax);
  return { met: timingMet(design, latest), fmaxDrop: fmaxChange !== undefined && fmaxChange < 0 ? -fmaxChange : undefined, lutGrowth: change(latest.lut, previous?.lut) };
}

export function removeDesign(data: ElectronicsData, designId: string): ElectronicsData {
  return { ...data, fpgaDesigns: data.fpgaDesigns.filter((item) => item.id !== designId), fpgaBuilds: data.fpgaBuilds.filter((item) => item.designId !== designId) };
}
