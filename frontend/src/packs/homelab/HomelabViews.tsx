import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  DatabaseBackup,
  ExternalLink,
  History,
  LayoutGrid,
  Network,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { Badge, Button, Checkbox, Input, Textarea, cn } from '@/ui';
import { authenticatedRequest } from '../../services/authenticatedRequest';
import { hostTone, useHostStatus, type HostStatus } from '../../features/workspace/shell/hostStatus';
import {
  CardGrid,
  Choice,
  ConfirmDelete,
  DashboardEmpty,
  DashboardGrid,
  EmptyPanel,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  FilterChips,
  HealthSummary,
  LinkOut,
  ListRow,
  ListRows,
  Metric,
  MetricRow,
  Panel,
  RecordCard,
  RecordSheet,
  SearchInput,
  StatusBadge,
  Toolbar,
  ViewShell,
} from '../../features/workspace/viewkit';
import { PopoverEditor } from '../../features/workspace/EntryPopover';
import { backupAge, backupHealthState, parseBackupHealth } from '../../features/workspace/backupHealth';
import {
  HOMELAB_ASSET_TYPES,
  HOMELAB_RUN_STATUSES,
  HOMELAB_RUN_TYPES,
  HOMELAB_STATUSES,
  newHomelabId,
  type HomelabAsset,
  type HomelabRun,
} from '../../features/workspace/homelab';
import { isoDay } from '../../features/workspace/para';
import { addDays } from '../../features/workspace/planner';
import type { WorkspaceViewProps } from '../../features/workspace/plugins/types';
import { useHomelabStore } from '../../features/workspace/useHomelabStore';
import { usePluginNamespace } from '../../features/workspace/usePluginNamespace';

const CRITICALITIES = ['Low', 'Medium', 'High'] as const;

const CRITICALITY_VARIANT: Record<HomelabAsset['criticality'], 'outline' | 'secondary' | 'warning'> = {
  Low: 'outline',
  Medium: 'secondary',
  High: 'warning',
};

const blankAsset = (): HomelabAsset => ({
  id: newHomelabId('asset'),
  name: '',
  type: 'Service',
  status: 'Planned',
  environment: 'Home',
  criticality: 'Medium',
  notes: '',
});

/** Asset fields shared by the create form and the edit sheet. */
function AssetFields({
  draft,
  setDraft,
  assets,
}: {
  draft: HomelabAsset;
  setDraft: (next: HomelabAsset) => void;
  assets: HomelabAsset[];
}) {
  const hosts = assets.filter((item) => item.id !== draft.id);
  return (
    <>
      <FieldGroup legend="Asset" columns={2}>
        <Field label="Name" className="sm:col-span-2">
          <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </Field>
        <Choice
          label="Type"
          value={draft.type}
          options={HOMELAB_ASSET_TYPES}
          onChange={(type) => setDraft({ ...draft, type: type as HomelabAsset['type'] })}
        />
        <Choice
          label="Status"
          value={draft.status}
          options={HOMELAB_STATUSES}
          onChange={(status) => setDraft({ ...draft, status: status as HomelabAsset['status'] })}
        />
        <Choice
          label="Criticality"
          value={draft.criticality}
          options={CRITICALITIES}
          hint="High-criticality assets are checked for a completed backup on the dashboard."
          onChange={(criticality) => setDraft({ ...draft, criticality: criticality as HomelabAsset['criticality'] })}
        />
        <Field label="Environment">
          <Input value={draft.environment} onChange={(event) => setDraft({ ...draft, environment: event.target.value })} />
        </Field>
      </FieldGroup>
      <FieldGroup legend="Placement & access" columns={2}>
        <Choice
          label="Runs on host"
          value={draft.hostId ?? ''}
          clearable
          clearLabel="Top level"
          placeholder="Top level"
          hint="Groups this asset under the machine or network that carries it."
          options={hosts.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(hostId) => setDraft({ ...draft, hostId: hostId || undefined })}
          className="sm:col-span-2"
        />
        <Field label="Address / IP">
          <Input
            value={draft.address ?? ''}
            onChange={(event) => setDraft({ ...draft, address: event.target.value || undefined })}
          />
        </Field>
        <Field label="URL" hint="Rendered as a link on the asset.">
          <Input
            type="url"
            placeholder="https://"
            value={draft.url ?? ''}
            onChange={(event) => setDraft({ ...draft, url: event.target.value || undefined })}
          />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea rows={3} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
        </Field>
      </FieldGroup>
    </>
  );
}

