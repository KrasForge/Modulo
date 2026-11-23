import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthMeasurementsView, HealthOverviewView, HealthSymptomsView } from '../HealthTrackerView';
import healthTrackerPlugin from '../plugins/builtins/healthTrackerPlugin';
import { placedMode } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
import { HEALTH_TRACKER_NAMESPACE, HEALTH_TRACKER_SCHEMA, emptyHealthTracker, parseHealthTracker, type HealthTrackerData } from '../healthTracker';
import { isoDate, addDays } from '../planner';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/PluginProvider', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const stored = (): HealthTrackerData => parseHealthTracker(memory.current.value(HEALTH_TRACKER_NAMESPACE, 'data') ?? emptyHealthTracker());
const today = isoDate(new Date());

const seed = (): HealthTrackerData => ({
  ...emptyHealthTracker(),
  metrics: [{ id: 'bp', name: 'Blood pressure', unit: 'mmHg', primaryLabel: 'Systolic', secondaryLabel: 'Diastolic', high: 130, secondaryHigh: 85, archived: false }],
  readings: [
    { id: 'r1', metricId: 'bp', date: addDays(today, -3), value: 125, secondary: 80 },
    { id: 'r2', metricId: 'bp', date: addDays(today, -1), value: 142, secondary: 91 },
  ],
  medications: [{ id: 'm1', name: 'Ramipril', dosage: '5 mg', doseTimes: ['08:00'], asNeeded: false, foodTiming: 'Any time', startDate: addDays(today, -10), active: true, unitsPerDose: 1, refillLeadDays: 7 }],
});

beforeEach(() => {
  localStorage.clear();
  memory.current = createMemoryWorkspace();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Health tracker view', () => {
  it('surfaces attention items and logs today’s dose to plugin state', async () => {
    memory.current.seed(HEALTH_TRACKER_NAMESPACE, 'data', seed(), HEALTH_TRACKER_SCHEMA);
    const user = userEvent.setup();
    const navigateView = vi.fn();
    render(<HealthOverviewView navigateView={navigateView} />);
    await settle();

    expect(screen.getByText('Blood pressure above range')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Blood pressure above range: open measurements/ }));
    expect(navigateView).toHaveBeenCalledWith('health-measurements');
    expect(screen.getByText('Unlogged doses yesterday')).toBeInTheDocument();

    const slot = screen.getByRole('group', { name: 'Ramipril at 08:00' });
    await user.click(within(slot).getByRole('button', { name: 'Taken' }));
    await settle();
    expect(stored().doses).toEqual([expect.objectContaining({ medicationId: 'm1', date: today, slot: '08:00', status: 'Taken' })]);
    expect(within(slot).getByRole('button', { name: 'Taken' })).toHaveAttribute('aria-pressed', 'true');

    // Clicking the active status again clears the slot.
    await user.click(within(slot).getByRole('button', { name: 'Taken' }));
    await settle();
    expect(stored().doses).toEqual([]);
  });

  it('shows the measurement series with its latest value and trend', async () => {
    memory.current.seed(HEALTH_TRACKER_NAMESPACE, 'data', seed(), HEALTH_TRACKER_SCHEMA);
    render(<HealthMeasurementsView />);
    await settle();
    expect(screen.getByText('142/91 mmHg')).toBeInTheDocument();
    expect(screen.getByText('Above range')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Blood pressure trend, 2 readings/ })).toBeInTheDocument();
  });

  it('records a symptom and shows it on the timeline', async () => {
    const user = userEvent.setup();
    render(<HealthSymptomsView />);
    await settle();
    await user.click(screen.getAllByRole('button', { name: 'Log symptom' })[0]);
    await user.type(screen.getByLabelText('Symptom'), 'Headache');
    await user.type(screen.getByLabelText('Body location'), 'Left temple');
    const buttons = screen.getAllByRole('button', { name: 'Log symptom' });
    await user.click(buttons[buttons.length - 1]);
    await settle();
    expect(stored().symptoms).toEqual([expect.objectContaining({ name: 'Headache', date: today, severity: 3, location: 'Left temple' })]);
    expect(screen.getAllByText('Headache').length).toBeGreaterThan(0);
  });

  it('registers one Health hub tab per job, keeping health-tracker as the overview route', () => {
    const views: ViewContribution[] = [];
    void healthTrackerPlugin.activate({ addView: (view: ViewContribution) => views.push(view) } as never);
    expect(views.map((view) => [view.id, view.label])).toEqual([
      ['health-tracker', 'Health overview'], ['health-measurements', 'Measurements'], ['health-medications', 'Medications'],
      ['health-symptoms', 'Symptoms'], ['health-appointments', 'Appointments'], ['health-profile', 'Health profile'], ['health-care-items', 'Care items'],
    ]);
    expect(views.every((view) => placedMode(view) === 'health')).toBe(true);
  });
});
