// Pairing the Modulo capture browser extension: a long-lived workload token bound to the
// knowledge-flow namespace plus a one-hour grant it renews itself. Nothing else is reachable with them.
import { authenticatedRequest } from '../../services/authenticatedRequest';
import { FLOW_PLUGIN_ID } from './knowledgeFlow';
import { request } from './workspaceTools/shared';

export interface Workload { id: string; pluginId: string; permissions: string[]; expiresAt: string; revoked: boolean }
const PERMISSIONS = ['state.read', 'state.write'];
export const PAIRING_DAYS = 90;

/** The code the extension accepts: base64url JSON with the address, workload token and grant. */
export function pairingCode(base: string, workload: string, grant: string, grantExpiresAt: string): string {
  const json = JSON.stringify({ v: 1, base, workload, grant, grantExpiresAt });
  const bytes = new TextEncoder().encode(json);
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createPairing(base = window.location.origin): Promise<{ code: string; workload: Workload }> {
  const issued = await request<{ workload: Workload; token: string }>('/api/plugin-state/workloads', { pluginId: FLOW_PLUGIN_ID, permissions: PERMISSIONS, lifetimeSeconds: PAIRING_DAYS * 86_400 });
  const grant = await request<{ grant: { expiresAt: string }; token: string }>('/api/plugin-state/grants', { pluginId: FLOW_PLUGIN_ID, permissions: PERMISSIONS, lifetimeSeconds: 3600 });
  return { code: pairingCode(base, issued.token, grant.token, grant.grant.expiresAt), workload: issued.workload };
}

export async function listPairings(): Promise<Workload[]> {
  const all = await request<Workload[]>('/api/plugin-state/workloads');
  return all.filter((item) => item.pluginId === FLOW_PLUGIN_ID);
}

export async function revokePairing(id: string): Promise<void> {
  const response = await authenticatedRequest(`/api/plugin-state/workloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!response.ok) throw new Error(`Could not revoke (${response.status}).`);
}
