import { randomId } from '../../lib/randomId';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import { addDays } from './planner';

/**
 * Household store behind the Home tabs: maintenance with recurring schedules
 * and a service log, a searchable inventory with warranties and insured
 * value, utility meters with consumption and bill projection, rent or
 * ownership (incl. the German service-charge statement rules), personal
 * documents with expiry, an emergency sheet with an emergency-supplies
 * checklist, and household supplies with reorder points.
 *
 * Derived values — next due dates, warranty and renewal alerts, consumption,
 * projected bills, statement deadlines — are computed, never stored.
 */

export const HOUSEHOLD_NAMESPACE = 'household';
export const HOUSEHOLD_SCHEMA = 'modulo.workspace.household';

// ── Types ──────────────────────────────────────────────────────────────────

export const DEFAULT_ROOMS = ['Kitchen', 'Living room', 'Bedroom', 'Bathroom', 'Hallway', 'Office', 'Basement', 'Attic', 'Garage', 'Garden', 'Balcony'] as const;

export const RECURRENCE_UNITS = ['days', 'weeks', 'months', 'years'] as const;
export type RecurrenceUnit = typeof RECURRENCE_UNITS[number];
export interface Recurrence { every: number; unit: RecurrenceUnit; }

export interface MaintenanceTask {
  id: string;
  title: string;
  room?: string;
  /** Inventory item the task is for (boiler, dishwasher…). */
  itemId?: string;
  /** Null for one-off jobs. */
  recurrence: Recurrence | null;
  nextDue: string;
  provider?: string;
  notes?: string;
  /** Day block, to show the job in the calendar on its due day. */
  blockId?: DayBlockId;
  templateId?: string;
  active: boolean;
}

export interface MaintenanceEntry { id: string; taskId: string; date: string; cost?: number; doneBy?: string; note?: string; receiptIds: number[]; }

export const ITEM_CATEGORIES = ['Electronics', 'Appliance', 'Furniture', 'Kitchen', 'Tools', 'Sports', 'Clothing', 'Valuables', 'Documents', 'Other'] as const;
export type ItemCategory = typeof ITEM_CATEGORIES[number];

export interface InventoryItem {
  id: string;
  name: string;
  category: ItemCategory;
  room?: string;
  /** Where exactly: "top shelf, hallway cupboard". */
  place?: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
  quantity: number;
  purchasedOn?: string;
  /** Price per unit. */
  price?: number;
  /** Manufacturer warranty (Garantie), when longer or separate from the statutory 2 years. */
  warrantyUntil?: string;
  /** Bought from a business as a consumer: 2-year statutory warranty (Gewährleistung) applies. */
  statutoryWarranty: boolean;
  manualUrl?: string;
  receiptIds: number[];
  notes?: string;
  disposedOn?: string;
}

export const METER_KINDS = ['Electricity', 'Gas', 'Water', 'Heating', 'Other'] as const;
export type MeterKind = typeof METER_KINDS[number];

export interface Meter {
  id: string;
  name: string;
  kind: MeterKind;
  unit: string;
  number?: string;
  /** Price per unit incl. VAT. */
  unitPrice?: number;
  /** Base charge per month. */
  basePrice?: number;
  /** Monthly advance payment (Abschlag). */
  monthlyAdvance?: number;
  /** First day of the current billing year. */
  billingStart?: string;
  /** Finance: the subscription/contract that pays it. */
  contractId?: string;
  active: boolean;
}

export interface MeterReading { id: string; meterId: string; date: string; value: number; note?: string; }

export interface RentIncrease { id: string; date: string; coldRent: number; note?: string; }
export interface ChargeLine { label: string; amount: number; }
export const STATEMENT_STATUSES = ['Received', 'Checked', 'Objected', 'Settled'] as const;
export type StatementStatus = typeof STATEMENT_STATUSES[number];
export interface ServiceChargeStatement {
  id: string;
  periodStart: string;
  periodEnd: string;
  receivedOn: string;
  /** Your share of all costs. */
  totalCosts: number;
  /** Advance payments made in the period. */
  advancesPaid: number;
  status: StatementStatus;
  lines: ChargeLine[];
  receiptIds: number[];
  notes?: string;
}

export interface Housing {
  mode: 'rent' | 'own';
  address?: string;
  // Renting
  landlord?: string;
  landlordContact?: string;
  leaseStart?: string;
  /** Cold rent at lease start; later amounts come from `increases`. */
  coldRent?: number;
  serviceChargeAdvance?: number;
  heatingAdvance?: number;
  deposit?: number;
  depositHeldAt?: string;
  /** Tenant notice period (3 months by default under §573c BGB). */
  noticeMonths: number;
  /** 15% instead of 20% where the state set a lower cap (Kappungsgrenze). */
  tightMarket: boolean;
  increases: RentIncrease[];
  statements: ServiceChargeStatement[];
  // Owning
  propertyTaxYearly?: number;
  hoaMonthly?: number;
  reserveMonthly?: number;
  /** Contents insurance (Hausrat) sum insured. */
  contentsInsuredSum?: number;
  notes?: string;
}

