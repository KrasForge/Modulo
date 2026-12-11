import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentsView, EmergencyView, HousingView, InventoryView, MaintenanceView, MetersView, SuppliesView } from '../HouseholdViews';
import { HOUSEHOLD_NAMESPACE, HOUSEHOLD_SCHEMA, emptyHousehold, parseHousehold, type HouseholdData } from '../household';
import { parseMealPlanner, emptyMealPlanner } from '../mealPlanner';
import { addDays, isoDate } from '../planner';
import { calendarBlockOverview } from '../calendarPlanner';
import { createEmptyPara } from '../para';
import { emptyWorkoutPlanner } from '../workoutPlanner';
import { emptyEducation } from '../education';
import homeMaintenancePlugin from '../../../packs/personal-life/plugins/homeMaintenancePlugin';
import homeInventoryPlugin from '../../../packs/personal-life/plugins/homeInventoryPlugin';
import { placedMode } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const stored = (): HouseholdData => parseHousehold(memory.current.value(HOUSEHOLD_NAMESPACE, 'data') ?? emptyHousehold());
const seed = (data: Partial<HouseholdData>) => memory.current.seed(HOUSEHOLD_NAMESPACE, 'data', { ...emptyHousehold(), ...data }, HOUSEHOLD_SCHEMA);
const today = isoDate(new Date());

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Home views', () => {
  it('adds common jobs and moves them on when done', async () => {
    const user = userEvent.setup();
    render(<MaintenanceView />);
    await settle();
    await user.click(screen.getByRole('button', { name: 'Common jobs' }));
    await user.click(screen.getByRole('checkbox', { name: /Test smoke alarms/ }));
    await user.click(screen.getByRole('button', { name: 'Add 1 job' }));
    await settle();
    expect(stored().tasks).toEqual([expect.objectContaining({ title: 'Test smoke alarms', nextDue: today, templateId: 'smoke-alarms' })]);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await settle();
    const data = stored();
    expect(data.log).toHaveLength(1);
    expect(data.tasks[0].nextDue.slice(0, 4)).toBe(String(Number(today.slice(0, 4)) + 1));
  });

  it('finds items by where they are and checks the insured sum', async () => {
    seed({
      items: [{ id: 'i', name: 'Cordless drill', category: 'Tools', room: 'Basement', place: 'tool cupboard, top shelf', quantity: 1, price: 2500, statutoryWarranty: true, receiptIds: [] }, { id: 'j', name: 'Kettle', category: 'Kitchen', quantity: 1, statutoryWarranty: true, receiptIds: [] }],
      housing: { ...emptyHousehold().housing, contentsInsuredSum: 2000 },
    });
    const user = userEvent.setup();
    render(<InventoryView />);
    await settle();
    expect(screen.getByText('125% of sum')).toBeInTheDocument();
    expect(screen.getByText(/underinsured/)).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search inventory' }), 'top shelf');
    expect(screen.getByText('Cordless drill')).toBeInTheDocument();
    expect(screen.queryByText('Kettle')).not.toBeInTheDocument();
  });

  it('records meter readings from the card', async () => {
    seed({ meters: [{ id: 'm', name: 'Strom', kind: 'Electricity', unit: 'kWh', active: true }], readings: [{ id: 'r', meterId: 'm', date: addDays(today, -30), value: 1000 }] });
    const user = userEvent.setup();
    render(<MetersView />);
    await settle();
    await user.type(screen.getByLabelText('New reading for Strom'), '1250');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await settle();
    expect(stored().readings.map((reading) => reading.value)).toEqual([1000, 1250]);
  });

  it('flags a late service-charge statement', async () => {
    seed({ housing: { ...emptyHousehold().housing, statements: [{ id: 's', periodStart: '2024-01-01', periodEnd: '2024-12-31', receivedOn: '2026-02-01', totalCosts: 1500, advancesPaid: 1200, status: 'Received', lines: [], receiptIds: [] }] } });
    render(<HousingView />);
    await settle();
    expect(screen.getByText(/^2024 · back-payment/)).toBeInTheDocument();
    expect(screen.getByText('Arrived late: back-payment not owed')).toBeInTheDocument();
  });

  it('shows renewal state of documents', async () => {
    seed({ documents: [{ id: 'd', kind: 'Passport', holder: 'Alex', expiresOn: addDays(today, -1), renewalLeadDays: 120, receiptIds: [] }] });
    render(<DocumentsView />);
    await settle();
    const row = screen.getByText('Passport · Alex').closest('li')!;
    expect(within(row).getByText('Expired')).toBeInTheDocument();
  });

  it('creates the emergency-supplies checklist for the household size', async () => {
    seed({ emergency: { ...emptyHousehold().emergency, people: 2 } });
    const user = userEvent.setup();
    render(<EmergencyView />);
    await settle();
    await user.click(screen.getByRole('button', { name: 'Create checklist (BBK guidance)' }));
    await settle();
    expect(stored().emergency.kit[0]).toMatchObject({ item: 'Drinking water', quantity: '40 l' });
    expect(screen.getByText('0/16 ready')).toBeInTheDocument();
  });

  it('puts low supplies on the Meals shopping list once', async () => {
    seed({ supplies: [{ id: 's', name: 'Dishwasher tabs', category: 'Kitchen', unit: 'pcs', stock: 5, reorderAt: 8, target: 60, store: 'dm' }, { id: 't', name: 'Bulbs', category: 'Batteries & bulbs', stock: 4, reorderAt: 1, target: 4 }] });
    const user = userEvent.setup();
    render(<SuppliesView />);
    await settle();
    await user.click(screen.getByRole('button', { name: 'Add low items to shopping list' }));
    await settle();
    const meals = parseMealPlanner(memory.current.value('meal-planner', 'data') ?? emptyMealPlanner());
    expect(meals.groceries).toEqual([expect.objectContaining({ title: 'Dishwasher tabs', quantity: '55', unit: 'pcs', category: 'Household', store: 'dm', checked: false })]);
    expect(screen.getByRole('button', { name: 'Add low items to shopping list' })).toBeDisabled();
    expect(screen.getByText('On list')).toBeInTheDocument();
  });
});

describe('Home wiring', () => {
  it('places every household tab, documents under Security & Identity', () => {
    const views: ViewContribution[] = [];
    const context = { addView: (view: ViewContribution) => views.push(view) } as never;
    void homeMaintenancePlugin.activate(context);
    void homeInventoryPlugin.activate(context);
    expect(Object.fromEntries(views.map((view) => [view.id, placedMode(view)]))).toEqual({
      'home-maintenance': 'life-home', 'home-meters': 'life-home', 'home-housing': 'life-home', 'home-supplies': 'life-home',
      'home-emergency': 'life-home', 'home-documents': 'security', 'home-inventory': 'life-home',
    });
  });

  it('shows maintenance jobs with a day block in the calendar', () => {
    const household = { ...emptyHousehold(), tasks: [{ id: 't', title: 'Bleed radiators', room: 'Living room', recurrence: null, nextDue: '2026-11-24', blockId: 'reset' as const, active: true }] };
    const overview = calendarBlockOverview('2026-11-24', '', createEmptyPara(), emptyMealPlanner(), emptyWorkoutPlanner(), emptyEducation(), undefined, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, household);
    expect(overview.reset).toEqual([{ id: 't', title: 'Bleed radiators', source: 'Home', done: false, detail: 'Maintenance · Living room' }]);
  });
});
