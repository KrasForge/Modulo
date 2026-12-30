import type { TaskEnclave } from './praxisApi';

export const ENCLAVES: Record<TaskEnclave, string> = {
  internal_eng: 'Internal engineering', personal_vault: 'Personal vault', engagement_airgap: 'Client engagement', pdk_nda_airgap: 'PDK under NDA',
};