export const DOCUMENT_KINDS = ['ID card', 'Passport', 'Driving licence', 'Residence permit', 'Health insurance card', 'Vehicle registration', 'Transit pass', 'Other'] as const;
export type DocumentKind = typeof DOCUMENT_KINDS[number];
export interface PersonalDocument {
  id: string;
  kind: DocumentKind;
  holder: string;
  /** Last characters only; this is a reminder list, not a vault. */
  reference?: string;
  issuer?: string;
  issuedOn?: string;
  expiresOn?: string;
  /** Start renewing this many days before expiry. */
  renewalLeadDays: number;
  receiptIds: number[];
  notes?: string;
}

export interface ShutOff { id: string; label: string; location: string; }
export interface EmergencyContact { id: string; role: string; name: string; phone: string; }
export interface KitItem { id: string; item: string; quantity?: string; done: boolean; expiresOn?: string; }
export interface EmergencySheet {
  shutOffs: ShutOff[];
  contacts: EmergencyContact[];
  /** Guest network only; this sheet is meant to be printed. */
  guestWifiName?: string;
  guestWifiPassword?: string;
  meetingPoint?: string;
  notes?: string;
  people: number;
  kit: KitItem[];
}

export const SUPPLY_CATEGORIES = ['Cleaning', 'Laundry', 'Bathroom', 'Kitchen', 'Batteries & bulbs', 'Filters', 'Medicine', 'Pets', 'Other'] as const;
export type SupplyCategory = typeof SUPPLY_CATEGORIES[number];
export interface Supply {
  id: string;
  name: string;
  category: SupplyCategory;
  unit?: string;
  stock: number;
  /** Reorder when stock is at or below this. */
  reorderAt: number;
  /** Stock to buy back up to. */
  target: number;
  store?: string;
  lastBought?: string;
}

export interface HouseholdData {
  version: 1;
  rooms: string[];
  tasks: MaintenanceTask[];
  log: MaintenanceEntry[];
  items: InventoryItem[];
  meters: Meter[];
  readings: MeterReading[];
  housing: Housing;
  documents: PersonalDocument[];
  emergency: EmergencySheet;
  supplies: Supply[];
}

export type HouseholdIdPrefix = 'task' | 'log' | 'item' | 'meter' | 'read' | 'rent' | 'stmt' | 'doc' | 'shut' | 'contact' | 'kit' | 'supply';
export const newHouseholdId = (prefix: HouseholdIdPrefix): string => `${prefix}-${randomId()}`;

// ── Templates & defaults ───────────────────────────────────────────────────

export interface MaintenanceTemplate { id: string; title: string; room?: string; recurrence: Recurrence; /** Month (1–12) it is usually done in, for yearly jobs. */ month?: number; note?: string; }

export const MAINTENANCE_TEMPLATES: readonly MaintenanceTemplate[] = [
  { id: 'smoke-alarms', title: 'Test smoke alarms', room: 'Hallway', recurrence: { every: 1, unit: 'years' }, note: 'Required in every German state; press the test button and replace batteries as needed.' },
  { id: 'heating-service', title: 'Heating / boiler service', room: 'Basement', recurrence: { every: 1, unit: 'years' }, month: 9 },
  { id: 'bleed-radiators', title: 'Bleed radiators', recurrence: { every: 1, unit: 'years' }, month: 10 },
  { id: 'chimney-sweep', title: 'Chimney sweep visit', recurrence: { every: 1, unit: 'years' } },
  { id: 'garden-tap', title: 'Drain the outside tap before frost', room: 'Garden', recurrence: { every: 1, unit: 'years' }, month: 10 },
  { id: 'gutters', title: 'Clean gutters', room: 'Garden', recurrence: { every: 1, unit: 'years' }, month: 11 },
  { id: 'dishwasher-filter', title: 'Clean dishwasher filter', room: 'Kitchen', recurrence: { every: 1, unit: 'months' } },
  { id: 'descale', title: 'Descale kettle and coffee machine', room: 'Kitchen', recurrence: { every: 2, unit: 'months' } },
  { id: 'hood-filter', title: 'Clean or replace cooker hood filter', room: 'Kitchen', recurrence: { every: 3, unit: 'months' } },
  { id: 'washing-machine', title: 'Clean washing machine filter, run a hot cycle', room: 'Bathroom', recurrence: { every: 3, unit: 'months' } },
  { id: 'fridge', title: 'Clean fridge, check seals', room: 'Kitchen', recurrence: { every: 6, unit: 'months' } },
  { id: 'ventilation-filter', title: 'Change ventilation / air-purifier filters', recurrence: { every: 6, unit: 'months' } },
  { id: 'water-filter', title: 'Replace water filter cartridge', room: 'Kitchen', recurrence: { every: 1, unit: 'months' } },
  { id: 'drains', title: 'Clean shower and sink drains', room: 'Bathroom', recurrence: { every: 3, unit: 'months' } },
  { id: 'fire-extinguisher', title: 'Have the fire extinguisher inspected', recurrence: { every: 2, unit: 'years' } },
  { id: 'meter-readings', title: 'Read the utility meters', recurrence: { every: 1, unit: 'months' } },
];

