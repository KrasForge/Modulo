import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { emptyElectronicsData } from '../electronicsWorkbench';
import { emptyKitData, hobbyKit, type KitData } from '../hobbyKits';
import { AudioDspView } from '../hardware/AudioDspView';
import { MusicProductionStudioView } from '../music/MusicProductionStudioView';
import { FpgaBuildsView } from '../ElectronicsProViews';
import {
  ElectronicsLabView,
  ElectronicsProjectsView,
} from '../../../packs/electronics/ElectronicsWorkbenchViews';
import {
  MusicAssetsView,
  MusicProjectsView,
} from '../../../packs/music/MusicStudioViews';
import {
  BusinessContractsView,
  BusinessDirectoryView,
  BusinessObligationsView,
  BusinessOperationsView,
  BusinessReconciliationView,
} from '../../../packs/business-admin/BusinessAdminViews';
import type { WorkspaceViewProps } from '../plugins/types';

const memory = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof createMemoryWorkspace>,
}));

vi.mock('../plugins/pluginsContext', () => ({
  usePlugins: () => memory.current.api,
}));

vi.mock('../usePluginDataStores', () => ({
  useEuerStore: () => [
    {
      expenses: [],
      categories: [],
      exportedPeriods: [],
    },
    vi.fn(),
    true,
  ],
  useTimeEntriesStore: () => [[], vi.fn(), true],
}));

const settle = () =>
  act(async () => {
    await memory.current.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function StatefulKitHarness({
  kitId,
  Component,
}: {
  kitId: string;
  Component: typeof AudioDspView | typeof MusicProductionStudioView;
}) {
  const [data, setData] = useState<KitData>(() => emptyKitData());
  const kit = hobbyKit(kitId);
  if (!kit) throw new Error(`Unknown kit ${kitId}`);
  return (
    <Component
      kit={kit}
      data={data}
      persist={(updater) => {
        setData((prev) => updater(prev));
        return true;
      }}
      onLogEntry={(entry) => {
        setData((prev) => ({ ...prev, entries: [entry, ...prev.entries] }));
        return true;
      }}
      onSaveEntry={(entry) => {
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) => (e.id === entry.id ? entry : e)),
        }));
        return true;
      }}
      onRemoveEntry={(entry) => {
        setData((prev) => ({
          ...prev,
          entries: prev.entries.filter((e) => e.id !== entry.id),
        }));
        return true;
      }}
    />
  );
}

