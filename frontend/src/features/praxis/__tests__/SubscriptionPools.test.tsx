import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { api } = vi.hoisted(() => ({ api: { quota: vi.fn() } }));
vi.mock('../praxisApi', async importOriginal => ({ ...(await importOriginal<object>()), praxisApi: api }));

import { parkedLabel, timeUntil } from '../quotaText';
import { ParkedTask, SubscriptionPools } from '../SubscriptionPools';

const at = (minutes: number) => Math.floor(Date.now() / 1000) + minutes * 60;

beforeEach(() => api.quota.mockReset());

describe('SubscriptionPools', () => {
  it('shows the tighter window of each pool, its reset and the reserve', async () => {
    api.quota.mockResolvedValue({ available: true, floor_pct: 20, parked: [{ process_id: 'p', attempt_id: 'a', parked_until_epoch_sec: at(9), pool_id: 'ultra_gemini', window: '5h' }], pools: [
      { id: 'claude_max', label: 'Claude Max', cloud: true, state: 'ready', source: 'exact', remaining_5h_pct: 72, remaining_weekly_pct: 90, reset_5h_epoch_sec: at(134), reset_weekly_epoch_sec: at(5000) },
      { id: 'ultra_gemini', label: 'AI Ultra • Gemini', cloud: true, state: 'reserved', source: 'estimate', remaining_5h_pct: 80, remaining_weekly_pct: 12.4, reset_5h_epoch_sec: at(10), reset_weekly_epoch_sec: at(2 * 1440 + 180) },
      { id: 'local_llama', label: 'Local Llama (Air-Gap)', cloud: false, state: 'unavailable' },
    ] });
    render(<SubscriptionPools />);
    const claude = await screen.findByTestId('quota-pool-claude_max');
    expect(screen.getByRole('heading')).toHaveTextContent('Subscription Pools (20% Interactive Reserve Protected)');
    expect(claude).toHaveTextContent(/Claude Max \(5h\)72% • Resets 2h1[34]m/);
    expect(within(claude).getByRole('meter')).toHaveAttribute('aria-valuenow', '72');
    expect(screen.getByTestId('quota-pool-ultra_gemini')).toHaveTextContent(/\(week\)~12% • Resets 2d [23]h/);
    expect(screen.getByTestId('quota-pool-local_llama')).toHaveTextContent('Not available');
    expect(screen.getByText(/1 task is paused/)).toBeInTheDocument();
  });

  it('says when nothing is known instead of drawing empty gauges', async () => {
    api.quota.mockResolvedValueOnce({ available: false, pools: [], parked: [] }).mockRejectedValueOnce(new Error('down'));
    const first = render(<SubscriptionPools />);
    expect(await screen.findByText('No worker has reported its pools.')).toBeInTheDocument();
    first.unmount();
    render(<SubscriptionPools />);
    expect(await screen.findByText('Praxis did not answer.')).toBeInTheDocument();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('says when a parked task goes on, and lets its owner decide', async () => {
    const park = { parked_until_epoch_sec: new Date(2026, 11, 30, 14, 30).getTime() / 1000, pool_id: 'ultra_gemini', window: '5h' as const };
    expect(parkedLabel(park, new Date(2026, 11, 30, 9))).toMatch(/^Paused • Resumes 14:30 \S+ \(Ultra 5h reset\)$/);
    expect(parkedLabel(park, new Date(2026, 11, 29, 9))).toMatch(/Resumes Wed/);
    expect(timeUntil(60, 0)).toBe('1m');
    const onResume = vi.fn();
    render(<ParkedTask park={park} busy={false} onResume={onResume} />);
    await userEvent.click(screen.getByRole('button', { name: 'Override Floor (Use last 20%)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run on Local Llama' }));
    expect(onResume.mock.calls).toEqual([['floor'], ['local']]);
  });
});