/**
 * Emergency supplies for 10 days, after the checklist of the Federal Office
 * of Civil Protection (BBK, "Ratgeber für Notfallvorsorge"). Quantities are
 * per person and scale with `people`.
 */
export const EMERGENCY_KIT_TEMPLATE: ReadonlyArray<{ item: string; perPerson?: [number, string] }> = [
  { item: 'Drinking water', perPerson: [20, 'l'] },
  { item: 'Cereals, bread, pasta, rice, potatoes', perPerson: [3.5, 'kg'] },
  { item: 'Vegetables and legumes (jars, cans)', perPerson: [4, 'kg'] },
  { item: 'Fruit and nuts', perPerson: [2.5, 'kg'] },
  { item: 'Milk and dairy (long-life)', perPerson: [2.6, 'kg'] },
  { item: 'Fish, meat, eggs (preserved)', perPerson: [1.5, 'kg'] },
  { item: 'Fats and oils', perPerson: [0.36, 'kg'] },
  { item: 'Medication you need, first-aid kit' },
  { item: 'Battery or crank radio' },
  { item: 'Torches, spare batteries' },
  { item: 'Candles, matches, lighter' },
  { item: 'Camping stove with fuel' },
  { item: 'Hygiene: soap, toilet paper, bin bags' },
  { item: 'Cash in small notes' },
  { item: 'Folder with copies of important documents' },
  { item: 'Power bank, charged' },
];

export function emergencyKit(people: number): KitItem[] {
  return EMERGENCY_KIT_TEMPLATE.map((entry) => ({
    id: newHouseholdId('kit'), item: entry.item, done: false,
    quantity: entry.perPerson ? `${Math.round(entry.perPerson[0] * Math.max(1, people) * 10) / 10} ${entry.perPerson[1]}` : undefined,
  }));
}

export const RENEWAL_LEAD_DAYS: Record<DocumentKind, number> = {
  'ID card': 90, Passport: 120, 'Driving licence': 90, 'Residence permit': 120, 'Health insurance card': 30, 'Vehicle registration': 60, 'Transit pass': 14, Other: 60,
};

export const emptyHousing = (): Housing => ({ mode: 'rent', noticeMonths: 3, tightMarket: false, increases: [], statements: [] });
export const emptyEmergency = (): EmergencySheet => ({ shutOffs: [], contacts: [], people: 1, kit: [] });
export const emptyHousehold = (): HouseholdData => ({
  version: 1, rooms: [...DEFAULT_ROOMS], tasks: [], log: [], items: [], meters: [], readings: [], housing: emptyHousing(), documents: [], emergency: emptyEmergency(), supplies: [],
});

// ── Parsing ────────────────────────────────────────────────────────────────

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const optionalText = (value: unknown): string | undefined => text(value).trim() || undefined;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = (value: unknown): string => DATE.test(text(value)) ? text(value) : '';
const optionalDate = (value: unknown): string | undefined => date(value) || undefined;
const finite = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};
const positive = (value: unknown): number | undefined => { const number = finite(value); return number === undefined ? undefined : Math.max(0, number); };
const oneOf = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => options.includes(value as T) ? value as T : fallback;
const receipts = (value: unknown): number[] => Array.isArray(value) ? [...new Set(value.filter((id): id is number => Number.isInteger(id) && id > 0))] : [];
const recurrence = (value: unknown): Recurrence | null => {
  const raw = object(value);
  const every = Math.round(finite(raw.every) ?? 0);
  return every > 0 && RECURRENCE_UNITS.includes(raw.unit as RecurrenceUnit) ? { every, unit: raw.unit as RecurrenceUnit } : null;
};
const blockId = (value: unknown): DayBlockId | undefined => DAY_BLOCKS.some((block) => block.id === value) ? value as DayBlockId : undefined;

