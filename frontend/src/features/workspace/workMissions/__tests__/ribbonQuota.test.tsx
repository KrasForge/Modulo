import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

const { quota } = vi.hoisted(() => ({ quota: vi.fn() }));
vi.mock('../../../praxis/praxisApi', async (original) => ({ ...(await original<object>()), praxisApi: { quota } }));

import { PhysicsCustodyRibbon, type PhysicsCustodyRibbonProps } from '../PhysicsCustodyRibbon';

it('asks for the subscription pools only once System Status is open (#066)', async () => {
  quota.mockResolvedValue({ available: true, floor_pct: 20, parked: [], pools: [{ id: 'local_llama', label: 'Local Llama (Air-Gap)', cloud: false, state: 'ready' }] });
  const props = {
    activeEnclave: 'internal_eng', altitude: 'flight_deck', activeWipCount: 1, maxConcurrentEpics: 3,
    clingoVerdict: { status: 'OPTIMAL_SAT', slackHours: 1, conflictCount: 0 },
    oikosSlice: { worktree_mem_gib: 1, worktree_mem_cap_gib: 2, active_worktrees: 0, max_worktrees: 2, solver_lock_state: 'IDLE' },
    onRequestEnclaveSwitch: vi.fn(), onConfirmEnclaveSwitch: vi.fn(), onCancelEnclaveSwitch: vi.fn(), onSelectAltitude: vi.fn(), onRunPlanCycle: vi.fn(),
  } as unknown as PhysicsCustodyRibbonProps;
  render(<PhysicsCustodyRibbon {...props} />);
  expect(quota).not.toHaveBeenCalled();
  await userEvent.click(screen.getByTestId('oikos-telemetry-pills'));
  expect(await screen.findByTestId('quota-pool-local_llama')).toHaveTextContent('Ready');
});
