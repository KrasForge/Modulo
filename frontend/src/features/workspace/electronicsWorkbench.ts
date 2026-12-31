import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';

export const ELECTRONICS_STORE_KEY = 'modulo-electronics-workbench-v1';
export const ELECTRONICS_PROJECT_TYPES = ['Circuit', 'Module', 'Instrument', 'Controller', 'Repair', 'Tool'] as const;
export const ELECTRONICS_PROJECT_STATUSES = ['Idea', 'Specification', 'Research', 'Prototype', 'Schematic', 'PCB', 'Assembly', 'Bring-up', 'Testing', 'Enclosure', 'Done', 'Archived'] as const;
export const PART_CATEGORIES = ['Resistor', 'Capacitor', 'Diode', 'Transistor', 'IC', 'Connector', 'Switch', 'Potentiometer', 'PCB', 'Mechanical', 'Consumable', 'Bench Equipment', 'Other'] as const;
export const BOM_STATUSES = ['Need', 'Ordered', 'In stock', 'Placed', 'Substituted'] as const;
export const LAB_ENTRY_TYPES = ['Design Decision', 'Prototype', 'Schematic', 'PCB', 'Assembly', 'Test', 'Firmware', 'Enclosure', 'Repair', 'Knowledge'] as const;
export const LAB_STATUSES = ['Planned', 'In progress', 'Passed', 'Failed', 'Done'] as const;

export interface ElectronicsProject { id: string; title: string; type: typeof ELECTRONICS_PROJECT_TYPES[number]; status: typeof ELECTRONICS_PROJECT_STATUSES[number]; revision: string; nextAction: string; definitionOfDone: string; repository?: string; targetDate?: string; }
export interface ElectronicsPart { id: string; name: string; category: typeof PART_CATEGORIES[number]; manufacturerPart?: string; footprint?: string; quantity: number; reorderAt: number; location: string; datasheet?: string; unitCost?: number; notes: string; /** Moisture level by J-STD-020, and the day on which the bag was opened or the part was baked. */ msl?: string; openedOn?: string; }
export interface BomItem {
  id: string; projectId: string; partId?: string; description: string; quantity: number; status: typeof BOM_STATUSES[number]; vendor?: string; orderReference?: string;
  /** Set for lines imported from a KiCad BOM: designators, value, footprint, manufacturer part number, unit price. */
  references?: string[]; value?: string; footprint?: string; mpn?: string; unitPrice?: number;
}
export interface LabEntry { id: string; projectId: string; type: typeof LAB_ENTRY_TYPES[number]; title: string; date: string; status: typeof LAB_STATUSES[number]; minutes: number; blockId?: DayBlockId; expected: string; observed: string; notes: string; }
export const FAB_HOUSES = ['JLCPCB', 'Aisler', 'PCBWay', 'OSH Park', 'Eurocircuits', 'Multi-CB', 'Other'] as const;
export const BOARD_STATUSES = ['Design', 'Pre-order check', 'Ordered', 'Shipped', 'Received', 'Assembled', 'Brought up', 'Superseded'] as const;
export interface ChecklistItem { id: string; label: string; done: boolean; }
/** A known problem on a board revision: a bodge on the board, and the revision that fixes it. */
export interface Erratum { id: string; text: string; bodge: boolean; fixedIn?: string; }
export interface BoardRevision {
  id: string; projectId?: string; board: string; revision: string; status: typeof BOARD_STATUSES[number];
  commit?: string; repository?: string; gerbers?: string; fab: typeof FAB_HOUSES[number]; quantity: number; cost?: number;
  orderedOn?: string; orderReference?: string; tracking?: string; receivedOn?: string;
  checklist: ChecklistItem[]; errata: Erratum[]; notes: string;
}
export const FPGA_TOOLCHAINS = ['Vivado', 'Quartus', 'yosys + nextpnr', 'Gowin EDA', 'Lattice Radiant', 'Other'] as const;
export const SIMULATION_STATES = ['Not run', 'Passing', 'Failing'] as const;
export interface FpgaCapacity { lut?: number; ff?: number; bram?: number; dsp?: number; }
export interface FpgaDesign { id: string; name: string; projectId?: string; device: string; toolchain: typeof FPGA_TOOLCHAINS[number]; targetMhz?: number; capacity: FpgaCapacity; notes: string; }
export interface FpgaBuild { id: string; designId: string; date: string; commit?: string; lut?: number; ff?: number; bram?: number; dsp?: number; fmax?: number; /** Worst negative slack, ns. */ slack?: number; simulation: typeof SIMULATION_STATES[number]; notes: string; }
/** Where parts are ordered, and the order value above which shipping is free (if any). */
export interface Vendor { name: string; freeShippingAt?: number; }
export interface ElectronicsData { version: 1; projects: ElectronicsProject[]; parts: ElectronicsPart[]; bom: BomItem[]; lab: LabEntry[]; boards: BoardRevision[]; fpgaDesigns: FpgaDesign[]; fpgaBuilds: FpgaBuild[]; vendors: Vendor[]; }
export const DEFAULT_VENDORS: Vendor[] = [{ name: 'Reichelt' }, { name: 'Mouser' }, { name: 'DigiKey' }, { name: 'LCSC' }];
export const emptyElectronicsData = (): ElectronicsData => ({ version: 1, projects: [], parts: [], bom: [], lab: [], boards: [], fpgaDesigns: [], fpgaBuilds: [], vendors: DEFAULT_VENDORS.map((vendor) => ({ ...vendor })) });
export const newElectronicsId = (prefix: 'project' | 'part' | 'bom' | 'lab' | 'board' | 'check' | 'erratum' | 'fpga' | 'build'): string => `electronics-${prefix}-${Math.random().toString(36).slice(2, 10)}`;
const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const optionalText = (value: unknown): string | undefined => text(value) || undefined;
const number = (value: unknown, fallback = 0): number => Number.isFinite(Number(value)) ? Number(value) : fallback;
const choice = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.includes(value as T) ? value as T : fallback;
const optionalNumber = (value: unknown): number | undefined => value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? undefined : Math.max(0, Number(value));
const blockId = (value: unknown): DayBlockId | undefined => DAY_BLOCKS.some((block) => block.id === value) ? value as DayBlockId : undefined;