export function parseHousehold(value: unknown): HouseholdData {
  const raw = object(value);
  if (!Object.keys(raw).length) return emptyHousehold();
  const tasks: MaintenanceTask[] = list(raw.tasks).filter((item) => text(item.id) && text(item.title).trim() && date(item.nextDue)).map((item) => ({
    id: text(item.id), title: text(item.title).trim(), room: optionalText(item.room), itemId: optionalText(item.itemId), recurrence: recurrence(item.recurrence),
    nextDue: date(item.nextDue), provider: optionalText(item.provider), notes: optionalText(item.notes), blockId: blockId(item.blockId),
    templateId: optionalText(item.templateId), active: item.active !== false,
  }));
  const taskIds = new Set(tasks.map((task) => task.id));
  const housing = object(raw.housing);
  const emergency = object(raw.emergency);
  const meters: Meter[] = list(raw.meters).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
    id: text(item.id), name: text(item.name).trim(), kind: oneOf(METER_KINDS, item.kind, 'Electricity'), unit: optionalText(item.unit) ?? 'kWh',
    number: optionalText(item.number), unitPrice: positive(item.unitPrice), basePrice: positive(item.basePrice), monthlyAdvance: positive(item.monthlyAdvance),
    billingStart: optionalDate(item.billingStart), contractId: optionalText(item.contractId), active: item.active !== false,
  }));
  const meterIds = new Set(meters.map((meter) => meter.id));
  return {
    version: 1,
    rooms: Array.isArray(raw.rooms) ? [...new Set(raw.rooms.filter((room): room is string => typeof room === 'string' && room.trim().length > 0).map((room) => room.trim()))] : [...DEFAULT_ROOMS],
    tasks,
    log: list(raw.log).filter((item) => text(item.id) && taskIds.has(text(item.taskId)) && date(item.date)).map((item) => ({
      id: text(item.id), taskId: text(item.taskId), date: date(item.date), cost: positive(item.cost), doneBy: optionalText(item.doneBy), note: optionalText(item.note), receiptIds: receipts(item.receiptIds),
    })),
    items: list(raw.items).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
      id: text(item.id), name: text(item.name).trim(), category: oneOf(ITEM_CATEGORIES, item.category, 'Other'), room: optionalText(item.room), place: optionalText(item.place),
      brand: optionalText(item.brand), model: optionalText(item.model), serialNumber: optionalText(item.serialNumber), quantity: Math.max(1, Math.round(finite(item.quantity) ?? 1)),
      purchasedOn: optionalDate(item.purchasedOn), price: positive(item.price), warrantyUntil: optionalDate(item.warrantyUntil), statutoryWarranty: item.statutoryWarranty !== false,
      manualUrl: optionalText(item.manualUrl), receiptIds: receipts(item.receiptIds), notes: optionalText(item.notes), disposedOn: optionalDate(item.disposedOn),
    })),
    meters,
    readings: list(raw.readings).filter((item) => text(item.id) && meterIds.has(text(item.meterId)) && date(item.date) && finite(item.value) !== undefined).map((item) => ({
      id: text(item.id), meterId: text(item.meterId), date: date(item.date), value: finite(item.value)!, note: optionalText(item.note),
    })),
    housing: {
      mode: housing.mode === 'own' ? 'own' : 'rent', address: optionalText(housing.address), landlord: optionalText(housing.landlord), landlordContact: optionalText(housing.landlordContact),
      leaseStart: optionalDate(housing.leaseStart), coldRent: positive(housing.coldRent), serviceChargeAdvance: positive(housing.serviceChargeAdvance), heatingAdvance: positive(housing.heatingAdvance),
      deposit: positive(housing.deposit), depositHeldAt: optionalText(housing.depositHeldAt), noticeMonths: Math.max(0, Math.round(finite(housing.noticeMonths) ?? 3)), tightMarket: housing.tightMarket === true,
      increases: list(housing.increases).filter((item) => text(item.id) && date(item.date) && positive(item.coldRent) !== undefined).map((item) => ({ id: text(item.id), date: date(item.date), coldRent: positive(item.coldRent)!, note: optionalText(item.note) })).sort((a, b) => a.date.localeCompare(b.date)),
      statements: list(housing.statements).filter((item) => text(item.id) && date(item.periodStart) && date(item.periodEnd) && date(item.receivedOn)).map((item) => ({
        id: text(item.id), periodStart: date(item.periodStart), periodEnd: date(item.periodEnd), receivedOn: date(item.receivedOn), totalCosts: positive(item.totalCosts) ?? 0, advancesPaid: positive(item.advancesPaid) ?? 0,
        status: oneOf(STATEMENT_STATUSES, item.status, 'Received'), lines: list(item.lines).filter((line) => text(line.label).trim() && finite(line.amount) !== undefined).map((line) => ({ label: text(line.label).trim(), amount: finite(line.amount)! })),
        receiptIds: receipts(item.receiptIds), notes: optionalText(item.notes),
      })),
      propertyTaxYearly: positive(housing.propertyTaxYearly), hoaMonthly: positive(housing.hoaMonthly), reserveMonthly: positive(housing.reserveMonthly),
      contentsInsuredSum: positive(housing.contentsInsuredSum), notes: optionalText(housing.notes),
    },
    documents: list(raw.documents).filter((item) => text(item.id) && text(item.holder).trim()).map((item) => {
      const kind = oneOf(DOCUMENT_KINDS, item.kind, 'Other');
      return {
        id: text(item.id), kind, holder: text(item.holder).trim(), reference: optionalText(item.reference), issuer: optionalText(item.issuer), issuedOn: optionalDate(item.issuedOn),
        expiresOn: optionalDate(item.expiresOn), renewalLeadDays: Math.max(0, Math.round(finite(item.renewalLeadDays) ?? RENEWAL_LEAD_DAYS[kind])), receiptIds: receipts(item.receiptIds), notes: optionalText(item.notes),
      };
    }),
    emergency: {
      shutOffs: list(emergency.shutOffs).filter((item) => text(item.id) && text(item.label).trim()).map((item) => ({ id: text(item.id), label: text(item.label).trim(), location: text(item.location).trim() })),
      contacts: list(emergency.contacts).filter((item) => text(item.id) && (text(item.name).trim() || text(item.phone).trim())).map((item) => ({ id: text(item.id), role: text(item.role).trim(), name: text(item.name).trim(), phone: text(item.phone).trim() })),
      guestWifiName: optionalText(emergency.guestWifiName), guestWifiPassword: optionalText(emergency.guestWifiPassword), meetingPoint: optionalText(emergency.meetingPoint), notes: optionalText(emergency.notes),
      people: Math.max(1, Math.round(finite(emergency.people) ?? 1)),
      kit: list(emergency.kit).filter((item) => text(item.id) && text(item.item).trim()).map((item) => ({ id: text(item.id), item: text(item.item).trim(), quantity: optionalText(item.quantity), done: item.done === true, expiresOn: optionalDate(item.expiresOn) })),
    },
    supplies: list(raw.supplies).filter((item) => text(item.id) && text(item.name).trim()).map((item) => ({
      id: text(item.id), name: text(item.name).trim(), category: oneOf(SUPPLY_CATEGORIES, item.category, 'Other'), unit: optionalText(item.unit),
      stock: positive(item.stock) ?? 0, reorderAt: positive(item.reorderAt) ?? 0, target: positive(item.target) ?? 1, store: optionalText(item.store), lastBought: optionalDate(item.lastBought),
    })),
  };
}

