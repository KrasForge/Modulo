import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceViewProps } from '../../plugins/types';
import { emptyHomelabData } from '../../homelab';
import { HomelabBackupsView, HomelabCustodyView, HomelabServicesView, HomelabSlicesView } from '../HomelabOikosViews';
import { ago, bytes, type HomelabStatus } from '../homelabStatus';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
vi.mock('../../useHomelabStore', () => ({ useHomelabStore: () => [{ ...emptyHomelabData(), runs: [{ id: 'r', type: 'Incident', title: 'Disk full', date: '2026-12-01', minutes: 5, status: 'Done', outcome: 'Logs were too large', nextAction: '' }] }] }));

const quiet = { avg10: 0, avg60: 1.5, avg300: 0 };
const STATUS: HomelabStatus = {
  schema: 'oikos.homelab-v1', collected_at: new Date().toISOString(), host: 'server', kernel: '7', up_seconds: 10,
  slices: [{ name: 'oikos-core.slice', present: true, memory_bytes: 512 * 1024 ** 2, memory_low_bytes: null, memory_max_bytes: 1024 ** 3, oom_kills: 2, cpu_pressure: quiet, memory_pressure: quiet }, { name: 'praxis-cells.slice', present: false }],
  heavy_solver: { holder: 'lean', waiting: 1, samples_24h: 20, held_24h: 4, waited_24h: 1, longest_queue_24h: 3 },
  services: [{ name: 'nats', state: 'failed', restarts: 7, since: null, memory_bytes: null }], failed_units: ['nats.service'],
  generations: [{ number: 23, at: new Date().toISOString(), digest: 'fr795qfcx1wi', current: true, booted: false }], inputs: [], mesh: null,
  open_ports: [{ protocol: 'tcp', port: 22, process: 'sshd', reachable: true }, { protocol: 'tcp', port: 6789, process: 'x', reachable: false }],
  tetragon: { version: '1.8.0', policies: [{ name: 'custody-path-guard', enabled: true, enforces: false, events: { post: 52 }, hooks: ['security_file_open'] }] },
  custody: [{ name: 'internal_eng', mode: '0755', owner: 'modulo', closed: false, is_directory: true }], telemetry: { days: 30, spans: 2, violations: 1 },
  backups: { segments: 3, newest_segment_at: new Date().toISOString(), bases: [], bytes: 5, growth: [], last_pull_at: null },
  drills: { running: false, asked: false, receipts: [{ id: 'drill-1', at: '2026-12-31T05:00:00Z', ok: false, error: 'the base backup does not match its digest', seconds: 4, sha256: 'ab' }] },
};
const props = { navigateView: vi.fn() } as unknown as WorkspaceViewProps;
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => { request.mockReset(); request.mockResolvedValue(answer(200, STATUS)); });

describe('Homelab & Oikos Ops', () => {
  it('shows memory, kills and the lock as the server reports them', async () => {
    render(<HomelabSlicesView />);
    expect(await screen.findByText('512 MiB of 1.0 GiB')).toBeInTheDocument();
    expect(screen.getByText('2 killed for memory')).toBeInTheDocument();
    expect(screen.getByText('Not running')).toBeInTheDocument();
    expect(screen.getByText('lean')).toBeInTheDocument();
    expect(screen.getByText('4 of 20 samples')).toBeInTheDocument();
  });

  it('says what could not be read, and which port is reachable', async () => {
    render(<HomelabServicesView />);
    expect(await screen.findByText('Failed: nats.service')).toBeInTheDocument();
    expect(screen.getByText('The server could not read this.')).toBeInTheDocument();
    expect(screen.getByText('22/tcp')).toBeInTheDocument();
    expect(screen.queryByText('6789/tcp')).not.toBeInTheDocument();
  });

  it('marks a policy that only reports and a custody directory that is open', async () => {
    render(<HomelabCustodyView />);
    expect(await screen.findByText('Only reports')).toBeInTheDocument();
    expect(screen.getByText('Open to others')).toBeInTheDocument();
  });

  it('asks the server for a drill and shows a failed one as failed', async () => {
    render(<HomelabBackupsView {...props} />);
    expect(await screen.findByText('the base backup does not match its digest')).toBeInTheDocument();
    expect(screen.getByText('Disk full')).toBeInTheDocument();
    request.mockResolvedValueOnce(answer(202, { state: 'asked' }));
    await userEvent.click(screen.getByRole('button', { name: 'Run clean-room backup drill' }));
    expect(request).toHaveBeenCalledWith('/api/host/homelab/backup-drill', { method: 'POST' });
    expect(await screen.findByRole('button', { name: 'Drill is running…' })).toBeDisabled();
    expect(screen.queryByText('Restored')).not.toBeInTheDocument();
  });

  it('shows no values at all when the server is not connected or the user may not see it', async () => {
    request.mockResolvedValue(answer(404, { code: 'homelab_not_connected' }));
    const { unmount } = render(<HomelabSlicesView />);
    expect(await screen.findByText('This server does not report its state to Modulo.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/GiB|MiB/);
    unmount();
    request.mockResolvedValue(answer(403, {}));
    render(<HomelabSlicesView />);
    expect(await screen.findByText('Only administrators can see the state of the server.')).toBeInTheDocument();
  });

  it('says so when the values are old', async () => {
    request.mockResolvedValue(answer(200, { ...STATUS, collected_at: new Date(Date.now() - 3_600_000).toISOString() }));
    render(<HomelabSlicesView />);
    await waitFor(() => expect(screen.getByText(/These values are old/)).toBeInTheDocument());
  });

  it('formats sizes and ages', () => {
    expect([bytes(null), bytes(10), bytes(3 * 1024 ** 3)]).toEqual(['—', '10 B', '3.0 GiB']);
    const now = Date.parse('2026-12-31T12:00:00Z');
    expect([ago(null, now), ago('2026-12-31T11:30:00Z', now), ago('2026-12-31T02:00:00Z', now), ago('2026-12-20T12:00:00Z', now)]).toEqual(['never', '30 min ago', '10 h ago', '11 days ago']);
  });
});
