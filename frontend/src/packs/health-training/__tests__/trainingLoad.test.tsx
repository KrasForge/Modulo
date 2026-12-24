import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as requests from '../../../services/authenticatedRequest';
import { ageText, type TableAge } from '../../../features/workspace/ledger/ages';
import { MetronAge } from '../../../features/workspace/ledger/MetronAge';
import type { PlannedWorkout, WorkoutPlannerData } from '../../../features/workspace/workoutPlanner';
import { loadOf, loadRatio } from '../trainingLoad';
import { TrainingLoadPanel } from '../TrainingLoadPanel';

const workout = (date: string, durationMinutes: number, done = true): PlannedWorkout => ({ id: date, date, title: 'Run', type: 'Cardio', durationMinutes, done, exercises: [] });
const data: WorkoutPlannerData = { version: 1, workouts: [workout('2026-01-28', 60), workout('2026-01-22', 30), workout('2026-01-21', 40), workout('2026-01-01', 70), workout('2025-12-31', 500), workout('2026-01-27', 90, false)] };
const answer = vi.fn<() => Promise<Response>>();
beforeEach(() => { vi.spyOn(requests, 'authenticatedRequest').mockImplementation(() => answer()); });
afterEach(() => { vi.restoreAllMocks(); });

test('acute is a week, chronic the average week of four, and plans do not count', () => {
  const days = loadOf(data, '2026-01-28');
  expect(days).toHaveLength(84);
  expect(days.at(-1)).toEqual({ day: '2026-01-28', acute: 90, chronic: 50 });
  expect(loadRatio(days.at(-1)!)).toBe(1.8);
  expect(loadRatio({ day: '', acute: 5, chronic: 0 })).toBeUndefined();
});

test('the panel has its own numbers without Metron, and says where they are from', async () => {
  answer.mockRejectedValue(new TypeError('Failed to fetch'));
  const { rerender } = render(<TrainingLoadPanel data={data} today="2026-01-28" />);
  expect(await screen.findByText(/Added up by Modulo/)).toBeVisible();
  expect(screen.getByText('1.80')).toBeVisible();
  rerender(<TrainingLoadPanel data={{ version: 1, workouts: [] }} today="2026-01-28" />);
  expect(screen.queryByText('Training load')).toBeNull();
});

test('the panel prefers what Metron published', async () => {
  answer.mockResolvedValue(Response.json({ snapshotId: 's', recordedAt: '2026-01-28T05:00:00Z', days: [{ day: '2026-01-27', acute: 210, chronic: 200 }] }));
  render(<TrainingLoadPanel data={data} today="2026-01-28" />);
  expect(await screen.findByText(/From Metron, published .* up to 2026-01-27/)).toBeVisible();
  expect(screen.getByText('1.05')).toBeVisible();
});

test('the age of a table is said in words', async () => {
  const now = Date.parse('2026-01-10T12:00:00Z');
  const age: TableAge = { view: 'finance', asset: 'personal_ledger', state: 'fresh', recordedAt: '2026-01-10T09:00:00Z', lagSeconds: 10, maxLagSeconds: 86_400 };
  expect(ageText(age, now)).toEqual({ text: 'Published 3 hours ago.', warn: false });
  expect(ageText({ ...age, state: 'stale', lagSeconds: 400_000 }, now)).toEqual({ warn: true, text: 'Published 3 hours ago, and out of date: the source was last read 4 days ago, 1 day is the limit.' });
  expect(ageText({ ...age, state: 'down', recordedAt: null }, now)).toMatchObject({ warn: true });
  answer.mockResolvedValue(Response.json({ tables: [{ ...age, state: 'down', recordedAt: null }] }));
  const { rerender, container } = render(<MetronAge part="finance" />);
  expect(await screen.findByRole('status')).toHaveTextContent('Metron cannot be reached. What you enter here works without it.');
  rerender(<MetronAge part="journal" />);
  expect(container).toBeEmptyDOMElement();
});

test('an account without Metron sees nothing of it', async () => {
  answer.mockResolvedValue(Response.json({ code: 'LedgerNotConfigured' }, { status: 404 }));
  const { container } = render(<MetronAge part="finance" />);
  await vi.waitFor(() => expect(answer).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
