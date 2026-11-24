import { describe, expect, it } from 'vitest';
import {
  MAINTENANCE_TEMPLATES,
  billProjection,
  completeTask,
  dueState,
  emergencyKit,
  emptyHousehold,
  homeAlerts,
  insuranceCheck,
  kitProgress,
  monthlyUsage,
  parseHousehold,
  readingProblems,
  removeItem,
  removeTask,
  renewalState,
  rentCheck,
  restock,
  searchItems,
  statementCheck,
  taskFromTemplate,
  templateFirstDue,
  toBuy,
  isLow,
  consumeSupply,
  usageBetween,
  warrantyStatus,
  type HouseholdData,
  type InventoryItem,
  type MaintenanceTask,
  type Meter,
  type MeterReading,
} from '../household';

const withData = (patch: Partial<HouseholdData>): HouseholdData => ({ ...emptyHousehold(), ...patch });
const task = (overrides: Partial<MaintenanceTask> = {}): MaintenanceTask => ({ id: 't1', title: 'Clean filter', recurrence: { every: 3, unit: 'months' }, nextDue: '2026-11-20', active: true, ...overrides });
const item = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({ id: 'i1', name: 'Drill', category: 'Tools', quantity: 1, statutoryWarranty: true, receiptIds: [], ...overrides });

describe('maintenance', () => {
  it('schedules templates in their usual month', () => {
    const heating = MAINTENANCE_TEMPLATES.find((template) => template.id === 'heating-service')!;
    expect(templateFirstDue(heating, '2026-11-24')).toBe('2027-09-01');
    expect(templateFirstDue(heating, '2026-05-10')).toBe('2026-09-01');
    expect(templateFirstDue(heating, '2026-09-10')).toBe('2026-09-10');
    expect(taskFromTemplate(MAINTENANCE_TEMPLATES[0], '2026-11-24')).toMatchObject({ title: 'Test smoke alarms', nextDue: '2026-11-24', recurrence: { every: 1, unit: 'years' }, active: true });
  });

  it('moves recurring jobs from the day they were done and closes one-offs', () => {
    let data = withData({ tasks: [task(), task({ id: 't2', title: 'Fix tap', recurrence: null, nextDue: '2026-11-01' })] });
    expect(dueState(data.tasks[0], '2026-11-24')).toBe('overdue');
    expect(dueState(data.tasks[0], '2026-11-15')).toBe('due-soon');
    data = completeTask(data, 't1', { date: '2026-11-24', cost: 12.5, receiptIds: [7] });
    data = completeTask(data, 't2', { date: '2026-11-24', receiptIds: [] });
    expect(data.tasks.map((item) => [item.nextDue, item.active])).toEqual([['2027-02-24', true], ['2026-11-01', false]]);
    expect(data.log).toHaveLength(2);
    expect(removeTask(data, 't1').log).toHaveLength(1);
  });
});

describe('inventory', () => {
  it('uses the longer of statutory and manufacturer warranty', () => {
    expect(warrantyStatus(item({ purchasedOn: '2025-01-10' }), '2026-11-24')).toEqual({ until: '2027-01-10', kind: 'statutory', state: 'ending' });
    expect(warrantyStatus(item({ purchasedOn: '2025-01-10', warrantyUntil: '2030-01-10' }), '2026-11-24')).toMatchObject({ kind: 'manufacturer', state: 'active' });
    expect(warrantyStatus(item({ purchasedOn: '2020-01-10' }), '2026-11-24').state).toBe('expired');
    expect(warrantyStatus(item({ purchasedOn: '2026-01-10', statutoryWarranty: false }), '2026-11-24').state).toBe('none');
  });

  it('totals the replacement value against the insured sum and finds items', () => {
    const data = withData({
      items: [item({ price: 120, room: 'Basement', place: 'tool cupboard, top shelf' }), item({ id: 'i2', name: 'TV', category: 'Electronics', price: 900, quantity: 2, room: 'Living room' }), item({ id: 'i3', name: 'Old sofa', price: 500, disposedOn: '2026-01-01' }), item({ id: 'i4', name: 'Lamp' })],
      housing: { ...emptyHousehold().housing, contentsInsuredSum: 1500 },
      tasks: [task({ itemId: 'i1' })],
    });
    expect(insuranceCheck(data)).toMatchObject({ value: 1920, unpriced: 1, insured: 1500, ratio: 128, underinsured: true });
    expect(insuranceCheck(data).byRoom[0]).toEqual({ room: 'Living room', value: 1800, count: 1 });
    expect(searchItems(data, 'top shelf').map((entry) => entry.name)).toEqual(['Drill']);
    expect(searchItems(data, 'sofa')).toEqual([]);
    expect(removeItem(data, 'i1').tasks[0].itemId).toBeUndefined();
  });
});