export function HomelabAssetsView() {
  const [data, setData] = useHomelabStore();
  const [draft, setDraft] = useState(blankAsset);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [openId, setOpenId] = useState<string | null>(null);

  const add = () => {
    if (!draft.name.trim()) return;
    setData((current) => ({ ...current, assets: [...current.assets, { ...draft, name: draft.name.trim() }] }));
    setDraft(blankAsset());
  };

  const removeAsset = (id: string) =>
    setData((current) => ({
      ...current,
      assets: current.assets
        .filter((item) => item.id !== id)
        .map((item) => (item.hostId === id ? { ...item, hostId: undefined } : item)),
      runs: current.runs.map((run) => (run.assetId === id ? { ...run, assetId: undefined } : run)),
    }));

  const hostName = (id?: string) => (id ? data.assets.find((item) => item.id === id)?.name : undefined);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.assets.filter((item) => {
      if (status !== 'all' && item.status !== status) return false;
      if (!needle) return true;
      return [item.name, item.type, item.environment, item.address, item.url, item.notes, hostName(item.hostId)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.assets, query, status]);

  /** `hostId` models a hierarchy, so render it as one instead of a string suffix. */
  const groups = useMemo(() => {
    const buckets = new Map<string, HomelabAsset[]>();
    filtered.forEach((item) => {
      const host = item.hostId && data.assets.some((candidate) => candidate.id === item.hostId) ? item.hostId : '';
      buckets.set(host, [...(buckets.get(host) ?? []), item]);
    });
    return [...buckets.entries()]
      .map(([hostId, assets]) => ({
        hostId,
        label: hostId ? `Hosted on ${hostName(hostId) ?? 'unknown host'}` : 'Top level',
        assets: [...assets].sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => (a.hostId === '' ? -1 : b.hostId === '' ? 1 : a.label.localeCompare(b.label)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, data.assets]);

  const open = data.assets.find((item) => item.id === openId) ?? null;

  const card = (item: HomelabAsset) => (
    <RecordCard
      key={item.id}
      title={item.name}
      onOpen={() => setOpenId(item.id)}
      badges={
        <>
          <Badge variant="secondary">{item.type}</Badge>
          <StatusBadge status={item.status} />
          <Badge variant={CRITICALITY_VARIANT[item.criticality]}>{item.criticality} criticality</Badge>
        </>
      }
      detail={
        <>
          <p>{[item.environment, item.address].filter(Boolean).join(' · ') || 'No address recorded'}</p>
          {item.url ? <LinkOut url={item.url} /> : null}
        </>
      }
      actions={
        <ConfirmDelete
          itemName={item.name}
          itemLabel="asset"
          onDelete={() => removeAsset(item.id)}
          consequence="Operations logged against it become general infrastructure, and anything hosted on it moves to top level."
        />
      }
    />
  );

  return (
    <ViewShell
      title="Infrastructure"
      icon={Network}
      subtitle="Devices, networks, VLANs, VMs, containers, services, domains, ownership, and operational criticality."
      actions={
        <PopoverEditor title="Add asset">
          <AssetFields draft={draft} setDraft={setDraft} assets={data.assets} />
          <Button onClick={add} disabled={!draft.name.trim()}>
            <Plus className="size-4" aria-hidden="true" />
            Add asset
          </Button>
        </PopoverEditor>
      }
      toolbar={
        <Toolbar>
          <SearchInput value={query} onChange={setQuery} placeholder="Search assets…" label="Search assets" />
          <FilterChips
            label="Filter assets by status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'all', label: 'All', count: data.assets.length },
              ...HOMELAB_STATUSES.map((value) => ({
                value,
                label: value,
                count: data.assets.filter((item) => item.status === value).length,
              })),
            ]}
          />
        </Toolbar>
      }
      bodyClassName="space-y-4 p-4"
    >
      {groups.length === 0 ? (
        <EmptyPanel
          icon={Server}
          size="page"
          title={data.assets.length === 0 ? 'No infrastructure assets' : 'No asset matches'}
          description={
            data.assets.length === 0
              ? 'Record the machines, networks and services the homelab actually runs.'
              : 'Try another search or status filter.'
          }
        />
      ) : (
        groups.map((group) => (
          <Panel
            key={group.hostId || 'top-level'}
            title={group.label}
            icon={group.hostId ? Server : Network}
            description={`${group.assets.length} asset${group.assets.length === 1 ? '' : 's'}`}
          >
            <CardGrid>{group.assets.map(card)}</CardGrid>
          </Panel>
        ))
      )}

      <RecordSheet
        record={open}
        onClose={() => setOpenId(null)}
        title={open?.name ?? ''}
        subtitle={open?.type}
        badges={
          open && (
            <>
              <StatusBadge status={open.status} />
              <Badge variant={CRITICALITY_VARIANT[open.criticality]}>{open.criticality} criticality</Badge>
            </>
          )
        }
        renderEdit={(current, setCurrent) => (
          <AssetFields draft={current} setDraft={setCurrent} assets={data.assets} />
        )}
        onSave={(next) =>
          setData((current) => ({
            ...current,
            assets: current.assets.map((item) => (item.id === next.id ? next : item)),
          }))
        }
        actions={
          open && (
            <ConfirmDelete
              itemName={open.name}
              itemLabel="asset"
              onDelete={() => {
                removeAsset(open.id);
                setOpenId(null);
              }}
              consequence="Operations logged against it become general infrastructure, and anything hosted on it moves to top level."
            />
          )
        }
      >
        {open && (
          <FactGrid>
            <Fact label="Environment" value={open.environment} />
            <Fact label="Criticality" value={open.criticality} emphasis />
            <Fact label="Runs on host" value={hostName(open.hostId)} placeholder="Top level" />
            <Fact label="Address / IP" value={open.address} />
            <Fact label="URL" value={open.url ? <LinkOut url={open.url} /> : ''} placeholder="No URL" wide />
            <Fact
              label="Hosted assets"
              value={
                data.assets
                  .filter((item) => item.hostId === open.id)
                  .map((item) => item.name)
                  .join(', ') || ''
              }
              placeholder="Nothing hosted here"
              wide
            />
            <Fact label="Notes" value={open.notes} wide />
          </FactGrid>
        )}
      </RecordSheet>
    </ViewShell>
  );
}

type ControlRoomTab = 'services' | 'log' | 'backups';

const STATUS_CYCLE: readonly HomelabAsset['status'][] = ['Online', 'Degraded', 'Offline', 'Planned'];

function assetStatusDot(status: HomelabAsset['status']): string {
  switch (status) {
    case 'Online':
      return 'bg-success';
    case 'Degraded':
      return 'bg-warning';
    case 'Offline':
      return 'bg-destructive';
    default:
      return 'bg-muted-foreground/60';
  }
}

function assetStatusPill(status: HomelabAsset['status']): string {
  switch (status) {
    case 'Online':
      return 'bg-success/15 text-success border-success/30';
    case 'Degraded':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'Offline':
      return 'bg-destructive/15 text-destructive border-destructive/30';
    default:
      return 'bg-surface-2 text-muted-foreground border-border';
  }
}

function runStatusPill(status: HomelabRun['status']): string {
  switch (status) {
    case 'Done':
      return 'bg-success/15 text-success border-success/30';
    case 'In progress':
      return 'bg-primary/15 text-primary border-primary/30';
    case 'Failed':
      return 'bg-destructive/15 text-destructive border-destructive/30';
    default:
      return 'bg-surface-2 text-muted-foreground border-border';
  }
}

function safeUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function TelemetrySparkline({
  points,
  maxValue,
  strokeClass,
  fillClass,
  label,
}: {
  points: number[];
  maxValue: number;
  strokeClass: string;
  fillClass: string;
  label: string;
}) {
  const width = 180;
  const height = 38;
  const padY = 4;
  const safeMax = Math.max(maxValue, ...points, 1);

  if (points.length === 0) {
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="h-9 w-full" role="img" aria-label={`${label} awaiting samples`}>
        <line
          x1="0"
          y1={height - 6}
          x2={width}
          y2={height - 6}
          className="stroke-border"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
      </svg>
    );
  }

  const samples = points.length === 1 ? [points[0], points[0]] : points;
  const coords = samples.map((val, idx) => {
    const x = (idx / (samples.length - 1)) * width;
    const clamped = Math.max(0, Math.min(safeMax, val));
    const y = height - padY - (clamped / safeMax) * (height - padY * 2);
    return { x, y };
  });

  const linePath = coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
  const last = coords[coords.length - 1];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-9 w-full overflow-visible" role="img" aria-label={label}>
      <path d={areaPath} className={fillClass} />
      <path d={linePath} fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={strokeClass} />
      <circle cx={last.x} cy={last.y} r="2.5" className={strokeClass.replace('stroke-', 'fill-')} />
    </svg>
  );
}

/**
 * Interactive Full-Bleed Homelab & Observability Control Room.
 * - Top: Live `/api/host` rolling SVG sparklines (Memory % + CPU Load), Service Matrix summary, Backup Health, manual Refresh
 * - Left: Segmented Services & Dashboards grid (inline add + 1-click status cycle) | Change & Incident Log (inline quick-log) | Backups & Probes table
 * - Right: Live inline Inspector for selected host/service or incident/change record (zero modal popups)
 */
export function HomelabOperationsView() {
  const [data, setData] = useHomelabStore();
  const hostFromHook = useHostStatus();
  const paperless = usePluginNamespace('paperless');

  const [tab, setTab] = useState<ControlRoomTab>('services');
  const [servicesLayout, setServicesLayout] = useState<'grid' | 'topology'>('grid');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [liveHost, setLiveHost] = useState<HostStatus | null>(null);
  const [memHistory, setMemHistory] = useState<number[]>([]);
  const [loadHistory, setLoadHistory] = useState<number[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [assetQuery, setAssetQuery] = useState('');
  const [assetStatusFilter, setAssetStatusFilter] = useState<string>('all');
  const [runQuery, setRunQuery] = useState('');
  const [runStatusFilter, setRunStatusFilter] = useState<string>('all');

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // Quick-add service/host inline fields
  const [newAssetName, setNewAssetName] = useState('');
  const [newAssetType, setNewAssetType] = useState<HomelabAsset['type']>('Service');
  const [newAssetAddress, setNewAssetAddress] = useState('');
  const [newAssetUrl, setNewAssetUrl] = useState('');

  // Quick-log incident/change inline fields
  const [newRunTitle, setNewRunTitle] = useState('');
  const [newRunType, setNewRunType] = useState<HomelabRun['type']>('Deployment');
  const [newRunAssetId, setNewRunAssetId] = useState('');

  const host = liveHost ?? hostFromHook;

  const recordSample = useCallback((sample: HostStatus) => {
    const memPct =
      sample.memoryTotalBytes > 0
        ? Math.round(((sample.memoryTotalBytes - sample.memoryAvailableBytes) / sample.memoryTotalBytes) * 100)
        : 0;
    setMemHistory((prev) => [...prev.slice(-23), memPct]);
    if (sample.load !== null) {
      setLoadHistory((prev) => [...prev.slice(-23), Number(sample.load?.toFixed(2))]);
    }
  }, []);

  const hookProfile = hostFromHook?.profile;
  const hookProcs = hostFromHook?.processors;
  const hookLoad = hostFromHook?.load;
  const hookMemTotal = hostFromHook?.memoryTotalBytes;
  const hookMemAvail = hostFromHook?.memoryAvailableBytes;

  useEffect(() => {
    if (
      hookProfile === undefined ||
      hookProcs === undefined ||
      hookMemTotal === undefined ||
      hookMemAvail === undefined
    ) {
      return;
    }
    const sample: HostStatus = {
      profile: hookProfile,
      processors: hookProcs,
      load: hookLoad ?? null,
      memoryTotalBytes: hookMemTotal,
      memoryAvailableBytes: hookMemAvail,
    };
    setLiveHost(sample);
    recordSample(sample);
  }, [hookProfile, hookProcs, hookLoad, hookMemTotal, hookMemAvail, recordSample]);

  const pollHostNow = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await authenticatedRequest('/api/host');
      if (response.ok) {
        const next = (await response.json()) as HostStatus;
        if (typeof next?.memoryTotalBytes === 'number' && typeof next?.processors === 'number') {
          setLiveHost(next);
          recordSample(next);
        }
      }
    } catch {
      // Keep last known sample cleanly
    } finally {
      setRefreshing(false);
    }
  }, [recordSample]);

  // Higher-frequency live sparkline sampling while the Control Room is actively open (every 15s)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollHostNow();
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [pollHostNow]);

  const backups = parseBackupHealth(
    paperless.records.find((record) => record.key === 'backup-health' && !record.deleted)?.value,
  ).map((health) => ({ health, state: backupHealthState(health) }));

  const healthyBackups = backups.filter((b) => b.state.healthy).length;
  const onlineAssets = data.assets.filter((a) => a.status === 'Online').length;
  const degradedAssets = data.assets.filter((a) => a.status === 'Degraded').length;
  const offlineAssets = data.assets.filter((a) => a.status === 'Offline').length;
  const plannedAssets = data.assets.filter((a) => a.status === 'Planned' || a.status === 'Retired').length;
  const restoreTestsPassed = data.runs.filter((r) => r.type === 'Restore Test' && r.status === 'Done').length;

  const memUsedPct =
    host && host.memoryTotalBytes > 0
      ? Math.round(((host.memoryTotalBytes - host.memoryAvailableBytes) / host.memoryTotalBytes) * 100)
      : null;
  const tone = host ? hostTone(host) : null;

  const assetName = (id?: string) => (id ? data.assets.find((item) => item.id === id)?.name ?? 'Removed asset' : 'General');

  const visibleAssets = useMemo(() => {
    const q = assetQuery.trim().toLowerCase();
    return [...data.assets]
      .filter((a) => {
        if (assetStatusFilter !== 'all' && a.status !== assetStatusFilter) return false;
        if (!q) return true;
        return [a.name, a.type, a.environment, a.address, a.url, a.notes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const order = (s: HomelabAsset['status']) =>
          s === 'Offline' ? 0 : s === 'Degraded' ? 1 : s === 'Online' ? 2 : 3;
        return order(a.status) - order(b.status) || a.name.localeCompare(b.name);
      });
  }, [data.assets, assetQuery, assetStatusFilter]);

  const visibleRuns = useMemo(() => {
    const q = runQuery.trim().toLowerCase();
    return [...data.runs]
      .filter((r) => {
        if (runStatusFilter !== 'all' && r.status !== runStatusFilter) return false;
        if (!q) return true;
        return [r.title, r.type, r.outcome, r.nextAction, assetName(r.assetId)]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => b.date.localeCompare(a.date));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.runs, data.assets, runQuery, runStatusFilter]);

  const backupRuns = useMemo(
    () =>
      [...data.runs]
        .filter((r) => r.type === 'Backup' || r.type === 'Restore Test')
        .sort((a, b) => b.date.localeCompare(a.date)),
    [data.runs],
  );

  const activeAsset = useMemo(() => {
    if (selectedAssetId) {
      const found = data.assets.find((a) => a.id === selectedAssetId);
      if (found) return found;
    }
    return data.assets[0] ?? null;
  }, [data.assets, selectedAssetId]);

  const activeRun = useMemo(() => {
    if (selectedRunId) {
      const found = data.runs.find((r) => r.id === selectedRunId);
      if (found) return found;
    }
    return data.runs[0] ?? null;
  }, [data.runs, selectedRunId]);

  const addAssetInline = () => {
    const name = newAssetName.trim();
    if (!name) return;
    const item: HomelabAsset = {
      id: newHomelabId('asset'),
      name,
      type: newAssetType,
      status: 'Online',
      environment: 'Homelab',
      criticality: 'Medium',
      address: newAssetAddress.trim() || undefined,
      url: newAssetUrl.trim() || undefined,
      notes: '',
    };
    setData((cur) => ({ ...cur, assets: [...cur.assets, item] }));
    setSelectedAssetId(item.id);
    setNewAssetName('');
    setNewAssetAddress('');
    setNewAssetUrl('');
    setConfirmDelete(null);
  };

  const patchAsset = (id: string, patch: Partial<HomelabAsset>) => {
    setData((cur) => ({
      ...cur,
      assets: cur.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    }));
  };

  const cycleAssetStatus = (asset: HomelabAsset) => {
    const idx = STATUS_CYCLE.indexOf(asset.status);
    const next = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
    patchAsset(asset.id, { status: next });
  };

  const deleteAsset = (id: string) => {
    setData((cur) => ({
      ...cur,
      assets: cur.assets
        .filter((a) => a.id !== id)
        .map((a) => (a.hostId === id ? { ...a, hostId: undefined } : a)),
      runs: cur.runs.map((r) => (r.assetId === id ? { ...r, assetId: undefined } : r)),
    }));
    if (selectedAssetId === id) {
      setSelectedAssetId(data.assets.find((a) => a.id !== id)?.id ?? null);
    }
    setConfirmDelete(null);
  };

  const addRunInline = (override?: Partial<HomelabRun>) => {
    const title = (override?.title ?? newRunTitle).trim();
    if (!title) return;
    const item: HomelabRun = {
      id: newHomelabId('run'),
      type: override?.type ?? newRunType,
      title,
      assetId: override?.assetId ?? (newRunAssetId || undefined),
      date: isoDay(),
      minutes: override?.minutes ?? 30,
      status: override?.status ?? 'In progress',
      outcome: override?.outcome ?? '',
      nextAction: override?.nextAction ?? '',
    };
    setData((cur) => ({ ...cur, runs: [item, ...cur.runs] }));
    setSelectedRunId(item.id);
    if (!override) setNewRunTitle('');
    setConfirmDelete(null);
  };

  const patchRun = (id: string, patch: Partial<HomelabRun>) => {
    setData((cur) => ({
      ...cur,
      runs: cur.runs.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  };

  const deleteRun = (id: string) => {
    setData((cur) => ({ ...cur, runs: cur.runs.filter((r) => r.id !== id) }));
    if (selectedRunId === id) {
      setSelectedRunId(data.runs.find((r) => r.id !== id)?.id ?? null);
    }
    setConfirmDelete(null);
  };

  const topologyGroups = useMemo(() => {
    const validIds = new Set(data.assets.map((a) => a.id));
    const childrenByHost = new Map<string, HomelabAsset[]>();
    const topLevel: HomelabAsset[] = [];
    visibleAssets.forEach((asset) => {
      if (asset.hostId && validIds.has(asset.hostId)) {
        childrenByHost.set(asset.hostId, [...(childrenByHost.get(asset.hostId) ?? []), asset]);
      } else {
        topLevel.push(asset);
      }
    });
    // Also surface parent hosts whose children matched a filter even if the host didn't
    for (const hostId of childrenByHost.keys()) {
      if (!topLevel.some((a) => a.id === hostId)) {
        const parent = data.assets.find((a) => a.id === hostId);
        if (parent) topLevel.push(parent);
      }
    }
    return topLevel.map((host) => ({
      host,
      children: childrenByHost.get(host.id) ?? [],
    }));
  }, [data.assets, visibleAssets]);

  return (
    <div
      data-testid="homelab-control-room"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Calm Studio Header with Underline Tabs */}
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/30 px-5">
        <div className="flex items-center gap-5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                'size-2 shrink-0 rounded-full',
                offlineAssets > 0 || tone === 'full'
                  ? 'bg-destructive'
                  : degradedAssets > 0 || tone === 'busy'
                    ? 'bg-warning'
                    : 'bg-success',
              )}
            />
            <h1 className="truncate text-sm font-semibold text-foreground">Homelab</h1>
          </div>

          <nav aria-label="Homelab sections" className="flex h-12 items-stretch gap-1">
            {(
              [
                { id: 'services', label: `Services (${data.assets.length})` },
                { id: 'log', label: `Change & Incident Log (${data.runs.length})` },
                { id: 'backups', label: `Backups & Probes (${backups.length})` },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setConfirmDelete(null);
                  if (id === 'backups') setInspectorOpen(false);
                }}
                className={cn(
                  'relative flex items-center px-2.5 text-xs font-medium transition-colors',
                  tab === id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{label}</span>
                {tab === id && <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary" />}
              </button>
            ))}
          </nav>
        </div>

        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1.5 px-2.5 text-xs"
          onClick={() => void pollHostNow()}
          disabled={refreshing}
          aria-label="Refresh host telemetry"
        >
          <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          <span className="hidden sm:inline">Refresh</span>
        </Button>
      </header>

      {/* Quiet Single-Row Live Telemetry Bar (no 4-card KPI wall) */}
      <section className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-border bg-surface/20 px-5 py-2 text-xs">
        <div className="flex items-center gap-2.5">
          <Cpu className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">Memory</span>
          <span className="font-mono font-medium tabular-nums text-foreground">
            {host
              ? `${((host.memoryTotalBytes - host.memoryAvailableBytes) / 1024 ** 3).toFixed(1)}/${(host.memoryTotalBytes / 1024 ** 3).toFixed(0)} GB`
              : '—'}
          </span>
          {memUsedPct !== null && (
            <span
              className={cn(
                'font-mono tabular-nums',
                tone === 'full' ? 'text-destructive' : tone === 'busy' ? 'text-warning' : 'text-muted-foreground',
              )}
            >
              ({memUsedPct}%)
            </span>
          )}
          <div className="w-20">
            <TelemetrySparkline
              points={memHistory}
              maxValue={100}
              strokeClass={
                tone === 'full' ? 'stroke-destructive' : tone === 'busy' ? 'stroke-warning' : 'stroke-primary'
              }
              fillClass={
                tone === 'full' ? 'fill-destructive/15' : tone === 'busy' ? 'fill-warning/15' : 'fill-primary/15'
              }
              label="Host memory usage sparkline"
            />
          </div>
        </div>

        <div className="flex items-center gap-2.5 border-l border-border/70 pl-5">
          <Activity className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">Load (1m)</span>
          <span className="font-mono font-medium tabular-nums text-foreground">
            {host ? (host.load !== null ? host.load.toFixed(2) : 'n/a') : '—'}
          </span>
          {host && (
            <span className="hidden font-mono text-muted-foreground md:inline">
              / {host.processors}c
            </span>
          )}
          <div className="w-20">
            <TelemetrySparkline
              points={loadHistory}
              maxValue={Math.max(host?.processors ?? 4, 1)}
              strokeClass="stroke-success"
              fillClass="fill-success/15"
              label="CPU load average sparkline"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 border-l border-border/70 pl-5">
          <Server className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className="font-mono tabular-nums text-foreground">{onlineAssets} online</span>
          {degradedAssets > 0 && <span className="font-mono text-warning">{degradedAssets} degraded</span>}
          {offlineAssets > 0 && <span className="font-mono text-destructive">{offlineAssets} offline</span>}
          {plannedAssets > 0 && <span className="text-muted-foreground">· {plannedAssets} planned</span>}
        </div>

        <div className="ml-auto hidden items-center gap-2 border-l border-border/70 pl-5 xl:flex">
          <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">
            {backups.length > 0
              ? `${healthyBackups}/${backups.length} backup probes healthy`
              : `${restoreTestsPassed} restore test${restoreTestsPassed === 1 ? '' : 's'}`}
          </span>
        </div>
      </section>

      {/* Main Canvas + On-Demand Slide-In Inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="mx-auto max-w-[1360px] space-y-4">
          {tab === 'services' && (
            <div className="space-y-4">
              {/* Inline Quick-Add Host / Service Bar */}
              <div className="rounded-lg border border-border bg-surface/25 p-3">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1.4fr)_120px_130px_minmax(0,1.5fr)_auto]">
                  <Input
                    value={newAssetName}
                    onChange={(e) => setNewAssetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addAssetInline();
                      }
                    }}
                    placeholder="Add host, service, or dashboard (e.g. Grafana, Proxmox, NAS)…"
                    aria-label="New service or host name"
                    className="h-8 bg-background text-xs"
                  />
                  <select
                    aria-label="New asset type"
                    value={newAssetType}
                    onChange={(e) => setNewAssetType(e.target.value as HomelabAsset['type'])}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  >
                    {HOMELAB_ASSET_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <Input
                    value={newAssetAddress}
                    onChange={(e) => setNewAssetAddress(e.target.value)}
                    placeholder="IP / VLAN"
                    aria-label="New asset address"
                    className="h-8 bg-background font-mono text-xs"
                  />
                  <Input
                    value={newAssetUrl}
                    onChange={(e) => setNewAssetUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addAssetInline();
                      }
                    }}
                    placeholder="Dashboard URL (https://…)"
                    aria-label="New asset dashboard URL"
                    className="h-8 bg-background font-mono text-xs"
                  />
                  <Button size="sm" className="h-8" disabled={!newAssetName.trim()} onClick={addAssetInline}>
                    <Plus className="size-3.5" />
                    Add
                  </Button>
                </div>
              </div>

              {/* Filter & View Switcher Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by status"
                    value={assetStatusFilter}
                    onChange={(e) => setAssetStatusFilter(e.target.value)}
                    className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary"
                  >
                    <option value="all">All statuses</option>
                    {HOMELAB_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
                    <button
                      type="button"
                      onClick={() => setServicesLayout('grid')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors',
                        servicesLayout === 'grid'
                          ? 'bg-surface-2 text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <LayoutGrid className="size-3.5" />
                      <span>Cards</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setServicesLayout('topology')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors',
                        servicesLayout === 'topology'
                          ? 'bg-surface-2 text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Network className="size-3.5" />
                      <span>Topology</span>
                    </button>
                  </div>
                </div>

                <div className="relative w-56">
                  <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                  <Input
                    value={assetQuery}
                    onChange={(e) => setAssetQuery(e.target.value)}
                    placeholder="Filter hosts & services…"
                    aria-label="Filter hosts and services"
                    className="h-8 bg-background pl-8 text-xs"
                  />
                </div>
              </div>

              {visibleAssets.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface/15 p-10 text-center">
                  <Server className="mb-2 size-6 text-muted-foreground" />
                  <div className="text-sm font-medium text-foreground">
                    {data.assets.length === 0 ? 'No hosts or services tracked yet' : 'No matching hosts or services'}
                  </div>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Add your servers, containers, or dashboards above to monitor status and launch endpoints directly.
                  </p>
                </div>
              ) : servicesLayout === 'topology' ? (
                <div className="space-y-3" data-testid="homelab-topology-view">
                  {topologyGroups.map(({ host: node, children }) => {
                    const selected = inspectorOpen && activeAsset?.id === node.id;
                    const hostUrl = safeUrl(node.url);
                    return (
                      <div key={node.id} className="rounded-lg border border-border bg-surface/25">
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setSelectedAssetId(node.id);
                            setInspectorOpen(true);
                            setConfirmDelete(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedAssetId(node.id);
                              setInspectorOpen(true);
                            }
                          }}
                          className={cn(
                            'flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors',
                            selected ? 'bg-primary/8' : 'hover:bg-surface/60',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className={cn('size-2 shrink-0 rounded-full', assetStatusDot(node.status))} />
                            <Server className="size-4 shrink-0 text-muted-foreground" />
                            <span className="truncate text-sm font-semibold text-foreground">{node.name}</span>
                            <span className="text-xs text-muted-foreground">{node.type}</span>
                            {node.address && (
                              <span className="font-mono text-xs text-muted-foreground">{node.address}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {hostUrl && (
                              <a
                                href={hostUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                              >
                                <span>Open</span>
                                <ExternalLink className="size-3" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                cycleAssetStatus(node);
                              }}
                              title="Click to cycle status"
                              className={cn(
                                'rounded-md border px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80',
                                assetStatusPill(node.status),
                              )}
                            >
                              {node.status}
                            </button>
                          </div>
                        </div>

                        {children.length > 0 && (
                          <div className="border-t border-border/70 bg-background/60 px-4 py-2.5 pl-9">
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {children.map((child) => {
                                const childSelected = inspectorOpen && activeAsset?.id === child.id;
                                const childUrl = safeUrl(child.url);
                                return (
                                  <div
                                    key={child.id}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => {
                                      setSelectedAssetId(child.id);
                                      setInspectorOpen(true);
                                      setConfirmDelete(null);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setSelectedAssetId(child.id);
                                        setInspectorOpen(true);
                                      }
                                    }}
                                    className={cn(
                                      'flex cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs transition-colors',
                                      childSelected
                                        ? 'border-primary/60 bg-primary/8'
                                        : 'border-border bg-background hover:bg-surface/60',
                                    )}
                                  >
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        <span className={cn('size-1.5 shrink-0 rounded-full', assetStatusDot(child.status))} />
                                        <span className="truncate font-medium text-foreground">{child.name}</span>
                                      </div>
                                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                                        {[child.type, child.address].filter(Boolean).join(' · ')}
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {childUrl && (
                                        <a
                                          href={childUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          className="text-primary hover:opacity-80"
                                          aria-label={`Open ${child.name}`}
                                        >
                                          <ExternalLink className="size-3" />
                                        </a>
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          cycleAssetStatus(child);
                                        }}
                                        title="Click to cycle status"
                                        className={cn(
                                          'rounded border px-1.5 py-0.5 text-[11px] font-medium',
                                          assetStatusPill(child.status),
                                        )}
                                      >
                                        {child.status}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleAssets.map((asset) => {
                    const selected = inspectorOpen && activeAsset?.id === asset.id;
                    const dashboardUrl = safeUrl(asset.url);
                    return (
                      <div
                        key={asset.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedAssetId(asset.id);
                          setInspectorOpen(true);
                          setConfirmDelete(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedAssetId(asset.id);
                            setInspectorOpen(true);
                          }
                        }}
                        className={cn(
                          'flex cursor-pointer flex-col justify-between gap-2.5 rounded-lg border p-3.5 text-left transition-colors',
                          selected
                            ? 'border-primary/60 bg-primary/5'
                            : 'border-border bg-surface/25 hover:bg-surface/60',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={cn('size-2 shrink-0 rounded-full', assetStatusDot(asset.status))} />
                              <span className="truncate text-sm font-medium text-foreground">{asset.name}</span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span>{asset.type}</span>
                              {asset.environment && <span>· {asset.environment}</span>}
                              {asset.criticality === 'High' && (
                                <span className="rounded bg-warning/15 px-1 text-[11px] font-medium text-warning">
                                  High
                                </span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              cycleAssetStatus(asset);
                            }}
                            title="Click to cycle status"
                            className={cn(
                              'shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-80',
                              assetStatusPill(asset.status),
                            )}
                          >
                            {asset.status}
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs">
                          <span className="truncate font-mono text-muted-foreground">
                            {asset.address || (asset.hostId ? `on ${assetName(asset.hostId)}` : 'No address')}
                          </span>
                          {dashboardUrl ? (
                            <a
                              href={dashboardUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
                            >
                              <span>Dashboard</span>
                              <ExternalLink className="size-3" />
                            </a>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'log' && (
            <div className="space-y-4">
              {/* Inline Quick-Log Bar */}
              <div className="rounded-xl border border-border bg-surface/35 p-3">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,2fr)_140px_160px_auto]">
                  <Input
                    value={newRunTitle}
                    onChange={(e) => setNewRunTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addRunInline();
                      }
                    }}
                    placeholder="Log deployment, incident, maintenance, or restore test…"
                    aria-label="New change or incident title"
                    className="h-8 bg-background text-xs"
                  />
                  <select
                    aria-label="Log entry type"
                    value={newRunType}
                    onChange={(e) => setNewRunType(e.target.value as HomelabRun['type'])}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  >
                    {HOMELAB_RUN_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Target host or service"
                    value={newRunAssetId}
                    onChange={(e) => setNewRunAssetId(e.target.value)}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                  >
                    <option value="">General infrastructure</option>
                    {data.assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <Button size="sm" className="h-8" disabled={!newRunTitle.trim()} onClick={() => addRunInline()}>
                    <Plus className="size-3.5" />
                    Log
                  </Button>
                </div>
              </div>

              {/* Filter Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/40 p-0.5">
                  {(['all', ...HOMELAB_RUN_STATUSES] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setRunStatusFilter(st)}
                      className={cn(
                        'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                        runStatusFilter === st
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st === 'all' ? 'All' : st}
                    </button>
                  ))}
                </div>
                <div className="relative w-52">
                  <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                  <Input
                    value={runQuery}
                    onChange={(e) => setRunQuery(e.target.value)}
                    placeholder="Filter incidents & changes…"
                    aria-label="Filter incidents and changes"
                    className="h-8 bg-background pl-8 text-xs"
                  />
                </div>
              </div>

              {/* Timeline List */}
              {visibleRuns.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                  <Wrench className="mb-2 size-6 text-muted-foreground" />
                  <div className="text-sm font-medium text-foreground">No operational records yet</div>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Log a deployment, incident, backup, or restore test above to keep an audit trail for your cluster.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/30">
                  {visibleRuns.map((run) => {
                    const selected = activeRun?.id === run.id;
                    return (
                      <div
                        key={run.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedRunId(run.id);
                          setInspectorOpen(true);
                          setConfirmDelete(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedRunId(run.id);
                            setInspectorOpen(true);
                          }
                        }}
                        className={cn(
                          'flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors',
                          selected ? 'bg-primary/10' : 'hover:bg-surface/70',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={run.status === 'Done'}
                              aria-label={run.status === 'Done' ? `Reopen ${run.title}` : `Mark ${run.title} done`}
                              onCheckedChange={(checked) =>
                                patchRun(run.id, { status: checked === true ? 'Done' : 'Planned' })
                              }
                            />
                          </div>
                          <div className="min-w-0">
                            <div
                              className={cn(
                                'truncate text-xs font-semibold',
                                run.status === 'Done' ? 'line-through text-muted-foreground' : 'text-foreground',
                              )}
                            >
                              {run.title}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-foreground">
                                {run.type}
                              </span>
                              <span>{assetName(run.assetId)}</span>
                              <span className="font-mono">{run.date}</span>
                              {run.outcome && <span className="truncate">· {run.outcome}</span>}
                            </div>
                          </div>
                        </div>

                        <span
                          className={cn(
                            'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            runStatusPill(run.status),
                          )}
                        >
                          {run.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'backups' && (
            <div className="space-y-4">
              {/* Reported Backup Probes Table */}
              <div className="overflow-hidden rounded-xl border border-border bg-surface/30">
                <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-foreground">
                    <DatabaseBackup className="size-4 text-primary" />
                    <span>Backup Health Probes</span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {healthyBackups}/{backups.length} healthy
                  </span>
                </div>

                {backups.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    {paperless.error || 'No backup health probes have reported into the paperless namespace yet.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-surface/50 text-[10px] uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2 font-medium">Asset</th>
                          <th className="px-3 py-2 font-medium">State</th>
                          <th className="px-3 py-2 font-medium">Last Success</th>
                          <th className="px-3 py-2 font-medium">Integrity</th>
                          <th className="px-3 py-2 font-medium">Restore Test</th>
                          <th className="px-3 py-2 font-medium">Free Space</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {backups.map(({ health, state }) => (
                          <tr key={health.assetId} className="bg-background/50">
                            <td className="px-4 py-2.5 font-medium text-foreground">
                              {assetName(health.assetId) !== 'Removed asset' ? assetName(health.assetId) : health.assetId}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge variant={state.healthy ? 'success' : 'destructive'}>{state.label}</Badge>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-muted-foreground">{backupAge(health)}</td>
                            <td className="px-3 py-2.5 text-muted-foreground">{health.integrity}</td>
                            <td className="px-3 py-2.5 font-mono text-muted-foreground">
                              {`${health.restore.status} ${health.restore.observedAt}`.trim()}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-muted-foreground">
                              {(health.capacityKiB / 1024 / 1024).toFixed(1)} GiB
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Restore Test Verification Log */}
              <div className="overflow-hidden rounded-xl border border-border bg-surface/30">
                <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-foreground">
                    <CheckCircle2 className="size-4 text-success" />
                    <span>Backup &amp; Restore Test Records ({backupRuns.length})</span>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 text-xs"
                    onClick={() => {
                      addRunInline({
                        title: `Restore drill (${isoDay()})`,
                        type: 'Restore Test',
                        status: 'Done',
                        outcome: 'Verified snapshot integrity and recovery procedure',
                      });
                      setTab('log');
                    }}
                  >
                    <Plus className="size-3.5" />
                    Record restore drill
                  </Button>
                </div>
                {backupRuns.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No backup or restore drills logged yet. Click &ldquo;Record restore drill&rdquo; to verify recovery readiness.
                  </div>
                ) : (
                  <div className="divide-y divide-border/70">
                    {backupRuns.map((run) => (
                      <div key={run.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-foreground">{run.title}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {run.type} · {assetName(run.assetId)} · {run.date}
                            {run.outcome ? ` · ${run.outcome}` : ''}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            runStatusPill(run.status),
                          )}
                        >
                          {run.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
        </main>

        {/* ON-DEMAND SLIDE-IN INSPECTOR (opens on selection, never steals canvas width when closed) */}
        {inspectorOpen && tab !== 'backups' && (
        <aside className="w-80 shrink-0 overflow-y-auto border-l border-border bg-surface/25 p-4 xl:w-96">
          {tab === 'log' ? (
            activeRun ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Record details
                  </span>
                  <div className="flex items-center gap-1">
                  {confirmDelete === activeRun.id ? (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => deleteRun(activeRun.id)}
                        className="font-semibold text-destructive hover:underline"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(activeRun.id)}
                      aria-label={`Delete ${activeRun.title}`}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectorOpen(false)}
                    aria-label="Close inspector"
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                  </div>
                </div>

                <input
                  aria-label="Record title"
                  value={activeRun.title}
                  onChange={(e) => patchRun(activeRun.id, { title: e.target.value })}
                  className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
                />

                {/* Status pills */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                  <div className="flex flex-wrap gap-1">
                    {HOMELAB_RUN_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => patchRun(activeRun.id, { status: st })}
                        className={cn(
                          'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                          activeRun.status === st
                            ? runStatusPill(st)
                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Type</span>
                    <select
                      value={activeRun.type}
                      onChange={(e) => patchRun(activeRun.id, { type: e.target.value as HomelabRun['type'] })}
                      className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none"
                    >
                      {HOMELAB_RUN_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Date</span>
                    <Input
                      type="date"
                      value={activeRun.date}
                      onChange={(e) => patchRun(activeRun.id, { date: e.target.value })}
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </label>
                  <label className="col-span-2 space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Host / Service
                    </span>
                    <select
                      value={activeRun.assetId ?? ''}
                      onChange={(e) => patchRun(activeRun.id, { assetId: e.target.value || undefined })}
                      className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none"
                    >
                      <option value="">General infrastructure</option>
                      {data.assets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Outcome &amp; Root Cause
                  </span>
                  <Textarea
                    rows={4}
                    value={activeRun.outcome}
                    onChange={(e) => patchRun(activeRun.id, { outcome: e.target.value })}
                    placeholder="What changed, what broke, metrics observed…"
                    className="bg-background text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Follow-up / Next Action
                  </span>
                  <Input
                    value={activeRun.nextAction}
                    onChange={(e) => patchRun(activeRun.id, { nextAction: e.target.value })}
                    placeholder="Optional next step…"
                    className="h-8 bg-background text-xs"
                  />
                </label>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-center text-xs text-muted-foreground">
                <Wrench className="mb-2 size-5 opacity-60" />
                Select a log record to inspect and edit inline.
              </div>
            )
          ) : activeAsset ? (
            <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Host / service details
                  </span>
                  <div className="flex items-center gap-1">
                  {confirmDelete === activeAsset.id ? (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => deleteAsset(activeAsset.id)}
                        className="font-semibold text-destructive hover:underline"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(activeAsset.id)}
                      aria-label={`Delete ${activeAsset.name}`}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectorOpen(false)}
                    aria-label="Close inspector"
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                  </div>
                </div>

              <input
                aria-label="Service or host name"
                value={activeAsset.name}
                onChange={(e) => patchAsset(activeAsset.id, { name: e.target.value })}
                className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
              />

              {/* Live Status Pill Selector */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                <div className="flex flex-wrap gap-1">
                  {HOMELAB_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchAsset(activeAsset.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeAsset.status === st
                          ? assetStatusPill(st)
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {/* Criticality Pills */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Criticality
                </div>
                <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                  {CRITICALITIES.map((crit) => (
                    <button
                      key={crit}
                      type="button"
                      onClick={() => patchAsset(activeAsset.id, { criticality: crit })}
                      className={cn(
                        'rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                        activeAsset.criticality === crit
                          ? crit === 'High'
                            ? 'bg-warning/15 text-warning'
                            : 'bg-primary/15 text-primary'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {crit}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Type</span>
                  <select
                    value={activeAsset.type}
                    onChange={(e) => patchAsset(activeAsset.id, { type: e.target.value as HomelabAsset['type'] })}
                    className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none"
                  >
                    {HOMELAB_ASSET_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Environment
                  </span>
                  <Input
                    value={activeAsset.environment}
                    onChange={(e) => patchAsset(activeAsset.id, { environment: e.target.value })}
                    className="h-8 bg-background text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Address / IP / VLAN
                  </span>
                  <Input
                    value={activeAsset.address ?? ''}
                    onChange={(e) => patchAsset(activeAsset.id, { address: e.target.value || undefined })}
                    placeholder="10.0.0.10 / vlan20"
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Dashboard / Endpoint URL
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={activeAsset.url ?? ''}
                      onChange={(e) => patchAsset(activeAsset.id, { url: e.target.value || undefined })}
                      placeholder="https://grafana.local/…"
                      className="h-8 bg-background font-mono text-xs"
                    />
                    {safeUrl(activeAsset.url) && (
                      <a
                        href={safeUrl(activeAsset.url)!}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${activeAsset.name} dashboard`}
                        className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border bg-background px-2 text-primary hover:bg-surface"
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </div>
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Runs on Host
                  </span>
                  <select
                    value={activeAsset.hostId ?? ''}
                    onChange={(e) => patchAsset(activeAsset.id, { hostId: e.target.value || undefined })}
                    className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none"
                  >
                    <option value="">Top level</option>
                    {data.assets
                      .filter((candidate) => candidate.id !== activeAsset.id)
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Runbook &amp; Notes
                </span>
                <Textarea
                  rows={4}
                  value={activeAsset.notes}
                  onChange={(e) => patchAsset(activeAsset.id, { notes: e.target.value })}
                  placeholder="Ports, systemd units, compose path, recovery commands…"
                  className="bg-background font-mono text-xs"
                />
              </label>

              {/* Quick action: log change/incident for this host */}
              <div className="border-t border-border pt-3">
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full text-xs"
                  onClick={() => {
                    addRunInline({
                      title: `${activeAsset.name} — maintenance / check`,
                      type: 'Maintenance',
                      assetId: activeAsset.id,
                      status: 'In progress',
                    });
                    setTab('log');
                  }}
                >
                  <Plus className="size-3.5" />
                  Log change / incident for {activeAsset.name}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <Server className="mb-2 size-5 opacity-60" />
              Select a host or service to inspect its config, URL, and runbook.
            </div>
          )}
        </aside>
        )}
      </div>
    </div>
  );
}

export function HomelabDashboardView({ navigateView }: WorkspaceViewProps) {
  const [data] = useHomelabStore();
  const paperless = usePluginNamespace('paperless');
  const today = isoDay();

  const backups = parseBackupHealth(
    paperless.records.find((record) => record.key === 'backup-health' && !record.deleted)?.value,
  ).map((health) => ({ health, state: backupHealthState(health) }));
  const unhealthyBackups = backups.filter((item) => !item.state.healthy);

  const online = data.assets.filter((item) => item.status === 'Online').length;
  const degraded = data.assets.filter((item) => ['Degraded', 'Offline'].includes(item.status));
  const failed = data.runs.filter((item) => item.status === 'Failed');
  const missingBackup = data.assets.filter(
    (item) =>
      item.criticality === 'High' &&
      !backups.some(({ health, state }) => health.assetId === item.id && state.healthy) &&
      !data.runs.some((run) => run.assetId === item.id && run.type === 'Backup' && run.status === 'Done'),
  );
  const restoreTests = data.runs.filter((run) => run.type === 'Restore Test' && run.status === 'Done').length;

  const assetName = (id?: string) => data.assets.find((item) => item.id === id)?.name;

  /** Operations still open, soonest first — the actual work queue. */
  const openRuns = [...data.runs]
    .filter((run) => run.status === 'Planned' || run.status === 'In progress')
    .sort((a, b) => a.date.localeCompare(b.date));

  const recentRuns = [...data.runs]
    .filter((run) => run.status === 'Done' || run.status === 'Failed')
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);

  /** Completed operations per day over the last fortnight. */
  const activity = Array.from({ length: 14 }, (_, index) => {
    const day = addDays(today, index - 13);
    return data.runs.filter((run) => run.date === day && run.status === 'Done').length;
  });

  if (data.assets.length === 0 && data.runs.length === 0) {
    return (
      <ViewShell
        title="Homelab overview"
        icon={Server}
        subtitle="Operational state, incidents, backups, restore confidence, changes, and experiments."
      >
        <DashboardEmpty
          icon={Server}
          title="Nothing tracked yet"
          description="Record the machines, networks and services the homelab runs, then log the work you do on them."
          action={
            <Button size="sm" onClick={() => navigateView('homelab-assets')}>
              Add infrastructure
            </Button>
          }
        />
      </ViewShell>
    );
  }

  const goTo = (view: string, label: string) => (
    <Button size="sm" variant="ghost" onClick={() => navigateView(view)}>
      {label}
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </Button>
  );

  return (
    <ViewShell
      title="Homelab overview"
      icon={Server}
      subtitle="Operational state, incidents, backups, restore confidence, changes, and experiments."
      actions={goTo('homelab-assets', 'Infrastructure')}
      bodyClassName="space-y-4 p-4"
    >
      <MetricRow className="xl:grid-cols-5">
        <Metric
          label="Online assets"
          value={online}
          detail={`of ${data.assets.length} tracked`}
          onOpen={() => navigateView('homelab-assets')}
        />
        <Metric
          label="Degraded or offline"
          value={degraded.length}
          tone={degraded.length ? 'danger' : 'success'}
          detail={degraded.length ? degraded.map((item) => item.name).join(', ') : 'All healthy'}
          onOpen={() => navigateView('homelab-assets')}
        />
        <Metric
          label="Critical without backup"
          value={missingBackup.length}
          tone={missingBackup.length ? 'warning' : 'success'}
          detail={missingBackup.length ? missingBackup.map((item) => item.name).join(', ') : 'All covered'}
          onOpen={() => navigateView('homelab-assets')}
        />
        <Metric
          label="Operations logged"
          value={data.runs.filter((run) => run.status === 'Done').length}
          trend={activity}
          detail="last 14 days"
          onOpen={() => navigateView('homelab-operations')}
        />
        <Metric label="Restore tests passed" value={restoreTests} detail="proves the backups" />
      </MetricRow>

      <DashboardGrid>
        <Panel
          title="Open operations"
          icon={Wrench}
          description={openRuns.length ? undefined : 'Nothing scheduled.'}
          actions={goTo('homelab-operations', 'Operations')}
          bodyClassName="p-0"
          className="xl:col-span-2"
        >
          {openRuns.length === 0 ? (
            <EmptyPanel
              icon={Wrench}
              title="No open operations"
              description="Plan a backup, change or restore test to build a record you can trust."
            />
          ) : (
            <ListRows>
              {openRuns.map((run) => {
                const overdue = run.date < today;
                return (
                  <ListRow
                    key={run.id}
                    title={run.title}
                    detail={
                      <>
                        {run.type}
                        {assetName(run.assetId) ? ` · ${assetName(run.assetId)}` : ''}
                        {run.nextAction ? ` · next: ${run.nextAction}` : ''}
                      </>
                    }
                    meta={
                      <>
                        <span className={cn('font-mono', overdue && 'text-destructive')}>{run.date}</span>
                        <StatusBadge status={run.status} overrides={{ 'in progress': 'info' }} />
                      </>
                    }
                    onOpen={() => navigateView('homelab-operations')}
                  />
                );
              })}
            </ListRows>
          )}
        </Panel>

        <Panel title="Health" icon={Network}>
          <HealthSummary
            allClear="Assets healthy, critical backups covered, no failed operations."
            checks={[
              {
                okay: degraded.length === 0,
                message: `${degraded.length} asset${degraded.length === 1 ? ' is' : 's are'} degraded or offline: ${degraded
                  .map((item) => item.name)
                  .join(', ')}.`,
                action: goTo('homelab-assets', 'Open'),
              },
              {
                okay: missingBackup.length === 0,
                message: `${missingBackup.length} critical asset${missingBackup.length === 1 ? ' needs' : 's need'} a completed backup record.`,
                action: goTo('homelab-operations', 'Log'),
              },
              {
                okay: failed.length === 0,
                message: `${failed.length} failed operation${failed.length === 1 ? '' : 's'} need follow-up.`,
                action: goTo('homelab-operations', 'Open'),
              },
              {
                okay: unhealthyBackups.length === 0,
                message: `${unhealthyBackups.length} monitored backup${unhealthyBackups.length === 1 ? ' needs' : 's need'} attention.`,
              },
            ]}
          />
        </Panel>

        <Panel title="Backup health" icon={DatabaseBackup} description="Reported by the backup host." bodyClassName="p-0">
          {backups.length === 0 ? (
            <EmptyPanel
              icon={DatabaseBackup}
              title={paperless.error ? 'Backup health unavailable' : 'No backup reports'}
              description={paperless.error || 'Backup status appears here once a host reports it.'}
            />
          ) : (
            backups.map(({ health, state }) => (
              <section key={health.assetId} className="space-y-3 border-b border-border p-4 last:border-b-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-sm font-medium">{assetName(health.assetId) ?? health.assetId}</h3>
                  <Badge variant={state.healthy ? 'success' : 'destructive'}>{state.label}</Badge>
                </div>
                <FactGrid>
                  <Fact label="Last success" value={backupAge(health)} />
                  <Fact label="Integrity" value={health.integrity} />
                  <Fact label="Restore test" value={`${health.restore.status} ${health.restore.observedAt}`.trim()} />
                  <Fact label="Free space" value={`${(health.capacityKiB / 1024 / 1024).toFixed(1)} GiB`} />
                  <Fact label="Owner" value={health.owner} wide />
                </FactGrid>
              </section>
            ))
          )}
        </Panel>

        <Panel
          title="Infrastructure"
          icon={Server}
          actions={goTo('homelab-assets', 'All assets')}
          bodyClassName="p-0"
        >
          {data.assets.length === 0 ? (
            <EmptyPanel icon={Server} title="No assets" description="Add the machines and services you run." />
          ) : (
            <ListRows>
              {[...data.assets]
                .sort((a, b) => {
                  const rank = (item: HomelabAsset) => (item.status === 'Online' ? 1 : 0);
                  return rank(a) - rank(b) || a.name.localeCompare(b.name);
                })
                .slice(0, 7)
                .map((item) => (
                  <ListRow
                    key={item.id}
                    title={item.name}
                    detail={[item.type, assetName(item.hostId) && `on ${assetName(item.hostId)}`, item.address]
                      .filter(Boolean)
                      .join(' · ')}
                    meta={<StatusBadge status={item.status} />}
                    onOpen={() => navigateView('homelab-assets')}
                  />
                ))}
            </ListRows>
          )}
        </Panel>

        <Panel
          title="Recent work"
          icon={History}
          actions={goTo('homelab-operations', 'Operations')}
          bodyClassName="p-0"
          className="xl:col-span-2"
        >
          {recentRuns.length === 0 ? (
            <EmptyPanel icon={History} title="Nothing logged yet" description="Completed operations appear here." />
          ) : (
            <ListRows>
              {recentRuns.map((run) => (
                <ListRow
                  key={run.id}
                  title={run.title}
                  detail={[run.type, assetName(run.assetId), run.outcome].filter(Boolean).join(' · ')}
                  meta={
                    <>
                      <span className="font-mono">{run.date}</span>
                      <StatusBadge status={run.status} />
                    </>
                  }
                  onOpen={() => navigateView('homelab-operations')}
                />
              ))}
            </ListRows>
          )}
        </Panel>
      </DashboardGrid>
    </ViewShell>
  );
}