export function parseElectronicsData(value: unknown): ElectronicsData {
  const raw = object(value);
  return { version: 1,
    projects: array(raw.projects).map(object).filter((item) => text(item.id) && text(item.title)).map((item) => ({ id: text(item.id), title: text(item.title), type: choice(item.type, ELECTRONICS_PROJECT_TYPES, 'Circuit'), status: choice(item.status, ELECTRONICS_PROJECT_STATUSES, 'Idea'), revision: text(item.revision) || 'A', nextAction: text(item.nextAction), definitionOfDone: text(item.definitionOfDone), repository: optionalText(item.repository), targetDate: optionalText(item.targetDate) })),
    parts: array(raw.parts).map(object).filter((item) => text(item.id) && text(item.name)).map((item) => ({ id: text(item.id), name: text(item.name), category: choice(item.category, PART_CATEGORIES, 'Other'), manufacturerPart: optionalText(item.manufacturerPart), footprint: optionalText(item.footprint), quantity: Math.max(0, number(item.quantity)), reorderAt: Math.max(0, number(item.reorderAt)), location: text(item.location), datasheet: optionalText(item.datasheet), unitCost: item.unitCost === undefined ? undefined : Math.max(0, number(item.unitCost)), notes: text(item.notes),
      ...(text(item.msl) && { msl: text(item.msl) }), ...(/^\d{4}-\d{2}-\d{2}$/.test(text(item.openedOn)) && { openedOn: text(item.openedOn) }) })),
    bom: array(raw.bom).map(object).filter((item) => text(item.id) && text(item.projectId)).map((item) => ({ id: text(item.id), projectId: text(item.projectId), partId: optionalText(item.partId), description: text(item.description), quantity: Math.max(1, number(item.quantity, 1)), status: choice(item.status, BOM_STATUSES, 'Need'), vendor: optionalText(item.vendor), orderReference: optionalText(item.orderReference),
      references: Array.isArray(item.references) ? item.references.filter((ref): ref is string => typeof ref === 'string' && ref.length > 0) : undefined,
      value: optionalText(item.value), footprint: optionalText(item.footprint), mpn: optionalText(item.mpn), unitPrice: optionalNumber(item.unitPrice) })),
    lab: array(raw.lab).map(object).filter((item) => text(item.id) && text(item.projectId) && text(item.title)).map((item) => ({ id: text(item.id), projectId: text(item.projectId), type: choice(item.type, LAB_ENTRY_TYPES, 'Prototype'), title: text(item.title), date: text(item.date), status: choice(item.status, LAB_STATUSES, 'Planned'), minutes: Math.max(0, number(item.minutes)), blockId: blockId(item.blockId), expected: text(item.expected), observed: text(item.observed), notes: text(item.notes) })),
    boards: array(raw.boards).map(object).filter((item) => text(item.id) && text(item.board)).map((item) => ({
      id: text(item.id), projectId: optionalText(item.projectId), board: text(item.board), revision: text(item.revision) || 'A', status: choice(item.status, BOARD_STATUSES, 'Design'),
      commit: optionalText(item.commit), repository: optionalText(item.repository), gerbers: optionalText(item.gerbers), fab: choice(item.fab, FAB_HOUSES, 'JLCPCB'),
      quantity: Math.max(1, Math.round(number(item.quantity, 5))), cost: optionalNumber(item.cost), orderedOn: optionalText(item.orderedOn), orderReference: optionalText(item.orderReference),
      tracking: optionalText(item.tracking), receivedOn: optionalText(item.receivedOn),
      checklist: array(item.checklist).map(object).filter((entry) => text(entry.id) && text(entry.label)).map((entry) => ({ id: text(entry.id), label: text(entry.label), done: entry.done === true })),
      errata: array(item.errata).map(object).filter((entry) => text(entry.id) && text(entry.text)).map((entry) => ({ id: text(entry.id), text: text(entry.text), bodge: entry.bodge === true, fixedIn: optionalText(entry.fixedIn) })),
      notes: text(item.notes),
    })),
    fpgaDesigns: array(raw.fpgaDesigns).map(object).filter((item) => text(item.id) && text(item.name)).map((item) => {
      const capacity = object(item.capacity);
      return { id: text(item.id), name: text(item.name), projectId: optionalText(item.projectId), device: text(item.device), toolchain: choice(item.toolchain, FPGA_TOOLCHAINS, 'Vivado'), targetMhz: optionalNumber(item.targetMhz),
        capacity: { lut: optionalNumber(capacity.lut), ff: optionalNumber(capacity.ff), bram: optionalNumber(capacity.bram), dsp: optionalNumber(capacity.dsp) }, notes: text(item.notes) };
    }),
    fpgaBuilds: array(raw.fpgaBuilds).map(object).filter((item) => text(item.id) && text(item.designId) && /^\d{4}-\d{2}-\d{2}$/.test(text(item.date))).map((item) => ({
      id: text(item.id), designId: text(item.designId), date: text(item.date), commit: optionalText(item.commit),
      lut: optionalNumber(item.lut), ff: optionalNumber(item.ff), bram: optionalNumber(item.bram), dsp: optionalNumber(item.dsp), fmax: optionalNumber(item.fmax),
      slack: item.slack === undefined || item.slack === null || item.slack === '' || !Number.isFinite(Number(item.slack)) ? undefined : Number(item.slack),
      simulation: choice(item.simulation, SIMULATION_STATES, 'Not run'), notes: text(item.notes),
    })),
    vendors: Array.isArray(raw.vendors)
      ? array(raw.vendors).map(object).filter((item) => text(item.name)).map((item) => ({ name: text(item.name), freeShippingAt: optionalNumber(item.freeShippingAt) }))
      : DEFAULT_VENDORS.map((vendor) => ({ ...vendor })),
  };
}
export const labEntriesOn = (data: ElectronicsData, date: string): LabEntry[] => data.lab.filter((item) => item.date === date).sort((a, b) => DAY_BLOCKS.findIndex((block) => block.id === a.blockId) - DAY_BLOCKS.findIndex((block) => block.id === b.blockId));
export const lowStockParts = (data: ElectronicsData): ElectronicsPart[] => data.parts.filter((item) => item.quantity <= item.reorderAt);
export const blockedBom = (data: ElectronicsData): BomItem[] => data.bom.filter((item) => ['Need', 'Ordered'].includes(item.status));