describe('meters', () => {
  const meter: Meter = { id: 'm', name: 'Strom', kind: 'Electricity', unit: 'kWh', unitPrice: 0.35, basePrice: 12, monthlyAdvance: 80, billingStart: '2026-01-01', active: true };
  const readings: MeterReading[] = [
    { id: 'a', meterId: 'm', date: '2025-01-01', value: 10000 },
    { id: 'b', meterId: 'm', date: '2026-01-01', value: 12000 },
    { id: 'c', meterId: 'm', date: '2026-07-02', value: 13500 },
  ];

  it('interpolates usage and per-month consumption', () => {
    expect(usageBetween(readings, '2026-01-01', '2026-07-02')).toBe(1500);
    expect(usageBetween(readings, '2024-01-01', '2026-01-01')).toBeUndefined();
    const months = monthlyUsage(readings, 3, '2026-07-15');
    expect(months.map((entry) => entry.month)).toEqual(['2026-04', '2026-05', '2026-06']);
    // 1500 kWh over 182 days is 8.24 kWh a day; April has 30 days.
    expect(months[0].usage).toBeCloseTo(247.3, 1);
    expect(readingProblems([...readings, { id: 'd', meterId: 'm', date: '2026-08-01', value: 100 }]).map((reading) => reading.id)).toEqual(['d']);
  });

  it('projects the billing year against the advances', () => {
    const data = withData({ meters: [meter], readings });
    const projection = billProjection(data, meter, '2026-07-10')!;
    expect(projection).toMatchObject({ periodStart: '2026-01-01', periodEnd: '2026-12-31', coveredDays: 182, usedSoFar: 1500, advances: 960, sameTimeLastYear: expect.closeTo(997.3, 0) });
    expect(projection.projectedUsage).toBeCloseTo(3008.2, 0);
    expect(projection.projectedCost).toBeCloseTo(3008.24 * 0.35 + 144, 0);
    expect(projection.difference!).toBeLessThan(-200);
    expect(homeAlerts(data, '2026-07-10').map((alert) => alert.id)).toContain('meter-m');
    expect(billProjection(withData({ meters: [meter], readings: readings.slice(0, 1) }), meter, '2026-07-10')).toBeUndefined();
  });
});

