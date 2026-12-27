import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyKitData, type HobbyKit, type KitData } from '../../hobbyKits';
import { emptyHomelabData, type HomelabData } from '../../homelab';
import { parseStlBuffer } from '../../hardware/StlViewportCanvas';
import { HardwareDesignView } from '../../hardware/HardwareDesignView';
import { SoftwareSpecsView, computeBenchmarkDeltaPct } from '../SoftwareSpecsView';
import { HomelabOperationsView } from '../../../../packs/homelab/HomelabViews';

let mockHomelab: HomelabData = emptyHomelabData();

vi.mock('../../useHomelabStore', () => ({
  useHomelabStore: () => {
    const [state, setState] = useState<HomelabData>(mockHomelab);
    return [
      state,
      (updater: HomelabData | ((prev: HomelabData) => HomelabData)) => {
        setState((prev) => {
          const next = typeof updater === 'function' ? updater(prev) : updater;
          mockHomelab = next;
          return next;
        });
      },
      true,
    ] as const;
  },
}));

const MOCK_HOST = {
  profile: 'workstation',
  processors: 8,
  load: 1.42,
  memoryTotalBytes: 32 * 1024 ** 3,
  memoryAvailableBytes: 20 * 1024 ** 3,
};

vi.mock('../../shell/hostStatus', () => ({
  hostTone: () => 'calm',
  useHostStatus: () => MOCK_HOST,
}));

vi.mock('../../usePluginNamespace', () => ({
  usePluginNamespace: () => ({
    records: [],
    loading: false,
    error: null,
  }),
}));

vi.mock('../../../../services/authenticatedRequest', () => ({
  authenticatedRequest: vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      profile: 'workstation',
      processors: 8,
      load: 1.2,
      memoryTotalBytes: 32 * 1024 ** 3,
      memoryAvailableBytes: 21 * 1024 ** 3,
    }),
  }),
}));

function makeKit(id: string): HobbyKit {
  return {
    id,
    label: id,
    collections: [],
    prompts: [],
  } as unknown as HobbyKit;
}

function StatefulKitHarness({
  kitId,
  initial,
  Component,
}: {
  kitId: string;
  initial?: KitData;
  Component: typeof SoftwareSpecsView;
}) {
  const [data, setData] = useState<KitData>(() => initial ?? emptyKitData());
  return (
    <Component
      kit={makeKit(kitId)}
      data={data}
      persist={(updater) => {
        setData((prev) => updater(prev));
        return true;
      }}
      onLogEntry={vi.fn()}
      onSaveEntry={vi.fn()}
      onRemoveEntry={vi.fn()}
    />
  );
}

