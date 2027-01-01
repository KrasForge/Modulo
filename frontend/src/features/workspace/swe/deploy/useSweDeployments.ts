import { useCallback, useEffect, useState } from 'react';
import type { TaskEnclave } from '../../../praxis/praxisApi';
import {
  sweDeployApi,
  SweDeployError,
  type DeploymentCell,
  type DeploymentListResponse,
  type DeploymentRun,
  type LaunchDeployInput,
  type PreflightDeployPlan,
  type SteerAction,
  type WaveHandoffMode,
} from './sweDeployApi';

export interface SweDeploymentsState {
  list: DeploymentListResponse | null;
  activeRun: DeploymentRun | null;
  preflight: PreflightDeployPlan | null;
  preflighting: boolean;
  launching: boolean;
  steering: boolean;
  error: SweDeployError | null;
  refreshList: () => Promise<void>;
  compilePreflight: (packageIds?: string[]) => Promise<PreflightDeployPlan | null>;
  launch: (input: Omit<LaunchDeployInput, 'enclave' | 'repo'>) => Promise<DeploymentRun | null>;
  steerCell: (deploymentId: string, cellId: string, action: SteerAction, note?: string) => Promise<DeploymentRun | null>;
  advanceWave: (deploymentId: string) => Promise<DeploymentRun | null>;
  setHandoff: (deploymentId: string, mode: WaveHandoffMode) => Promise<DeploymentRun | null>;
  cellForPackage: (packageId: string) => { run: DeploymentRun; cell: DeploymentCell } | null;
  clearError: () => void;
}

export function useSweDeployments(
  enclave: TaskEnclave | null,
  repo: string | null,
  releaseSlice?: string,
  maxWorktrees = 4,
  onMutated?: () => void,
): SweDeploymentsState {
  const [list, setList] = useState<DeploymentListResponse | null>(null);
  const [preflight, setPreflight] = useState<PreflightDeployPlan | null>(null);
  const [preflighting, setPreflighting] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [steering, setSteering] = useState(false);
  const [error, setError] = useState<SweDeployError | null>(null);

  const refreshList = useCallback(async () => {
    if (!enclave || !repo) {
      setList(null);
      return;
    }
    try {
      const next = await sweDeployApi.list(enclave, repo);
      setList(next);
    } catch {
      // Non-fatal: keep existing list state if endpoint is momentarily unreachable
    }
  }, [enclave, repo]);

  useEffect(() => {
    setPreflight(null);
    setError(null);
    void refreshList();
  }, [refreshList]);

  const compilePreflight = useCallback(async (packageIds?: string[]) => {
    if (!enclave || !repo) return null;
    setPreflighting(true);
    setError(null);
    try {
      const compiled = await sweDeployApi.preflight({
        enclave,
        repo,
        releaseSlice: releaseSlice || undefined,
        packageIds,
        maxWorktrees,
      });
      setPreflight(compiled);
      return compiled;
    } catch (err) {
      const deployErr = err instanceof SweDeployError ? err : new SweDeployError(500, 'server_error', {});
      setError(deployErr);
      return null;
    } finally {
      setPreflighting(false);
    }
  }, [enclave, repo, releaseSlice, maxWorktrees]);

  const launch = useCallback(async (input: Omit<LaunchDeployInput, 'enclave' | 'repo'>) => {
    if (!enclave || !repo) return null;
    setLaunching(true);
    setError(null);
    try {
      const run = await sweDeployApi.launch({
        ...input,
        enclave,
        repo,
        releaseSlice: releaseSlice || undefined,
        maxWorktrees,
      });
      await refreshList();
      onMutated?.();
      return run;
    } catch (err) {
      const deployErr = err instanceof SweDeployError ? err : new SweDeployError(500, 'server_error', {});
      setError(deployErr);
      return null;
    } finally {
      setLaunching(false);
    }
  }, [enclave, repo, releaseSlice, maxWorktrees, refreshList, onMutated]);

  const steerCell = useCallback(async (deploymentId: string, cellId: string, action: SteerAction, note = '') => {
    if (!enclave) return null;
    setSteering(true);
    setError(null);
    try {
      const updated = await sweDeployApi.steer(deploymentId, cellId, enclave, action, note);
      await refreshList();
      return updated;
    } catch (err) {
      const deployErr = err instanceof SweDeployError ? err : new SweDeployError(500, 'server_error', {});
      setError(deployErr);
      return null;
    } finally {
      setSteering(false);
    }
  }, [enclave, refreshList]);

  const advanceWave = useCallback(async (deploymentId: string) => {
    if (!enclave) return null;
    setSteering(true);
    setError(null);
    try {
      const updated = await sweDeployApi.advanceWave(deploymentId, enclave);
      await refreshList();
      onMutated?.();
      return updated;
    } catch (err) {
      const deployErr = err instanceof SweDeployError ? err : new SweDeployError(500, 'server_error', {});
      setError(deployErr);
      return null;
    } finally {
      setSteering(false);
    }
  }, [enclave, refreshList, onMutated]);

  const setHandoff = useCallback(async (deploymentId: string, mode: WaveHandoffMode) => {
    if (!enclave) return null;
    setSteering(true);
    setError(null);
    try {
      const updated = await sweDeployApi.setHandoff(deploymentId, enclave, mode);
      await refreshList();
      onMutated?.();
      return updated;
    } catch (err) {
      const deployErr = err instanceof SweDeployError ? err : new SweDeployError(500, 'server_error', {});
      setError(deployErr);
      return null;
    } finally {
      setSteering(false);
    }
  }, [enclave, refreshList, onMutated]);

  const activeRun =
    list?.runs.find((r) => r.status === 'running' || r.status === 'quota_parked' || r.status === 'paused') ?? null;

  const cellForPackage = useCallback(
    (packageId: string) => {
      for (const run of list?.runs ?? []) {
        if (run.status === 'completed' || run.status === 'aborted') continue;
        const cell = run.cells.find((c) => c.package_id === packageId);
        if (cell) return { run, cell };
      }
      return null;
    },
    [list],
  );

  return {
    list,
    activeRun,
    preflight,
    preflighting,
    launching,
    steering,
    error,
    refreshList,
    compilePreflight,
    launch,
    steerCell,
    advanceWave,
    setHandoff,
    cellForPackage,
    clearError: () => setError(null),
  };
}