describe('housing', () => {
  it('checks rent increases and notice', () => {
    const housing = { ...emptyHousehold().housing, leaseStart: '2022-03-01', coldRent: 800, increases: [{ id: 'r', date: '2025-06-01', coldRent: 1000 }] };
    expect(rentCheck(housing, '2026-11-24')).toEqual({ earliestNextIncrease: '2026-09-01', threeYearIncrease: 25, cap: 20, overCap: true, moveOutIfNoticeToday: '2027-02-28' });
    expect(rentCheck({ ...housing, tightMarket: true }, '2026-11-02')).toMatchObject({ cap: 15, moveOutIfNoticeToday: '2027-01-31' });
  });

  it('flags late statements, objection deadlines and cost changes', () => {
    const base = { totalCosts: 0, advancesPaid: 0, status: 'Received' as const, receiptIds: [] };
    const housing = { ...emptyHousehold().housing, statements: [
      { ...base, id: 's1', periodStart: '2024-01-01', periodEnd: '2024-12-31', receivedOn: '2025-06-01', lines: [{ label: 'Heizung', amount: 900 }, { label: 'Wasser', amount: 300 }] },
      { ...base, id: 's2', periodStart: '2025-01-01', periodEnd: '2025-12-31', receivedOn: '2027-01-15', totalCosts: 1500, advancesPaid: 1200, lines: [{ label: 'heizung', amount: 1080 }, { label: 'Müll', amount: 120 }] },
    ] };
    const check = statementCheck(housing, housing.statements[1], '2027-02-01');
    expect(check).toMatchObject({ balance: -300, late: true, objectionBy: '2028-01-15', objectionOpen: true });
    expect(check.changes).toEqual([{ label: 'heizung', amount: 1080, previous: 900, change: 20 }, { label: 'Müll', amount: 120, previous: undefined, change: undefined }]);
    expect(statementCheck(housing, housing.statements[0], '2027-02-01')).toMatchObject({ late: false, objectionOpen: false });
  });
});

describe('documents, emergency and supplies', () => {
  it('reminds to renew documents ahead of expiry', () => {
    const passport = { id: 'p', kind: 'Passport' as const, holder: 'Me', renewalLeadDays: 120, receiptIds: [] };
    expect(renewalState({ ...passport, expiresOn: '2027-02-01' }, '2026-11-24')).toBe('renew-now');
    expect(renewalState({ ...passport, expiresOn: '2027-12-01' }, '2026-11-24')).toBe('ok');
    expect(renewalState({ ...passport, expiresOn: '2026-11-01' }, '2026-11-24')).toBe('expired');
    expect(renewalState(passport, '2026-11-24')).toBe('no-expiry');
    expect(parseHousehold({ documents: [{ id: 'd', kind: 'ID card', holder: 'Me' }] }).documents[0].renewalLeadDays).toBe(90);
  });

  it('scales the emergency kit and tracks expiring food', () => {
    const kit = emergencyKit(2);
    expect(kit[0]).toMatchObject({ item: 'Drinking water', quantity: '40 l', done: false });
    const sheet = { ...emptyHousehold().emergency, kit: [{ ...kit[0], done: true, expiresOn: '2026-12-15' }, kit[1]] };
    expect(kitProgress(sheet, '2026-11-24')).toMatchObject({ done: 1, total: 2, expiring: [expect.objectContaining({ item: 'Drinking water' })] });
  });

  it('tracks stock against reorder points', () => {
    let data = withData({ supplies: [{ id: 's', name: 'Dishwasher tabs', category: 'Kitchen', stock: 10, reorderAt: 8, target: 60 }] });
    data = consumeSupply(data, 's', 3);
    expect(isLow(data.supplies[0])).toBe(true);
    expect(toBuy(data.supplies[0])).toBe(53);
    data = restock(data, 's', 53, '2026-11-24');
    expect(data.supplies[0]).toMatchObject({ stock: 60, lastBought: '2026-11-24' });
    expect(consumeSupply(data, 's', 100).supplies[0].stock).toBe(0);
  });
});

describe('storage', () => {
  it('parses safely and round-trips', () => {
    expect(parseHousehold('junk')).toEqual(emptyHousehold());
    const data = withData({ tasks: [task({ blockId: 'morning-prime' })], items: [item({ receiptIds: [1, 1] })], log: [{ id: 'l', taskId: 'gone', date: '2026-01-01', receiptIds: [] }] });
    const parsed = parseHousehold(JSON.parse(JSON.stringify(data)));
    expect(parsed.log).toEqual([]);
    expect(parsed.items[0].receiptIds).toEqual([1]);
    expect(parsed.tasks[0].blockId).toBe('morning-prime');
    expect(parseHousehold(parsed)).toEqual(parsed);
  });
});
