import { createContext, useContext } from 'react';
import type { SweDeploymentsState } from './useSweDeployments';

export const SweDeployContext = createContext<SweDeploymentsState | null>(null);

export function useSweDeployContext(): SweDeploymentsState | null {
  return useContext(SweDeployContext);
}
