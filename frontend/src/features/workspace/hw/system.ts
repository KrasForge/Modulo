import type { Block, Evidence, GateReview, Rtl } from './hwApi';

export interface Placed { block: Block; depth: number; leaf: boolean }
/** Blocks in the order of the tree. A block whose parent is gone stands at the top. */
export function treeOf(blocks: readonly Block[]): Placed[] {
  const ids = new Set(blocks.map((one) => one.block_id)), found: Placed[] = [];
  const walk = (parent: string | null, depth: number) => blocks.filter((one) => (one.parent_id && ids.has(one.parent_id) ? one.parent_id : null) === parent).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
    .forEach((block) => { found.push({ block, depth, leaf: !blocks.some((one) => one.parent_id === block.block_id) }); walk(block.block_id, depth + 1); });
  walk(null, 0);
  return found;
}

/** Pairs of blocks whose registers would answer at the same address. A block may lie inside its parent. */
export function overlaps(blocks: readonly Block[]): [Block, Block][] {
  const mapped = blocks.filter((one) => one.address_base !== null && one.address_size !== null), byId = new Map(blocks.map((one) => [one.block_id, one]));
  const inside = (one: Block, other: Block) => { for (let at = one.parent_id ? byId.get(one.parent_id) : undefined; at; at = at.parent_id ? byId.get(at.parent_id) : undefined) if (at === other) return true; return false; };
  return mapped.flatMap((a, i) => mapped.slice(i + 1).filter((b) => !inside(a, b) && !inside(b, a) && a.address_base! < b.address_base! + b.address_size! && b.address_base! < a.address_base! + a.address_size!).map((b) => [a, b] as [Block, Block]));
}

// -------------------------------------------------------------- interfaces

export interface Meeting { power: string[]; bus: string[]; signal: string[]; cdc: string[]; /** Two voltages, or null. */ mismatch: string | null }
export interface Dsm { names: string[]; notes: string[]; cells: Map<string, Meeting> }
const at = (a: number, b: number) => `${Math.min(a, b)} ${Math.max(a, b)}`;
export const meeting = (dsm: Dsm, a: number, b: number) => dsm.cells.get(at(a, b));

/** The block that stands for a sheet or an instance, by its path, code or name. */
const blockOf = (blocks: readonly Block[], name: string) => { const last = name.split('/').filter(Boolean).pop()?.toLowerCase() ?? ''; return last ? blocks.find((one) => [one.rdl_or_sheet_path, one.rdl_or_sheet_path.split(/[/#]/).pop() ?? '', one.code, one.name].some((own) => own.toLowerCase() === last)) : undefined; };

const finish = (dsm: Dsm, blocks: readonly Block[]): Dsm => {
  const own = dsm.names.map((name) => blockOf(blocks, name));
  for (const [key, cell] of dsm.cells) {
    const [a, b] = key.split(' ').map((one) => own[Number(one)]);
    // A shared supply is no mismatch. A signal between two voltages is one, until somebody shifts its level.
    if (a?.voltage_domain && b?.voltage_domain && a.voltage_domain.toLowerCase() !== b.voltage_domain.toLowerCase() && cell.bus.length + cell.signal.length + cell.cdc.length) cell.mismatch = `${a.voltage_domain} to ${b.voltage_domain}`;
  }
  return dsm;
};
const empty = (): Meeting => ({ power: [], bus: [], signal: [], cdc: [], mismatch: null });

export interface Netlist { components: number; nets: number; sheets: { name: string; components: number }[]; shared: { net: string; kind: 'power' | 'bus' | 'signal'; sheets: string[] }[] }
export function sheetsDsm(netlist: Netlist, blocks: readonly Block[]): Dsm {
  const names = netlist.sheets.map((one) => one.name), cells = new Map<string, Meeting>();
  for (const { net, kind, sheets } of netlist.shared) sheets.forEach((one, i) => sheets.slice(i + 1).forEach((other) => {
    const a = names.indexOf(one), b = names.indexOf(other);
    if (a < 0 || b < 0) return;
    const cell = cells.get(at(a, b)) ?? empty();
    cell[kind].push(net); cells.set(at(a, b), cell);
  }));
  return finish({ names, notes: netlist.sheets.map((one) => `${one.components} parts`), cells }, blocks);
}
export function rtlDsm({ matrix }: Pick<Rtl, 'matrix'>, blocks: readonly Block[]): Dsm {
  return finish({ names: matrix.blocks, notes: matrix.blocks.map((_, i) => [matrix.modules[i], matrix.clocks[i]].filter(Boolean).join(', ')), cells: new Map(matrix.couplings.map(({ a, b, kind, signals }) => [at(a, b), { ...empty(), [kind]: signals }])) }, blocks);
}

// ---------------------------------------------------------------- revisions

/** One figure of the whole product at each gate that was passed, oldest first. */
export function trendOf(reviews: readonly GateReview[], block: string, metric: string): { name: string; value: number }[] {
  return [...reviews].sort((a, b) => a.decided_at.localeCompare(b.decided_at)).flatMap((one) => {
    const row = (one.package_json.budgets as { block_id: string; metric: string; current: number | null }[] | undefined)?.find((each) => each.block_id === block && each.metric === metric);
    return typeof row?.current === 'number' ? [{ name: `Rev ${one.revision}, ${one.gate.replace('_', ' ')}`, value: row.current }] : [];
  });
}

// ------------------------------------------------------------------- timing

export interface Timing { clocks: { name: string; achieved_mhz: number; constraint_mhz?: number }[]; paths: { from: string; to: string; delay_ns?: number; slack_ns?: number; levels?: number; clock?: string }[]; utilization: Record<string, { used: number; available: number }>; wns_ns?: number; tns_ns?: number; whs_ns?: number; failing_endpoints?: number }
/** The newest report of each name, newest first. */
export function newest<S>(evidence: readonly Evidence<S>[]): Evidence<S>[] {
  const seen = new Set<string>();
  return [...evidence].sort((a, b) => b.created_at.localeCompare(a.created_at)).filter((one) => { const key = `${one.kind} ${one.name}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

/** Clocks that lost more than 5 % against the best earlier report of the same name. */
export function slower(all: readonly Evidence<Timing>[], current: Evidence<Timing>): { clock: string; before: number; now: number }[] {
  const earlier = all.filter((one) => one.name === current.name && one.created_at < current.created_at);
  return current.summary.clocks.flatMap(({ name, achieved_mhz }) => {
    const best = Math.max(0, ...earlier.flatMap((one) => one.summary.clocks.filter((clock) => clock.name === name).map((clock) => clock.achieved_mhz)));
    return best > 0 && achieved_mhz < best * 0.95 - 1e-9 ? [{ clock: name, before: best, now: achieved_mhz }] : [];
  });
}