describe('Engineering Workbenches Interactive Studios', () => {
  beforeEach(() => {
    mockHomelab = emptyHomelabData();
  });

  it('parses ASCII STL mesh geometry and bounding box accurately', () => {
    const asciiStl = `solid bracket
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 10 0 0
      vertex 0 20 5
    endloop
  endfacet
endsolid bracket`;
    const bytes = new TextEncoder().encode(asciiStl);
    const mesh = parseStlBuffer(bytes.buffer);
    expect(mesh.triangleCount).toBe(1);
    expect(mesh.sizeMm).toEqual({ x: 10, y: 20, z: 5 });
    expect(mesh.radius).toBeGreaterThan(0);
  });

  it('creates a CAD design inline and adds BOM rows without modals', () => {
    render(<StatefulKitHarness kitId="hobby-hardware-design" Component={HardwareDesignView} />);
    const input = screen.getByTestId('cad-new-design-input');
    fireEvent.change(input, { target: { value: 'Sensor Enclosure Rev B' } });
    fireEvent.submit(input.closest('form')!);

    expect(screen.getAllByText('Sensor Enclosure Rev B').length).toBeGreaterThan(0);

    // Switch right inspector to BOM tab and add a part inline
    fireEvent.click(screen.getByRole('button', { name: /BOM/i }));
    fireEvent.change(screen.getByPlaceholderText(/Part \/ MPN/i), { target: { value: 'STM32H743' } });
    fireEvent.click(screen.getByRole('button', { name: /\+ Add BOM item/i }));

    expect(screen.getByText('STM32H743')).toBeTruthy();
  });

  it('creates a Full-Stack spec inline, renders live Markdown preview, and toggles acceptance checklist', () => {
    render(<StatefulKitHarness kitId="hobby-full-stack" Component={SoftwareSpecsView} />);

    const newInput = screen.getByLabelText('New Spec');
    fireEvent.change(newInput, { target: { value: 'Event Router v2 RFC' } });
    fireEvent.click(screen.getByLabelText('Create Spec'));

    expect(screen.getByDisplayValue('Event Router v2 RFC')).toBeTruthy();

    // Edit Markdown and confirm live split preview renders heading
    const editor = screen.getByLabelText('Specification Markdown');
    fireEvent.change(editor, { target: { value: '# Architecture\n\nZero-copy **ring buffer**.' } });
    expect(screen.getByRole('heading', { name: 'Architecture' })).toBeTruthy();

    // Add and toggle an acceptance criterion inline
    const checkInput = screen.getByLabelText('New acceptance criterion');
    fireEvent.change(checkInput, { target: { value: 'Pass failover chaos test' } });
    fireEvent.keyDown(checkInput, { key: 'Enter' });

    const checkBtn = screen.getByText('Pass failover chaos test');
    expect(checkBtn).toBeTruthy();
    fireEvent.click(checkBtn);
    expect(screen.getByText('1/1 (100%)')).toBeTruthy();
  });

  it('computes benchmark deltas and renders SVG comparison bars in Low-Level Systems studio', () => {
    const delta = computeBenchmarkDeltaPct({
      id: 'b1',
      metric: 'p99 latency',
      baseline: 20,
      current: 12,
      unit: 'ms',
      lowerIsBetter: true,
    });
    expect(delta.improved).toBe(true);
    expect(delta.label).toBe('-40.0%');

    render(<StatefulKitHarness kitId="hobby-low-level" Component={SoftwareSpecsView} />);
    fireEvent.change(screen.getByLabelText('New Design Record'), { target: { value: 'SIMD Parser' } });
    fireEvent.click(screen.getByLabelText('Create Design Record'));

    fireEvent.change(screen.getByLabelText('Benchmark metric'), { target: { value: 'p99 latency' } });
    fireEvent.change(screen.getByLabelText('Baseline value'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Current value'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    expect(screen.getByText('-40.0%')).toBeTruthy();
    expect(screen.getByRole('img', { name: /p99 latency: baseline 20 ms, current 12 ms/i })).toBeTruthy();
  });

  it('renders Security Research PoC canvas with severity pills inline', () => {
    render(<StatefulKitHarness kitId="hobby-security-research" Component={SoftwareSpecsView} />);
    fireEvent.change(screen.getByLabelText('New Finding / Spec'), { target: { value: 'Bounds Bypass' } });
    fireEvent.click(screen.getByLabelText('Create Finding / Spec'));

    fireEvent.click(screen.getByRole('button', { name: 'Critical' }));
    const pocArea = screen.getByLabelText('PoC reproduction script');
    fireEvent.change(pocArea, { target: { value: 'curl -s http://target/exploit' } });
    expect((pocArea as HTMLTextAreaElement).value).toBe('curl -s http://target/exploit');
  });

  it('renders Homelab Control Room with live host sparklines, inline service add, and 1-click status cycle', () => {
    render(<HomelabOperationsView />);
    expect(screen.getByTestId('homelab-control-room')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Host memory usage sparkline/i })).toBeTruthy();
    expect(screen.getByRole('img', { name: /CPU load average sparkline/i })).toBeTruthy();

    // Add a service inline (no modal)
    const nameInput = screen.getByLabelText('New service or host name');
    fireEvent.change(nameInput, { target: { value: 'Grafana' } });
    fireEvent.change(screen.getByLabelText('New asset dashboard URL'), {
      target: { value: 'https://grafana.local' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    expect(screen.getByText('Grafana')).toBeTruthy();

    // Cycle status 1-click from Online -> Degraded
    const statusPill = screen.getByTitle('Click to cycle status');
    expect(statusPill.textContent).toBe('Online');
    fireEvent.click(statusPill);
    expect(statusPill.textContent).toBe('Degraded');

    // Switch to Change & Incident Log tab and log inline
    fireEvent.click(screen.getByRole('button', { name: /Change & Incident Log/i }));
    const logInput = screen.getByLabelText('New change or incident title');
    fireEvent.change(logInput, { target: { value: 'Upgrade Prometheus v3' } });
    fireEvent.click(screen.getByRole('button', { name: /^Log$/i }));
    expect(screen.getByText('Upgrade Prometheus v3')).toBeTruthy();
  });
});
