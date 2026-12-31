import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Box,
  CircuitBoard,
  ExternalLink,
  Grid3X3,
  Image as ImageIcon,
  MapPin,
  Maximize2,
  PanelRight,
  Plus,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import { ChoraCanvas } from '../../chora/ChoraCanvas';
import { isoDate } from '../planner';
import { newKitId, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';
import {
  StlViewportCanvas,
  decodeBase64ToArrayBuffer,
  parseStlBuffer,
  type ParsedStlMesh,
} from './StlViewportCanvas';

const DESIGN_TYPES = [
  'CAD / Mechanical',
  'PCB / KiCad',
  'Enclosure / 3D Print',
  'FPGA / RTL',
  'Schematic',
] as const;
const DESIGN_STAGES = ['Concept', 'CAD / Layout', 'Simulated', 'Fabricated', 'Verified'] as const;

interface CalloutPin {
  id: string;
  xPct: number;
  yPct: number;
  label: string;
}

interface BomRow {
  id: string;
  part: string;
  qty: string;
  spec: string;
}

function parseJsonArray<T>(raw?: string): T[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function stageTone(stage?: string): string {
  switch (stage) {
    case 'Verified':
    case 'Working':
      return 'bg-success/15 text-success';
    case 'Fabricated':
    case 'Simulated':
      return 'bg-primary/15 text-primary';
    default:
      return 'bg-surface-2 text-muted-foreground';
  }
}

function readAsDataUrl(file: File, maxMb = 8): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxMb * 1024 * 1024) {
      reject(new Error(`File exceeds ${maxMb} MB limit`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Interactive Engineering Designs & CAD Viewport Studio (`hobby-hardware-design`).
 * Full-bleed 3-zone workbench:
 * - Left: Design & Revision Tree (`+ New design` inline, zero popups)
 * - Center: Interactive CAD Rendering / Schematic Pan+Zoom Canvas with clickable Callout Pins
 *           AND real drag-to-orbit 3D `.stl` viewer (drop PNG/JPG/WebP/SVG/STL directly!)
 * - Right: Live inline Properties, BOM Table, Callout Annotations & Specs
 */
export function HardwareDesignView({ data, persist }: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const designs = useMemo(
    () =>
      data.items
        .filter((item) => item.collection === 'designs')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [data.items],
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const [pinMode, setPinMode] = useState(false);
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState('');
  const [draggingOver, setDraggingOver] = useState(false);
  const [newBomPart, setNewBomPart] = useState('');
  const [newBomQty, setNewBomQty] = useState('1');
  const [newBomSpec, setNewBomSpec] = useState('');
  const [rightTab, setRightTab] = useState<'specs' | 'bom' | 'pins'>('specs');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const selected = useMemo(
    () => designs.find((d) => d.id === selectedId) ?? designs[0] ?? null,
    [designs, selectedId],
  );

  const updateSelected = (patch: Record<string, string>) => {
    if (!selected) return;
    persist((cur) => ({
      ...cur,
      items: cur.items.map((item) =>
        item.id === selected.id
          ? { ...item, values: { ...item.values, ...patch, updated: today } }
          : item,
      ),
    }));
  };

  const createDesign = (titleRaw?: string) => {
    const name = (titleRaw ?? newName).trim();
    if (!name) return;
    const created: KitItem = {
      id: newKitId('item'),
      collection: 'designs',
      values: {
        name,
        type: 'CAD / Mechanical',
        status: 'CAD / Layout',
        revision: 'Rev A',
        updated: today,
      },
      createdAt: new Date().toISOString(),
    };
    persist((cur) => ({ ...cur, items: [created, ...cur.items] }));
    setSelectedId(created.id);
    setNewName('');
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const deleteDesign = (id: string) => {
    persist((cur) => ({ ...cur, items: cur.items.filter((i) => i.id !== id) }));
    if (selectedId === id) setSelectedId(null);
  };

  const handleIngestFile = async (file: File) => {
    if (!selected) return;
    setUploadErr('');
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.stl')) {
        const buf = await file.arrayBuffer();
        const mesh = parseStlBuffer(buf);
        const dataUrl = await readAsDataUrl(file, 6);
        updateSelected({
          stlData: dataUrl,
          stlFileName: file.name,
          assemblyData: '',
          assemblyFileName: '',
          assemblyFormat: '',
          dimensions: `${mesh.sizeMm.x} × ${mesh.sizeMm.y} × ${mesh.sizeMm.z} mm`,
        });
      } else if (
        lower.endsWith('.glb') ||
        lower.endsWith('.gltf') ||
        lower.endsWith('.step') ||
        lower.endsWith('.stp')
      ) {
        const dataUrl = await readAsDataUrl(file, 8);
        const format =
          lower.endsWith('.step') || lower.endsWith('.stp')
            ? 'step'
            : lower.endsWith('.gltf')
              ? 'gltf'
              : 'glb';
        updateSelected({
          assemblyData: dataUrl,
          assemblyFileName: file.name,
          assemblyFormat: format,
          stlData: '',
          stlFileName: '',
        });
      } else if (file.type.startsWith('image/') || lower.endsWith('.svg')) {
        const dataUrl = await readAsDataUrl(file, 6);
        updateSelected({
          previewImage: dataUrl,
          stlData: '',
          stlFileName: '',
          assemblyData: '',
          assemblyFileName: '',
          assemblyFormat: '',
        });
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else {
        setUploadErr('Drop a PNG, JPG, WebP, SVG rendering/schematic, or a 3D .STL / .GLB / .STEP mesh.');
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Failed to load CAD file');
    }
  };

  const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void handleIngestFile(f);
    e.target.value = '';
  };

  const onDropFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void handleIngestFile(f);
  };

  const parsedMesh: ParsedStlMesh | null = useMemo(() => {
    if (!selected?.values.stlData) return null;
    try {
      return parseStlBuffer(decodeBase64ToArrayBuffer(selected.values.stlData));
    } catch {
      return null;
    }
  }, [selected?.values.stlData]);

  const parsedAssembly = useMemo(() => {
    if (!selected?.values.assemblyData) return null;
    try {
      const buffer = decodeBase64ToArrayBuffer(selected.values.assemblyData);
      const format: 'glb' | 'gltf' | 'step' =
        selected.values.assemblyFormat === 'step'
          ? 'step'
          : selected.values.assemblyFormat === 'gltf'
            ? 'gltf'
            : 'glb';
      return {
        name: selected.values.assemblyFileName || selected.values.name || 'Assembly',
        buffer,
        format,
      };
    } catch {
      return null;
    }
  }, [selected?.values.assemblyData, selected?.values.assemblyFileName, selected?.values.assemblyFormat, selected?.values.name]);

  const callouts = useMemo(
    () => parseJsonArray<CalloutPin>(selected?.values.calloutsJson),
    [selected?.values.calloutsJson],
  );
  const bomRows = useMemo(
    () => parseJsonArray<BomRow>(selected?.values.bomJson),
    [selected?.values.bomJson],
  );

  const saveCallouts = (next: CalloutPin[]) =>
    updateSelected({ calloutsJson: JSON.stringify(next) });
  const saveBom = (next: BomRow[]) => updateSelected({ bomJson: JSON.stringify(next) });

  const addBomRow = () => {
    if (!newBomPart.trim()) return;
    saveBom([
      ...bomRows,
      { id: `bom-${Date.now()}`, part: newBomPart.trim(), qty: newBomQty || '1', spec: newBomSpec.trim() },
    ]);
    setNewBomPart('');
    setNewBomQty('1');
    setNewBomSpec('');
  };

  return (
    <div
      data-testid="hardware-design-cad-view"
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      {/* LEFT: Design Tree (`w-60`) */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-surface/30">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <CircuitBoard className="size-3.5 text-primary" />
            <span>Designs ({designs.length})</span>
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            createDesign();
          }}
          className="flex items-center gap-1.5 border-b border-border p-2"
        >
          <Input
            data-testid="cad-new-design-input"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New CAD / PCB design…"
            className="h-7 flex-1 bg-background text-xs"
          />
          <Button type="submit" size="icon-sm" variant="outline" aria-label="Create design" className="h-7 w-7">
            <Plus className="size-3.5" />
          </Button>
        </form>

        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {designs.length === 0 ? (
            <p className="p-3 text-center text-xs text-muted-foreground">
              Type a design name above to open a live CAD &amp; rendering viewport.
            </p>
          ) : (
            <div className="space-y-0.5">
              {designs.map((d) => {
                const active = selected?.id === d.id;
                const has3d = Boolean(d.values.stlData || d.values.assemblyData);
                const hasImg = Boolean(d.values.previewImage);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(d.id);
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                      active
                        ? 'bg-primary/10 font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    {has3d ? (
                      <Box className="size-3.5 shrink-0 text-primary" />
                    ) : hasImg ? (
                      <ImageIcon className="size-3.5 shrink-0 text-primary" />
                    ) : (
                      <CircuitBoard className="size-3.5 shrink-0 opacity-60" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-foreground">{d.values.name || 'Untitled'}</div>
                      <div className="truncate text-xxs text-muted-foreground">
                        {d.values.revision || 'Rev A'} · {d.values.status || 'Concept'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* CENTER: Interactive CAD Rendering / 3D STL Viewport */}
      {!selected ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <Box className="size-8 text-muted-foreground" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">Engineering Designs &amp; CAD Viewport</h2>
            <p className="max-w-md text-xs text-muted-foreground">
              Create a design on the left, then drop PNG/SVG CAD renderings, schematics, or 3D
              <code className="mx-1 rounded bg-surface-2 px-1">.stl</code> meshes right onto the
              viewport to orbit, zoom, pin dimensional callouts, and manage your BOM.
            </p>
          </div>
          <Button size="sm" onClick={() => createDesign('Main Enclosure Assembly')} className="gap-1.5">
            <Plus className="size-3.5" />
            <span>Create first design</span>
          </Button>
        </div>
      ) : (
        <>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Viewport Top Toolbar */}
            <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/40 px-3 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  value={selected.values.name ?? ''}
                  onChange={(e) => updateSelected({ name: e.target.value })}
                  aria-label="Design name"
                  className="h-7 w-48 border-transparent bg-transparent px-1.5 text-sm font-semibold shadow-none hover:border-border focus-visible:border-primary focus-visible:bg-background"
                />
                <span className={cn('rounded-full px-2 py-0.5 text-xxs font-medium', stageTone(selected.values.status))}>
                  {selected.values.status || 'Concept'}
                </span>
                <span className="hidden font-mono text-xxs text-muted-foreground md:inline">
                  {selected.values.revision || 'Rev A'}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.svg,.stl,.glb,.gltf,.step,.stp"
                  className="hidden"
                  onChange={onFileInput}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-7 gap-1.5 px-2.5 text-xs"
                >
                  <Upload className="size-3.5" />
                  <span>Load Render / 3D</span>
                </Button>
                {!parsedMesh && !parsedAssembly && selected.values.previewImage && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant={pinMode ? 'secondary' : 'outline'}
                      onClick={() => setPinMode((v) => !v)}
                      title="Click on rendering to place a numbered callout pin"
                      className="h-7 gap-1 px-2 text-xxs"
                    >
                      <MapPin className="size-3" />
                      <span>{pinMode ? 'Placing pin…' : 'Pin Callout'}</span>
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title="Zoom out"
                      onClick={() => setZoom((z) => Math.max(0.3, z - 0.25))}
                      className="h-7 w-7"
                    >
                      <ZoomOut className="size-3.5" />
                    </Button>
                    <span className="w-10 text-center font-mono text-xxs tabular-nums text-muted-foreground">
                      {Math.round(zoom * 100)}%
                    </span>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title="Zoom in"
                      onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
                      className="h-7 w-7"
                    >
                      <ZoomIn className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      title="Fit to viewport"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      className="h-7 w-7"
                    >
                      <Maximize2 className="size-3.5" />
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  size="icon-sm"
                  variant={showGrid ? 'secondary' : 'ghost'}
                  title="Toggle drafting grid"
                  onClick={() => setShowGrid((v) => !v)}
                  className="h-7 w-7"
                >
                  <Grid3X3 className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant={inspectorOpen ? 'secondary' : 'ghost'}
                  title="Toggle inspector panel"
                  aria-label="Toggle inspector panel"
                  onClick={() => setInspectorOpen((v) => !v)}
                  className="h-7 w-7"
                >
                  <PanelRight className="size-3.5" />
                </Button>
              </div>
            </header>

            {uploadErr && (
              <div className="border-b border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
                {uploadErr}
              </div>
            )}

            {/* Drafting Canvas / 3D STL / Zoomable CAD Image */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingOver(true);
              }}
              onDragLeave={() => setDraggingOver(false)}
              onDrop={onDropFile}
              className={cn(
                'relative flex min-h-0 flex-1 overflow-hidden bg-surface-2/40',
                draggingOver && 'ring-2 ring-inset ring-primary',
              )}
              style={
                showGrid && !parsedMesh
                  ? {
                      backgroundImage:
                        'radial-gradient(circle, rgba(148,163,184,0.22) 1px, transparent 1px)',
                      backgroundSize: '20px 20px',
                    }
                  : undefined
              }
            >
              {parsedAssembly ? (
                <div className="size-full overflow-auto p-4">
                  <ChoraCanvas
                    label={parsedAssembly.name}
                    source={{
                      kind: 'assembly',
                      buffer: parsedAssembly.buffer,
                      format: parsedAssembly.format,
                      name: parsedAssembly.name,
                    }}
                  />
                </div>
              ) : parsedMesh ? (
                <StlViewportCanvas mesh={parsedMesh} showGrid={showGrid} />
              ) : selected.values.previewImage ? (
                <div
                  onPointerDown={(e) => {
                    if (pinMode) return;
                    panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
                  }}
                  onPointerMove={(e) => {
                    if (!panStartRef.current) return;
                    setPan({
                      x: panStartRef.current.px + (e.clientX - panStartRef.current.x),
                      y: panStartRef.current.py + (e.clientY - panStartRef.current.y),
                    });
                  }}
                  onPointerUp={() => {
                    panStartRef.current = null;
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    setZoom((z) => Math.max(0.3, Math.min(4, z * (e.deltaY > 0 ? 0.92 : 1.08))));
                  }}
                  className={cn(
                    'flex size-full items-center justify-center overflow-hidden',
                    pinMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
                  )}
                >
                  <div
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: 'center center',
                    }}
                    onClick={(e) => {
                      if (!pinMode) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const xPct = Number((((e.clientX - rect.left) / rect.width) * 100).toFixed(1));
                      const yPct = Number((((e.clientY - rect.top) / rect.height) * 100).toFixed(1));
                      const pin: CalloutPin = {
                        id: `pin-${Date.now()}`,
                        xPct,
                        yPct,
                        label: `Callout #${callouts.length + 1}`,
                      };
                      saveCallouts([...callouts, pin]);
                      setActivePinId(pin.id);
                      setRightTab('pins');
                      setPinMode(false);
                    }}
                    className="relative inline-block select-none"
                  >
                    <img
                      src={selected.values.previewImage}
                      alt={selected.values.name || 'CAD rendering'}
                      draggable={false}
                      className="max-h-[70vh] max-w-[70vw] rounded-lg border border-border/80 bg-background object-contain shadow-md"
                    />
                    {callouts.map((pin, idx) => (
                      <button
                        key={pin.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActivePinId(pin.id);
                          setRightTab('pins');
                        }}
                        style={{ left: `${pin.xPct}%`, top: `${pin.yPct}%` }}
                        title={pin.label}
                        className={cn(
                          'absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[10px] font-bold shadow-md transition-transform hover:scale-110',
                          activePinId === pin.id
                            ? 'border-background bg-primary text-primary-foreground'
                            : 'border-primary bg-background text-primary',
                        )}
                      >
                        {idx + 1}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-3 p-8 text-center">
                  <div className="flex size-12 items-center justify-center rounded-2xl border border-dashed border-border bg-background/80 text-muted-foreground">
                    <Upload className="size-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-foreground">
                      Drop a CAD rendering, schematic, or 3D mesh (.STL, .GLB, .STEP)
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Supports PNG, JPG, WebP, SVG (pan/zoom &amp; callout pins), 3D .STL orbit preview, and Morphe .GLB/.STEP assemblies.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                      Choose file
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </main>

          {/* RIGHT: Collapsible Properties, BOM & Callout Inspector (`w-72`) */}
          {inspectorOpen && (
          <aside className="flex w-72 shrink-0 flex-col border-l border-border bg-surface/25 text-xs">
            <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
              {(
                [
                  { id: 'specs', label: 'Specs' },
                  { id: 'bom', label: `BOM (${bomRows.length})` },
                  { id: 'pins', label: `Pins (${callouts.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setRightTab(t.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    rightTab === t.id
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {rightTab === 'specs' && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">Stage</span>
                      <select
                        aria-label="Design stage"
                        value={selected.values.status ?? DESIGN_STAGES[0]}
                        onChange={(e) => updateSelected({ status: e.target.value })}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                      >
                        {DESIGN_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">Format</span>
                      <select
                        aria-label="Design format"
                        value={selected.values.type ?? DESIGN_TYPES[0]}
                        onChange={(e) => updateSelected({ type: e.target.value })}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                      >
                        {DESIGN_TYPES.map((tp) => (
                          <option key={tp} value={tp}>
                            {tp}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-xxs text-muted-foreground">Revision</span>
                      <Input
                        value={selected.values.revision ?? ''}
                        onChange={(e) => updateSelected({ revision: e.target.value })}
                        placeholder="Rev A"
                        className="h-7 bg-background font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xxs text-muted-foreground">Envelope / Size</span>
                      <Input
                        value={selected.values.dimensions ?? ''}
                        onChange={(e) => updateSelected({ dimensions: e.target.value })}
                        placeholder="120×80×35 mm"
                        className="h-7 bg-background font-mono text-xs"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xxs text-muted-foreground">CAD / Repo URL</span>
                    <div className="flex items-center gap-1">
                      <Input
                        value={selected.values.url ?? ''}
                        onChange={(e) => updateSelected({ url: e.target.value })}
                        placeholder="https://… or path/to/file.step"
                        className="h-7 flex-1 bg-background font-mono text-xxs"
                      />
                      {selected.values.url && (
                        <a
                          href={selected.values.url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-border p-1 text-muted-foreground hover:text-foreground"
                        >
                          <ExternalLink className="size-3.5" />
                        </a>
                      )}
                    </div>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xxs text-muted-foreground">Image Render URL (optional)</span>
                    <Input
                      value={
                        selected.values.previewImage?.startsWith('data:')
                          ? ''
                          : selected.values.previewImage ?? ''
                      }
                      onChange={(e) => updateSelected({ previewImage: e.target.value, stlData: '' })}
                      placeholder="https://…/render.png"
                      className="h-7 bg-background font-mono text-xxs"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xxs text-muted-foreground">Engineering Notes &amp; Tolerances</span>
                    <Textarea
                      rows={6}
                      value={selected.values.notes ?? ''}
                      onChange={(e) => updateSelected({ notes: e.target.value })}
                      placeholder="Materials, tolerances, stackup, thermal limits, fabrication notes…"
                      className="resize-none bg-background text-xs"
                    />
                  </label>

                  <div className="border-t border-border pt-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteDesign(selected.id)}
                      className="h-7 w-full gap-1 text-xxs text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                      <span>Delete design</span>
                    </Button>
                  </div>
                </>
              )}

              {rightTab === 'bom' && (
                <div className="space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addBomRow();
                    }}
                    className="space-y-1.5 rounded-lg border border-border bg-background p-2.5"
                  >
                    <Input
                      value={newBomPart}
                      onChange={(e) => setNewBomPart(e.target.value)}
                      placeholder="Part / MPN (e.g. STM32H743)"
                      className="h-7 text-xs"
                    />
                    <div className="flex gap-1.5">
                      <Input
                        value={newBomQty}
                        onChange={(e) => setNewBomQty(e.target.value)}
                        placeholder="Qty"
                        className="h-7 w-14 text-xs tabular-nums"
                      />
                      <Input
                        value={newBomSpec}
                        onChange={(e) => setNewBomSpec(e.target.value)}
                        placeholder="Material / package / note"
                        className="h-7 flex-1 text-xs"
                      />
                    </div>
                    <Button type="submit" size="sm" variant="outline" className="h-7 w-full text-xxs">
                      + Add BOM item
                    </Button>
                  </form>

                  {bomRows.length === 0 ? (
                    <p className="py-4 text-center text-muted-foreground">No BOM parts listed yet.</p>
                  ) : (
                    <div className="divide-y divide-border/70 rounded-lg border border-border bg-background">
                      {bomRows.map((row) => (
                        <div key={row.id} className="flex items-start justify-between gap-2 p-2">
                          <div className="min-w-0">
                            <div className="font-medium text-foreground">
                              <span className="mr-1.5 font-mono text-primary">{row.qty}×</span>
                              {row.part}
                            </div>
                            {row.spec && <div className="text-xxs text-muted-foreground">{row.spec}</div>}
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove ${row.part}`}
                            onClick={() => saveBom(bomRows.filter((r) => r.id !== row.id))}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {rightTab === 'pins' && (
                <div className="space-y-2">
                  <p className="text-xxs text-muted-foreground">
                    Enable <strong>Pin Callout</strong> in the viewport toolbar, then click anywhere
                    on your rendering to place a numbered annotation.
                  </p>
                  {callouts.length === 0 ? (
                    <p className="py-4 text-center text-muted-foreground">No callouts placed yet.</p>
                  ) : (
                    callouts.map((pin, idx) => (
                      <div
                        key={pin.id}
                        className={cn(
                          'flex items-center gap-2 rounded-lg border bg-background p-2',
                          activePinId === pin.id ? 'border-primary' : 'border-border',
                        )}
                      >
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-xxs font-bold text-primary">
                          {idx + 1}
                        </span>
                        <Input
                          value={pin.label}
                          onChange={(e) =>
                            saveCallouts(
                              callouts.map((c) =>
                                c.id === pin.id ? { ...c, label: e.target.value } : c,
                              ),
                            )
                          }
                          className="h-7 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
                        />
                        <button
                          type="button"
                          aria-label="Delete callout"
                          onClick={() => saveCallouts(callouts.filter((c) => c.id !== pin.id))}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
          )}
        </>
      )}
    </div>
  );
}