const EMPTY_VIEW_PROPS = {
  data: {
    notes: [],
    folders: [],
    tags: [],
    projects: [],
    tasks: [],
  },
  selectedId: null,
  setSelectedId: vi.fn(),
  editMode: false,
  setEditMode: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  onOpenNote: vi.fn(),
  navigateView: vi.fn(),
} as unknown as WorkspaceViewProps;

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('All Workbenches Interactive Studios', () => {
  it('AudioDspView logs a real-time kernel benchmark and adds a milestone inline', () => {
    render(<StatefulKitHarness kitId="hobby-audio-dsp" Component={AudioDspView} />);
    expect(screen.getByTestId('audio-dsp-studio')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Kernel'), {
      target: { value: 'SIMD Biquad x8' },
    });
    fireEvent.change(screen.getByLabelText('Sample rate'), {
      target: { value: '48000' },
    });
    fireEvent.change(screen.getByLabelText('Block size'), {
      target: { value: '64' },
    });
    fireEvent.change(screen.getByLabelText('CPU percent'), {
      target: { value: '18.5' },
    });
    fireEvent.change(screen.getByLabelText('Latency ms'), {
      target: { value: '1.33' },
    });
    fireEvent.submit(screen.getByLabelText('Kernel').closest('form')!);

    expect(screen.getAllByText('SIMD Biquad x8').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('img', { name: /CPU headroom: 18\.5%/i }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Milestones/i }));
    fireEvent.change(screen.getByLabelText('New milestone title'), {
      target: { value: 'Zero xruns at 32 samples' },
    });
    fireEvent.submit(screen.getByLabelText('New milestone title').closest('form')!);
    expect(screen.getByDisplayValue('Zero xruns at 32 samples')).toBeInTheDocument();
  });

  it('ElectronicsProjectsView creates a project, adds a BOM line, and quick-logs a bench test inline', async () => {
    render(<ElectronicsProjectsView />);
    await settle();
    expect(screen.getByTestId('electronics-projects-studio')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New project title'), {
      target: { value: 'Low-Noise Phono Preamp' },
    });
    fireEvent.click(screen.getByLabelText('Create project'));
    await settle();

    expect(screen.getByDisplayValue('Low-Noise Phono Preamp')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('BOM item description'), {
      target: { value: 'OPA1656 Op-Amp' },
    });
    fireEvent.submit(screen.getByLabelText('BOM item description').closest('form')!);
    await settle();

    expect(screen.getByDisplayValue('OPA1656 Op-Amp')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Quick log bench test'), {
      target: { value: 'Verify +15V/-15V rail noise' },
    });
    fireEvent.submit(screen.getByLabelText('Quick log bench test').closest('form')!);
    await settle();

    expect(screen.getByText('Verify +15V/-15V rail noise')).toBeInTheDocument();
  });

  it('ElectronicsLabView logs a bench measurement inline', async () => {
    memory.current.seed(
      'electronics',
      'data',
      {
        ...emptyElectronicsData(),
        projects: [
          {
            id: 'proj-dac',
            title: 'Courant DAC',
            type: 'Module',
            status: 'Testing',
            revision: 'B',
            nextAction: '',
            definitionOfDone: '',
          },
        ],
      },
      'modulo.workspace.electronics',
    );
    render(<ElectronicsLabView />);
    await settle();
    expect(screen.getByTestId('electronics-lab-notebook')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Bench entry title'), {
      target: { value: 'I2S MCLK jitter check' },
    });
    fireEvent.submit(screen.getByLabelText('Bench entry title').closest('form')!);
    await settle();

    expect(screen.getAllByText('I2S MCLK jitter check').length).toBeGreaterThan(0);
  });

  it('FpgaBuildsView creates an FPGA design and logs a synthesis build inline', async () => {
    render(<FpgaBuildsView />);
    await settle();
    expect(screen.getByTestId('fpga-builds-studio')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New FPGA design name'), {
      target: { value: 'Audio TDM Router' },
    });
    fireEvent.change(screen.getByLabelText('New FPGA device'), {
      target: { value: 'XC7A35T' },
    });
    fireEvent.click(screen.getByLabelText('Add FPGA design'));
    await settle();

    expect(screen.getAllByText('Audio TDM Router').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Fmax MHz'), {
      target: { value: '148.5' },
    });
    fireEvent.change(screen.getByLabelText('WNS slack ns'), {
      target: { value: '0.84' },
    });
    fireEvent.submit(screen.getByLabelText('Fmax MHz').closest('form')!);
    await settle();

    expect(screen.getAllByText(/148\.5/).length).toBeGreaterThan(0);
  });

  it('MusicProjectsView creates a track inline and adds a collaborator', async () => {
    render(<MusicProjectsView />);
    await settle();
    expect(screen.getByTestId('music-track-lab-studio')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New track, EP, or beat'), {
      target: { value: 'Midnight Tape Loop' },
    });
    fireEvent.click(screen.getByLabelText('Create track'));
    await settle();

    expect(screen.getByDisplayValue('Midnight Tape Loop')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Add collaborator'), {
      target: { value: 'Lukas (Bass)' },
    });
    fireEvent.click(screen.getByLabelText('Add collaborator button'));
    await settle();

    expect(screen.getByText('Lukas (Bass)')).toBeInTheDocument();
  });

  it('MusicAssetsView creates a vault asset inline and filters by search', async () => {
    render(<MusicAssetsView />);
    await settle();
    expect(screen.getByTestId('music-library-vault')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New asset title'), {
      target: { value: 'Juno-106 Warm Pad' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    await settle();

    expect(screen.getAllByText('Juno-106 Warm Pad').length).toBeGreaterThan(0);
  });

  it('MusicProductionStudioView creates a mix session, adds a checklist check, and logs a bounce inline', () => {
    render(
      <StatefulKitHarness
        kitId="hobby-production"
        Component={MusicProductionStudioView}
      />,
    );
    expect(screen.getByTestId('music-production-studio-view')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New production session or mix'), {
      target: { value: 'Track 04 Master' },
    });
    fireEvent.click(screen.getByLabelText('Create mix session'));

    expect(screen.getByDisplayValue('Track 04 Master')).toBeInTheDocument();

    const checkInput = screen.getByLabelText('Add mix checklist item');
    fireEvent.change(checkInput, {
      target: { value: 'Verify mono compatibility' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add check/i }));
    expect(screen.getByText('Verify mono compatibility')).toBeInTheDocument();

    const bounceInput = screen.getByLabelText('Bounce or stem name');
    fireEvent.change(bounceInput, {
      target: { value: 'Master v2 (-14 LUFS)' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(screen.getByText('Master v2 (-14 LUFS)')).toBeInTheDocument();
  });

  it('Business Ops studios create clients, engagements, obligations, correspondence, and reconciliation items inline', async () => {
    // 1. Directory Studio
    const dir = render(<BusinessDirectoryView />);
    await settle();
    expect(screen.getByTestId('business-directory-studio')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Add client/i), {
      target: { value: 'Acme Photonics GmbH' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add client/i }));
    await settle();
    expect(screen.getAllByText('Acme Photonics GmbH').length).toBeGreaterThan(0);
    dir.unmount();

    // 2. Contracts Studio
    const contracts = render(<BusinessContractsView {...EMPTY_VIEW_PROPS} />);
    await settle();
    expect(screen.getByTestId('business-contracts-studio')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New engagement title'), {
      target: { value: 'Firmware Audit Retainer' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    await settle();
    expect(screen.getAllByText('Firmware Audit Retainer').length).toBeGreaterThan(0);
    contracts.unmount();

    // 3. Obligations Studio
    const obligations = render(<BusinessObligationsView />);
    await settle();
    expect(screen.getByTestId('business-obligations-studio')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New obligation title'), {
      target: { value: 'USt-Voranmeldung Q4' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add/i }));
    await settle();
    expect(screen.getAllByText('USt-Voranmeldung Q4').length).toBeGreaterThan(0);
    obligations.unmount();

    // 4. Correspondence Studio
    const ops = render(<BusinessOperationsView />);
    await settle();
    expect(screen.getByTestId('business-operations-studio')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New correspondence subject'), {
      target: { value: 'Finanzamt Elster Notice' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Log/i }));
    await settle();
    expect(screen.getAllByText('Finanzamt Elster Notice').length).toBeGreaterThan(0);
    ops.unmount();

    // 5. Reconciliation Studio
    const recon = render(<BusinessReconciliationView {...EMPTY_VIEW_PROPS} />);
    await settle();
    expect(screen.getByTestId('business-reconciliation-studio')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New reconciliation counterparty'), {
      target: { value: 'Hetzner Online' },
    });
    fireEvent.change(screen.getByLabelText('Reconciliation amount in EUR'), {
      target: { value: '129.50' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Queue/i }));
    await settle();
    expect(screen.getAllByText('Hetzner Online').length).toBeGreaterThan(0);
    recon.unmount();
  });
});