// ── Dates ──────────────────────────────────────────────────────────────────

export function addMonthsTo(day: string, months: number): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index % 12;
  const last = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(dayOfMonth, last)).padStart(2, '0')}`;
}
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const round = (value: number, digits = 2): number => Math.round(value * 10 ** digits) / 10 ** digits;

export function advance(day: string, step: Recurrence): string {
  if (step.unit === 'days') return addDays(day, step.every);
  if (step.unit === 'weeks') return addDays(day, step.every * 7);
  return addMonthsTo(day, step.unit === 'months' ? step.every : step.every * 12);
}

// ── Maintenance ────────────────────────────────────────────────────────────

export type DueState = 'overdue' | 'due-soon' | 'upcoming' | 'paused';

export function dueState(task: MaintenanceTask, today: string, soonDays = 7): DueState {
  if (!task.active) return 'paused';
  if (task.nextDue < today) return 'overdue';
  if (task.nextDue <= addDays(today, soonDays)) return 'due-soon';
  return 'upcoming';
}

/** First due date for a template: its usual month if set (this year or next), otherwise today. */
export function templateFirstDue(template: MaintenanceTemplate, today: string): string {
  if (!template.month) return today;
  const month = String(template.month).padStart(2, '0');
  const thisMonth = Number(today.slice(5, 7));
  if (template.month === thisMonth) return today;
  const year = Number(today.slice(0, 4)) + (template.month < thisMonth ? 1 : 0);
  return `${year}-${month}-01`;
}

export function taskFromTemplate(template: MaintenanceTemplate, today: string): MaintenanceTask {
  return { id: newHouseholdId('task'), title: template.title, room: template.room, recurrence: { ...template.recurrence }, nextDue: templateFirstDue(template, today), notes: template.note, templateId: template.id, active: true };
}

/**
 * Log a job as done. Recurring jobs move to the next interval counted from
 * the day it was actually done; one-off jobs are deactivated.
 */
export function completeTask(data: HouseholdData, taskId: string, entry: Omit<MaintenanceEntry, 'id' | 'taskId'>): HouseholdData {
  const task = data.tasks.find((item) => item.id === taskId);
  if (!task) return data;
  const logged: MaintenanceEntry = { ...entry, id: newHouseholdId('log'), taskId };
  const nextDue = task.recurrence ? advance(entry.date, task.recurrence) : task.nextDue;
  return {
    ...data,
    log: [...data.log, logged],
    tasks: data.tasks.map((item) => item.id === taskId ? { ...item, nextDue, active: task.recurrence ? item.active : false } : item),
  };
}

export function removeTask(data: HouseholdData, taskId: string): HouseholdData {
  return { ...data, tasks: data.tasks.filter((task) => task.id !== taskId), log: data.log.filter((entry) => entry.taskId !== taskId) };
}

export function taskHistory(data: HouseholdData, taskId: string): MaintenanceEntry[] {
  return data.log.filter((entry) => entry.taskId === taskId).sort((a, b) => b.date.localeCompare(a.date));
}

export function maintenanceCost(data: HouseholdData, year: number): number {
  return round(data.log.filter((entry) => entry.date.startsWith(`${year}-`)).reduce((sum, entry) => sum + (entry.cost ?? 0), 0));
}

export function tasksDueOn(data: HouseholdData, day: string): MaintenanceTask[] {
  return data.tasks.filter((task) => task.active && task.nextDue === day);
}

// ── Inventory ──────────────────────────────────────────────────────────────

export interface WarrantyStatus { until?: string; kind?: 'statutory' | 'manufacturer'; state: 'active' | 'ending' | 'expired' | 'none'; }

/**
 * The longer of the 2-year statutory warranty (from the purchase date) and a
 * manufacturer warranty. "Ending" is within 60 days.
 */
export function warrantyStatus(item: InventoryItem, today: string, soonDays = 60): WarrantyStatus {
  const statutory = item.statutoryWarranty && item.purchasedOn ? addMonthsTo(item.purchasedOn, 24) : undefined;
  const candidates: Array<[string, WarrantyStatus['kind']]> = [];
  if (statutory) candidates.push([statutory, 'statutory']);
  if (item.warrantyUntil) candidates.push([item.warrantyUntil, 'manufacturer']);
  if (!candidates.length) return { state: 'none' };
  const [until, kind] = candidates.sort((a, b) => b[0].localeCompare(a[0]))[0];
  const state = until < today ? 'expired' : until <= addDays(today, soonDays) ? 'ending' : 'active';
  return { until, kind, state };
}

export const activeItems = (data: HouseholdData): InventoryItem[] => data.items.filter((item) => !item.disposedOn);

export interface InsuranceCheck { value: number; unpriced: number; insured?: number; ratio?: number; underinsured: boolean; byRoom: Array<{ room: string; value: number; count: number }>; }

/** Replacement-value total vs. the contents insurance sum (Unterversicherung when the value exceeds it). */
export function insuranceCheck(data: HouseholdData): InsuranceCheck {
  const items = activeItems(data);
  const value = round(items.reduce((sum, item) => sum + (item.price ?? 0) * item.quantity, 0));
  const rooms = new Map<string, { value: number; count: number }>();
  for (const item of items) {
    const key = item.room ?? 'No room';
    const current = rooms.get(key) ?? { value: 0, count: 0 };
    rooms.set(key, { value: round(current.value + (item.price ?? 0) * item.quantity), count: current.count + 1 });
  }
  const insured = data.housing.contentsInsuredSum;
  return {
    value, unpriced: items.filter((item) => item.price === undefined).length, insured,
    ratio: insured ? Math.round((value / insured) * 100) : undefined, underinsured: insured !== undefined && value > insured,
    byRoom: [...rooms.entries()].map(([room, entry]) => ({ room, ...entry })).sort((a, b) => b.value - a.value),
  };
}

export function searchItems(data: HouseholdData, query: string): InventoryItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return activeItems(data).filter((item) => {
    const haystack = [item.name, item.category, item.room, item.place, item.brand, item.model, item.serialNumber, item.notes].filter(Boolean).join(' ').toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export function removeItem(data: HouseholdData, itemId: string): HouseholdData {
  return { ...data, items: data.items.filter((item) => item.id !== itemId), tasks: data.tasks.map((task) => task.itemId === itemId ? { ...task, itemId: undefined } : task) };
}

// ── Meters ─────────────────────────────────────────────────────────────────

export function meterReadings(data: HouseholdData, meterId: string): MeterReading[] {
  return data.readings.filter((reading) => reading.meterId === meterId).sort((a, b) => a.date.localeCompare(b.date));
}

/** Cumulative meter value on a day, interpolated between readings; undefined outside their range. */
export function valueAt(readings: MeterReading[], day: string): number | undefined {
  if (!readings.length || day < readings[0].date || day > readings[readings.length - 1].date) return undefined;
  for (let index = 1; index < readings.length; index += 1) {
    const previous = readings[index - 1];
    const next = readings[index];
    if (day <= next.date) {
      const span = daysBetween(previous.date, next.date);
      return span === 0 ? next.value : previous.value + ((next.value - previous.value) * daysBetween(previous.date, day)) / span;
    }
  }
  return readings[0].value;
}

/** Consumption between two days; undefined when the readings do not cover both. */
export function usageBetween(readings: MeterReading[], from: string, to: string): number | undefined {
  const start = valueAt(readings, from);
  const end = valueAt(readings, to);
  return start === undefined || end === undefined ? undefined : round(end - start, 3);
}

/** A meter value lower than the one before it: a typo or a replaced meter. */
export function readingProblems(readings: MeterReading[]): MeterReading[] {
  return readings.filter((reading, index) => index > 0 && reading.value < readings[index - 1].value);
}

export interface MonthlyUsage { month: string; usage: number; }

/** Usage per calendar month, for months fully covered by readings. */
export function monthlyUsage(readings: MeterReading[], months = 12, today: string): MonthlyUsage[] {
  const result: MonthlyUsage[] = [];
  const current = today.slice(0, 7);
  for (let offset = months; offset >= 1; offset -= 1) {
    const start = addMonthsTo(`${current}-01`, -offset);
    const end = addMonthsTo(`${current}-01`, -offset + 1);
    const usage = usageBetween(readings, start, end);
    if (usage !== undefined) result.push({ month: start.slice(0, 7), usage });
  }
  return result;
}

export interface BillProjection {
  periodStart: string;
  periodEnd: string;
  /** Days of the billing year covered by readings. */
  coveredDays: number;
  usedSoFar: number;
  projectedUsage: number;
  projectedCost?: number;
  advances?: number;
  /** Positive: refund expected; negative: back-payment (Nachzahlung). */
  difference?: number;
  sameTimeLastYear?: number;
}

/**
 * Project the billing year from the average daily use since its start. Cost
 * needs a unit price; the advance comparison needs the monthly advance.
 */
export function billProjection(data: HouseholdData, meter: Meter, today: string): BillProjection | undefined {
  const readings = meterReadings(data, meter.id);
  if (readings.length < 2) return undefined;
  let periodStart = meter.billingStart ?? readings[0].date;
  while (addMonthsTo(periodStart, 12) <= today) periodStart = addMonthsTo(periodStart, 12);
  const from = periodStart < readings[0].date ? readings[0].date : periodStart;
  const to = readings[readings.length - 1].date < today ? readings[readings.length - 1].date : today;
  const coveredDays = daysBetween(from, to);
  const usedSoFar = usageBetween(readings, from, to);
  if (usedSoFar === undefined || coveredDays < 14) return undefined;
  const periodEnd = addDays(addMonthsTo(periodStart, 12), -1);
  const projectedUsage = round((usedSoFar / coveredDays) * (daysBetween(periodStart, periodEnd) + 1), 1);
  const projectedCost = meter.unitPrice !== undefined ? round(projectedUsage * meter.unitPrice + (meter.basePrice ?? 0) * 12) : undefined;
  const advances = meter.monthlyAdvance !== undefined ? round(meter.monthlyAdvance * 12) : undefined;
  const lastYearFrom = addMonthsTo(from, -12);
  const lastYearTo = addMonthsTo(to, -12);
  return {
    periodStart, periodEnd, coveredDays, usedSoFar, projectedUsage, projectedCost, advances,
    difference: projectedCost !== undefined && advances !== undefined ? round(advances - projectedCost) : undefined,
    sameTimeLastYear: usageBetween(readings, lastYearFrom, lastYearTo),
  };
}

export function removeMeter(data: HouseholdData, meterId: string): HouseholdData {
  return { ...data, meters: data.meters.filter((meter) => meter.id !== meterId), readings: data.readings.filter((reading) => reading.meterId !== meterId) };
}

// ── Housing ────────────────────────────────────────────────────────────────

export function currentColdRent(housing: Housing, today: string): number | undefined {
  return housing.increases.filter((item) => item.date <= today).at(-1)?.coldRent ?? housing.coldRent;
}

export function monthlyHousingCost(housing: Housing, today: string): number {
  if (housing.mode === 'own') return round((housing.propertyTaxYearly ?? 0) / 12 + (housing.hoaMonthly ?? 0) + (housing.reserveMonthly ?? 0));
  return round((currentColdRent(housing, today) ?? 0) + (housing.serviceChargeAdvance ?? 0) + (housing.heatingAdvance ?? 0));
}

export interface RentCheck {
  /** Earliest day a rent increase to the local comparative rent can take effect (15 months after the last one or move-in). */
  earliestNextIncrease?: string;
  /** Increase over the rent three years earlier, in percent. */
  threeYearIncrease?: number;
  cap: number;
  overCap: boolean;
  /** Earliest end of the lease if you give notice today. */
  moveOutIfNoticeToday: string;
}

/**
 * Hints from §558 BGB (comparative-rent increases: 15-month waiting period,
 * 20% / 15% cap over three years) and §573c (tenant notice). Index and
 * graduated rents follow other rules; the result is a prompt to check, not
 * legal advice.
 */
export function rentCheck(housing: Housing, today: string): RentCheck {
  const last = housing.increases.at(-1)?.date ?? housing.leaseStart;
  const cap = housing.tightMarket ? 15 : 20;
  const now = currentColdRent(housing, today);
  const threeYearsAgo = addMonthsTo(today, -36);
  // Rent in force three years ago; for younger leases, the starting rent.
  const before = housing.increases.filter((item) => item.date <= threeYearsAgo).at(-1)?.coldRent ?? housing.coldRent;
  const threeYearIncrease = now !== undefined && before ? Math.round(((now - before) / before) * 1000) / 10 : undefined;
  // Notice reaches the landlord by the third working day of a month → the lease ends after the notice months.
  const thirdWorkingDayPassed = Number(today.slice(8, 10)) > 3;
  const firstMonth = addMonthsTo(`${today.slice(0, 7)}-01`, thirdWorkingDayPassed ? 1 : 0);
  return {
    earliestNextIncrease: last ? addMonthsTo(last, 15) : undefined,
    threeYearIncrease, cap, overCap: threeYearIncrease !== undefined && threeYearIncrease > cap,
    moveOutIfNoticeToday: addDays(addMonthsTo(firstMonth, housing.noticeMonths), -1),
  };
}

export interface StatementCheck {
  balance: number;
  /** Landlord missed the 12-month deadline after the period: no back-payment can be demanded (§556 (3) BGB). */
  late: boolean;
  objectionBy: string;
  objectionOpen: boolean;
  /** Change per cost line against the previous statement, in percent. */
  changes: Array<{ label: string; amount: number; previous?: number; change?: number }>;
}

export function statementCheck(housing: Housing, statement: ServiceChargeStatement, today: string): StatementCheck {
  const previous = housing.statements.filter((item) => item.periodEnd < statement.periodStart).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  const objectionBy = addMonthsTo(statement.receivedOn, 12);
  return {
    balance: round(statement.advancesPaid - statement.totalCosts),
    late: statement.receivedOn > addMonthsTo(statement.periodEnd, 12),
    objectionBy,
    objectionOpen: today <= objectionBy && statement.status !== 'Settled',
    changes: statement.lines.map((line) => {
      const before = previous?.lines.find((item) => item.label.toLowerCase() === line.label.toLowerCase())?.amount;
      return { label: line.label, amount: line.amount, previous: before, change: before ? Math.round(((line.amount - before) / before) * 1000) / 10 : undefined };
    }),
  };
}

// ── Documents ──────────────────────────────────────────────────────────────

export type RenewalState = 'expired' | 'renew-now' | 'ok' | 'no-expiry';

export function renewalState(document: PersonalDocument, today: string): RenewalState {
  if (!document.expiresOn) return 'no-expiry';
  if (document.expiresOn < today) return 'expired';
  if (document.expiresOn <= addDays(today, document.renewalLeadDays)) return 'renew-now';
  return 'ok';
}

// ── Emergency ──────────────────────────────────────────────────────────────

export function kitProgress(sheet: EmergencySheet, today: string): { done: number; total: number; expiring: KitItem[] } {
  return {
    done: sheet.kit.filter((item) => item.done).length,
    total: sheet.kit.length,
    expiring: sheet.kit.filter((item) => item.expiresOn && item.expiresOn <= addDays(today, 60)).sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!)),
  };
}

// ── Supplies ───────────────────────────────────────────────────────────────

export const isLow = (supply: Supply): boolean => supply.stock <= supply.reorderAt;
export const toBuy = (supply: Supply): number => Math.max(0, round(supply.target - supply.stock, 2));

export function restock(data: HouseholdData, supplyId: string, bought: number, today: string): HouseholdData {
  return { ...data, supplies: data.supplies.map((supply) => supply.id === supplyId ? { ...supply, stock: round(supply.stock + Math.max(0, bought), 2), lastBought: today } : supply) };
}

export function consumeSupply(data: HouseholdData, supplyId: string, amount = 1): HouseholdData {
  return { ...data, supplies: data.supplies.map((supply) => supply.id === supplyId ? { ...supply, stock: Math.max(0, round(supply.stock - amount, 2)) } : supply) };
}

// ── Overview ───────────────────────────────────────────────────────────────

export interface HomeAlert { id: string; view: 'home-maintenance' | 'home-inventory' | 'home-meters' | 'home-housing' | 'home-documents' | 'home-emergency' | 'home-supplies'; tone: 'warning' | 'danger' | 'info'; title: string; detail: string; }

export function homeAlerts(data: HouseholdData, today: string): HomeAlert[] {
  const alerts: HomeAlert[] = [];
  for (const task of data.tasks) {
    const state = dueState(task, today);
    if (state === 'overdue' || state === 'due-soon') alerts.push({ id: `task-${task.id}`, view: 'home-maintenance', tone: state === 'overdue' ? 'danger' : 'warning', title: task.title, detail: `${state === 'overdue' ? 'Overdue since' : 'Due'} ${task.nextDue}` });
  }
  for (const item of activeItems(data)) {
    const warranty = warrantyStatus(item, today);
    if (warranty.state === 'ending') alerts.push({ id: `warranty-${item.id}`, view: 'home-inventory', tone: 'warning', title: `${item.name}: warranty ends`, detail: `${warranty.kind === 'statutory' ? 'Statutory warranty' : 'Warranty'} until ${warranty.until}` });
  }
  for (const meter of data.meters.filter((item) => item.active)) {
    const projection = billProjection(data, meter, today);
    if (projection?.difference !== undefined && projection.difference < -20) alerts.push({ id: `meter-${meter.id}`, view: 'home-meters', tone: 'warning', title: `${meter.name}: back-payment likely`, detail: `about ${Math.round(-projection.difference)} more than your advances this billing year` });
  }
  for (const statement of data.housing.statements) {
    const check = statementCheck(data.housing, statement, today);
    if (check.objectionOpen && statement.status === 'Received') alerts.push({ id: `stmt-${statement.id}`, view: 'home-housing', tone: 'info', title: 'Service-charge statement to check', detail: `Objections possible until ${check.objectionBy}` });
  }
  for (const document of data.documents) {
    const state = renewalState(document, today);
    if (state === 'expired' || state === 'renew-now') alerts.push({ id: `doc-${document.id}`, view: 'home-documents', tone: state === 'expired' ? 'danger' : 'warning', title: `${document.kind} (${document.holder})`, detail: `${state === 'expired' ? 'Expired' : 'Expires'} ${document.expiresOn}` });
  }
  for (const item of kitProgress(data.emergency, today).expiring) alerts.push({ id: `kit-${item.id}`, view: 'home-emergency', tone: 'warning', title: `Emergency kit: ${item.item}`, detail: `Use or replace by ${item.expiresOn}` });
  const low = data.supplies.filter(isLow);
  if (low.length) alerts.push({ id: 'supplies', view: 'home-supplies', tone: 'info', title: `${low.length} supplies running low`, detail: low.map((supply) => supply.name).slice(0, 4).join(', ') });
  return alerts;
}
