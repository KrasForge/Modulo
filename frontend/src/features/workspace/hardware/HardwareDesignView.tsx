import { useMemo, useState, type ChangeEvent } from 'react';
import { Box, CircuitBoard, ExternalLink, Image as ImageIcon, Layers, Plus, Upload, X } from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import {
  Choice,
  ConfirmDelete,
  Fact,
  FactGrid,
  Field,
  FieldGroup,
  LinkOut,
  RecordSheet,
} from '../viewkit';
import { PopoverEditor } from '../EntryPopover';
import { isoDate } from '../planner';
import { newKitId, type KitItem } from '../hobbyKits';
import type { BespokeKitViewProps } from '../life/WeightliftingView';

const DESIGN_TYPES = [
  'CAD / Mechanical',
  'PCB / KiCad',
  'Enclosure / 3D Print',
  'FPGA / RTL',
  'Schematic / Module',
] as const;
const DESIGN_STAGES = ['Concept', 'CAD / Layout', 'Simulated', 'Fabricated', 'Verified'] as const;
const ARTIFACT_TYPES = [
  'CAD Rendering',
  'Schematic / PDF',
  'STEP / STL Model',
  'Gerber / BOM',
  'Thermal / Sim Capture',
  'Bench Test Photo',
] as const;

const cleanValues = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  );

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

function readImageDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 4 * 1024 * 1024) {
      reject(new Error('Image exceeds 4 MB limit'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

/**
 * Engineering Designs, CAD Renderings & Hardware Artifacts Studio (`hobby-hardware-design`).
 * Stores real design records (`designs`), CAD renderings (uploaded image/SVG previews or links),
 * and hardware artifacts (`cad_artifacts`) without generic hobby-minutes clutter.
 */
export function HardwareDesignView({
  data,
  persist,
  laneBanner,
}: BespokeKitViewProps) {
  const today = isoDate(new Date());
  const [stageFilter, setStageFilter] = useState<string>('All');
  const [lightbox, setLightbox] = useState<{ title: string; src: string; meta?: string } | null>(null);

  const blankDesign = (): KitItem => ({
    id: newKitId('item'),
    collection: 'designs',
    values: { type: 'CAD / Mechanical', status: 'CAD / Layout', revision: 'Rev A' },
    createdAt: new Date().toISOString(),
  });

  const blankArtifact = (): KitItem => ({
    id: newKitId('item'),
    collection: 'cad_artifacts',
    values: { kind: 'CAD Rendering', revision: 'Rev A', date: today },
    createdAt: new Date().toISOString(),
  });

  const [designDraft, setDesignDraft] = useState<KitItem>(blankDesign);
  const [artifactDraft, setArtifactDraft] = useState<KitItem>(blankArtifact);
  const [openDesignId, setOpenDesignId] = useState<string | null>(null);
  const [openArtifactId, setOpenArtifactId] = useState<string | null>(null);

  const designs = useMemo(
    () => data.items.filter((item) => item.collection === 'designs'),
    [data.items],
  );
  const visibleDesigns = useMemo(
    () => (stageFilter === 'All' ? designs : designs.filter((d) => d.values.status === stageFilter)),
    [designs, stageFilter],
  );

  const artifacts = useMemo(
    () =>
      data.items
        .filter((item) => item.collection === 'cad_artifacts')
        .sort((a, b) => (b.values.date ?? b.createdAt).localeCompare(a.values.date ?? a.createdAt)),
    [data.items],
  );

  const renderGallery = useMemo(
    () => [
      ...designs
        .filter((d) => Boolean(d.values.previewImage))
        .map((d) => ({
          id: d.id,
          title: d.values.name || 'Untitled design',
          src: d.values.previewImage,
          meta: [d.values.type, d.values.revision].filter(Boolean).join(' · '),
        })),
      ...artifacts
        .filter((a) => Boolean(a.values.previewImage))
        .map((a) => ({
          id: a.id,
          title: a.values.name || 'CAD rendering',
          src: a.values.previewImage,
          meta: [a.values.kind, a.values.revision].filter(Boolean).join(' · '),
        })),
    ],
    [designs, artifacts],
  );

  const addDesign = () => {
    if (!(designDraft.values.name ?? '').trim()) return;
    persist((cur) => ({
      ...cur,
      items: [{ ...designDraft, values: cleanValues(designDraft.values) }, ...cur.items],
    }));
    setDesignDraft(blankDesign());
  };

  const addArtifact = () => {
    if (!(artifactDraft.values.name ?? '').trim()) return;
    persist((cur) => ({
      ...cur,
      items: [{ ...artifactDraft, values: cleanValues(artifactDraft.values) }, ...cur.items],
    }));
    setArtifactDraft(blankArtifact());
  };

  const saveItem = (next: KitItem) =>
    persist((cur) => ({
      ...cur,
      items: cur.items.map((item) =>
        item.id === next.id ? { ...next, values: cleanValues(next.values) } : item,
      ),
    }));

  const removeItem = (id: string) =>
    persist((cur) => ({ ...cur, items: cur.items.filter((item) => item.id !== id) }));

  const openDesign = designs.find((d) => d.id === openDesignId) ?? null;
  const openArtifact = artifacts.find((a) => a.id === openArtifactId) ?? null;

  return (
    <div
      data-testid="hardware-design-cad-view"
      className="min-h-0 flex-1 overflow-y-auto bg-background"
    >
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <CircuitBoard className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">
            Engineering Designs &amp; CAD
          </h1>
          <span className="hidden rounded-full bg-surface-2 px-2 py-px text-xxs tabular-nums text-muted-foreground sm:inline">
            {designs.length} designs · {renderGallery.length} renderings · {artifacts.length} artifacts
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <PopoverEditor title="Add CAD rendering / artifact">
            <CadArtifactFields draft={artifactDraft} setDraft={setArtifactDraft} />
            <Button onClick={addArtifact} disabled={!(artifactDraft.values.name ?? '').trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Save artifact
            </Button>
          </PopoverEditor>
          <PopoverEditor title="New design">
            <DesignFields draft={designDraft} setDraft={setDesignDraft} />
            <Button onClick={addDesign} disabled={!(designDraft.values.name ?? '').trim()}>
              <Plus className="size-4" aria-hidden="true" />
              Save design
            </Button>
          </PopoverEditor>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Left: CAD Renderings Gallery + Engineering Design Records */}
        <main className="min-w-0 space-y-6">
          {laneBanner}

          {/* CAD Renderings & Visual Previews Gallery */}
          {renderGallery.length > 0 && (
            <section aria-label="CAD renderings" className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <ImageIcon className="size-3.5 text-primary" />
                <span>CAD Renderings &amp; Previews ({renderGallery.length})</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {renderGallery.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLightbox(item)}
                    className="group overflow-hidden rounded-xl border border-border bg-surface/40 text-left transition-colors hover:border-primary/50"
                  >
                    <div className="aspect-[16/10] w-full overflow-hidden bg-surface-2/60">
                      <img
                        src={item.src}
                        alt={item.title}
                        className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </div>
                    <div className="p-2.5">
                      <div className="truncate text-xs font-semibold text-foreground">
                        {item.title}
                      </div>
                      {item.meta && (
                        <div className="truncate text-xxs text-muted-foreground">{item.meta}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Engineering Design Records */}
          <section aria-label="Engineering designs" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center rounded-lg border border-border/80 bg-surface/60 p-0.5">
                {['All', ...DESIGN_STAGES].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStageFilter(st)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      stageFilter === st
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {visibleDesigns.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-surface/30 p-8 text-center">
                <Box className="size-6 text-muted-foreground" />
                <div className="text-sm font-medium text-foreground">No engineering designs yet</div>
                <p className="max-w-md text-xs text-muted-foreground">
                  Track CAD assemblies, enclosures, PCBs, schematics, revisions, and attached CAD
                  renderings in one place.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {visibleDesigns.map((design) => (
                  <button
                    key={design.id}
                    type="button"
                    onClick={() => setOpenDesignId(design.id)}
                    className="group flex flex-col overflow-hidden rounded-xl border border-border bg-surface/40 text-left transition-colors hover:border-primary/45 hover:bg-surface/70"
                  >
                    {design.values.previewImage && (
                      <div className="aspect-[16/9] w-full overflow-hidden border-b border-border bg-surface-2/60">
                        <img
                          src={design.values.previewImage}
                          alt={design.values.name || 'CAD preview'}
                          className="size-full object-cover"
                        />
                      </div>
                    )}
                    <div className="flex flex-1 flex-col gap-2 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                            {design.values.name || 'Untitled design'}
                          </div>
                          <div className="mt-0.5 text-xxs text-muted-foreground">
                            {[design.values.type, design.values.revision, design.values.dimensions]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-xxs font-medium',
                            stageTone(design.values.status),
                          )}
                        >
                          {design.values.status || 'Concept'}
                        </span>
                      </div>
                      {design.values.notes && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {design.values.notes}
                        </p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </main>

        {/* Right: CAD Files, Schematics, Gerbers & BOM Artifacts */}
        <aside className="min-w-0 space-y-3">
          <div className="space-y-3 rounded-xl border border-border bg-surface/40 p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Layers className="size-3.5 text-primary" />
              <span>Artifacts &amp; Drawings ({artifacts.length})</span>
            </div>

            {artifacts.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Upload CAD renderings, schematics, STEP/STL links, Gerbers, or bench test photos.
              </p>
            ) : (
              <div className="space-y-2">
                {artifacts.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => setOpenArtifactId(art.id)}
                    className="flex w-full items-center gap-2.5 rounded-lg border border-border/80 bg-background p-2.5 text-left text-xs transition-colors hover:border-primary/40 hover:bg-surface"
                  >
                    {art.values.previewImage ? (
                      <img
                        src={art.values.previewImage}
                        alt={art.values.name || 'Preview'}
                        className="size-10 shrink-0 rounded border border-border object-cover"
                      />
                    ) : (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded border border-border bg-surface-2 text-muted-foreground">
                        <Box className="size-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-foreground">
                        {art.values.name || 'Untitled artifact'}
                      </div>
                      <div className="truncate text-xxs text-muted-foreground">
                        {[art.values.kind, art.values.revision, art.values.date]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    {art.values.url && <ExternalLink className="size-3 shrink-0 text-muted-foreground" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Design Detail Sheet */}
      <RecordSheet
        record={openDesign}
        onClose={() => setOpenDesignId(null)}
        contentClassName="sm:w-[min(94vw,760px)]"
        title={openDesign?.values.name || 'Engineering Design'}
        subtitle={
          openDesign
            ? [openDesign.values.type, openDesign.values.revision, openDesign.values.status]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        renderEdit={(current, setCurrent) => <DesignFields draft={current} setDraft={setCurrent} />}
        onSave={saveItem}
        actions={
          openDesign && (
            <ConfirmDelete
              itemName={openDesign.values.name || 'design'}
              itemLabel="design"
              onDelete={() => {
                removeItem(openDesign.id);
                setOpenDesignId(null);
              }}
            />
          )
        }
      >
        {openDesign && (
          <div className="space-y-4">
            {openDesign.values.previewImage && (
              <div className="overflow-hidden rounded-xl border border-border bg-surface-2/50">
                <img
                  src={openDesign.values.previewImage}
                  alt={openDesign.values.name || 'CAD rendering'}
                  className="max-h-80 w-full object-contain"
                />
              </div>
            )}
            <FactGrid>
              <Fact label="Format / Type" value={openDesign.values.type} />
              <Fact label="Stage" value={openDesign.values.status} />
              <Fact label="Revision" value={openDesign.values.revision} />
              <Fact label="Dimensions / Envelope" value={openDesign.values.dimensions} />
              <Fact
                label="CAD / Repo Link"
                value={openDesign.values.url ? <LinkOut url={openDesign.values.url} /> : undefined}
                wide
              />
              <Fact label="Specs & BOM Notes" value={openDesign.values.notes} wide />
            </FactGrid>
          </div>
        )}
      </RecordSheet>

      {/* Artifact Detail Sheet */}
      <RecordSheet
        record={openArtifact}
        onClose={() => setOpenArtifactId(null)}
        title={openArtifact?.values.name || 'CAD Artifact'}
        subtitle={
          openArtifact
            ? [openArtifact.values.kind, openArtifact.values.revision, openArtifact.values.date]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        renderEdit={(current, setCurrent) => (
          <CadArtifactFields draft={current} setDraft={setCurrent} />
        )}
        onSave={saveItem}
        actions={
          openArtifact && (
            <ConfirmDelete
              itemName={openArtifact.values.name || 'artifact'}
              itemLabel="artifact"
              onDelete={() => {
                removeItem(openArtifact.id);
                setOpenArtifactId(null);
              }}
            />
          )
        }
      >
        {openArtifact && (
          <div className="space-y-4">
            {openArtifact.values.previewImage && (
              <div className="overflow-hidden rounded-xl border border-border bg-surface-2/50">
                <img
                  src={openArtifact.values.previewImage}
                  alt={openArtifact.values.name || 'CAD preview'}
                  className="max-h-80 w-full object-contain"
                />
              </div>
            )}
            <FactGrid>
              <Fact label="Type" value={openArtifact.values.kind} />
              <Fact label="Revision" value={openArtifact.values.revision} />
              <Fact
                label="File / Model Link"
                value={openArtifact.values.url ? <LinkOut url={openArtifact.values.url} /> : undefined}
                wide
              />
              <Fact label="Notes" value={openArtifact.values.notes} wide />
            </FactGrid>
          </div>
        )}
      </RecordSheet>

      {/* Fullscreen CAD Rendering Lightbox */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5 text-xs">
              <div>
                <div className="font-semibold text-foreground">{lightbox.title}</div>
                {lightbox.meta && <div className="text-xxs text-muted-foreground">{lightbox.meta}</div>}
              </div>
              <Button size="icon-sm" variant="ghost" aria-label="Close preview" onClick={() => setLightbox(null)}>
                <X className="size-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-surface-2/40 p-4">
              <img src={lightbox.src} alt={lightbox.title} className="mx-auto max-h-[75vh] object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ImageUploadField({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [err, setErr] = useState('');
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    try {
      const dataUrl = await readImageDataUrl(file);
      onChange(dataUrl);
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : 'Could not load image');
    }
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Input
          value={value.startsWith('data:') ? '(Uploaded image)' : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Paste image URL or upload PNG/JPG/WebP/SVG…"
          className="h-8 flex-1 text-xs"
        />
        <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-muted">
          <Upload className="size-3.5" />
          <span>Upload</span>
          <input type="file" accept="image/*,.svg" className="hidden" onChange={(e) => void onFile(e)} />
        </label>
        {value && (
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear image" onClick={() => onChange('')}>
            <X className="size-3.5" />
          </Button>
        )}
      </div>
      {err && <p className="text-xxs text-destructive">{err}</p>}
      {value && (
        <img
          src={value}
          alt="Preview"
          className="h-24 w-full rounded-md border border-border bg-surface-2/40 object-contain"
        />
      )}
    </div>
  );
}

function DesignFields({
  draft,
  setDraft,
}: {
  draft: KitItem;
  setDraft: (next: KitItem) => void;
}) {
  const set = (k: string, v: string) => setDraft({ ...draft, values: { ...draft.values, [k]: v } });
  return (
    <FieldGroup legend="Design & CAD details" columns={2}>
      <Field label="Design name" className="sm:col-span-2">
        <Input value={draft.values.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Aluminum CNC enclosure rev B" />
      </Field>
      <Choice label="Format / Type" value={draft.values.type ?? ''} options={[...DESIGN_TYPES]} onChange={(v) => set('type', v)} />
      <Choice label="Stage" value={draft.values.status ?? ''} options={[...DESIGN_STAGES]} onChange={(v) => set('status', v)} />
      <Field label="Revision">
        <Input value={draft.values.revision ?? ''} onChange={(e) => set('revision', e.target.value)} placeholder="Rev A" />
      </Field>
      <Field label="Dimensions / Envelope">
        <Input value={draft.values.dimensions ?? ''} onChange={(e) => set('dimensions', e.target.value)} placeholder="120 × 80 × 35 mm" />
      </Field>
      <Field label="CAD Rendering / Schematic Preview" className="sm:col-span-2">
        <ImageUploadField value={draft.values.previewImage ?? ''} onChange={(v) => set('previewImage', v)} />
      </Field>
      <Field label="CAD / Repo URL" className="sm:col-span-2">
        <Input value={draft.values.url ?? ''} onChange={(e) => set('url', e.target.value)} placeholder="https://… or path/to/model.step" />
      </Field>
      <Field label="Design Spec & BOM Notes" className="sm:col-span-2">
        <Textarea rows={3} value={draft.values.notes ?? ''} onChange={(e) => set('notes', e.target.value)} placeholder="Materials, tolerances, stackup, key parts…" />
      </Field>
    </FieldGroup>
  );
}

function CadArtifactFields({
  draft,
  setDraft,
}: {
  draft: KitItem;
  setDraft: (next: KitItem) => void;
}) {
  const set = (k: string, v: string) => setDraft({ ...draft, values: { ...draft.values, [k]: v } });
  return (
    <FieldGroup legend="Design & CAD details" columns={2}>
      <Field label="Artifact title" className="sm:col-span-2">
        <Input value={draft.values.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Isometric CAD render or Top copper Gerber" />
      </Field>
      <Choice label="Type" value={draft.values.kind ?? ''} options={[...ARTIFACT_TYPES]} onChange={(v) => set('kind', v)} />
      <Field label="Revision">
        <Input value={draft.values.revision ?? ''} onChange={(e) => set('revision', e.target.value)} placeholder="Rev A" />
      </Field>
      <Field label="Rendering / Image Preview" className="sm:col-span-2">
        <ImageUploadField value={draft.values.previewImage ?? ''} onChange={(v) => set('previewImage', v)} />
      </Field>
      <Field label="Model / File URL" className="sm:col-span-2">
        <Input value={draft.values.url ?? ''} onChange={(e) => set('url', e.target.value)} placeholder="https://… or local path" />
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Textarea rows={2} value={draft.values.notes ?? ''} onChange={(e) => set('notes', e.target.value)} placeholder="Render settings, measurements, test conditions…" />
      </Field>
    </FieldGroup>
  );
}
