import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  Activity,
  Box,
  Code2,
  FileUp,
  Play,
  RotateCcw,
  Sparkles,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import { Alert, AlertDescription, Badge, Button, Input, cn } from '@/ui';
import { fromPraxis, type PraxisEntry, type RunAbout, type SketchReading } from '@/vendor/chora';
import type { StateJson } from '../../services/pluginStateClient';
import { followEvents } from '../praxis/praxisApi';
import { CHORA_PLUGIN_ID } from '../workspace/plugins';
import { usePluginState } from '../workspace/plugins/usePluginState';
import { ChoraCanvas, type ChoraSource } from './ChoraCanvas';
import { demoMorpheGlb } from './morpheGltf';
import { ParameterSliders } from './ParameterSliders';
import { RunPlayer } from './RunPlayer';
import { SketchEditor } from './SketchEditor';
import { readRecording } from './recordings';
import { message, simulator } from './simulator';
import { EMPTY, EXAMPLE, isSketch, type Sketch } from './sketch';

type Saved = { sketch: Sketch; model: string | null };
type SimTab = 'model' | 'recordings' | 'morphe';

/** Second ready-to-run system dynamics preset: damped charging / thermal equilibrium. */
const THERMAL_PRESET: Sketch = {
  schema: 'chora.sketch-v1',
  name: 'Thermal equilibrium',
  elements: [
    { id: 'temp', shape: 'box', points: [[310, 120], [470, 200]], text: 'Temp = 25' },
    { id: 'heat', shape: 'arrow', points: [[130, 160], [310, 160]], text: 'heater = power' },
    { id: 'cool', shape: 'arrow', points: [[470, 160], [650, 160]], text: 'cooling = 0.08' },
    { id: 'power', shape: 'ellipse', points: [[150, 260], [290, 315]], text: 'power = 4' },
  ],
};

function useReading(sketch: Sketch) {
  const [reading, setReading] = useState<SketchReading>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    if (!sketch.elements.length) {
      setReading(undefined);
      setError(undefined);
      return;
    }
    const timer = setTimeout(() => {
      simulator()
        .then(({ client }) => client.readSketch(sketch))
        .then((read) => {
          if (!stale) {
            setReading(read);
            setError(undefined);
          }
        })
        .catch((reason: unknown) => {
          if (!stale) {
            setReading(undefined);
            setError(message(reason));
          }
        });
    }, 80);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [sketch]);
  return { reading, error };
}

/** The drawing, the model that was read from it, its parameters and the run. */
export function ModelWorkbench({ saved, onSave }: { saved: Saved; onSave: (next: Saved) => void }) {
  const { sketch } = saved;
  const { reading, error } = useReading(sketch);
  const [parameters, setParameters] = useState<Record<string, number>>({});
  const [about, setAbout] = useState<RunAbout>();
  const [text, setText] = useState<string>();
  const [textError, setTextError] = useState<string>();
  const drawn = reading && JSON.stringify(reading.document, null, 2);
  const source = saved.model ?? drawn;
  const [model, setModel] = useState<object>();

  useEffect(() => {
    setModel(source ? (JSON.parse(source) as object) : undefined);
  }, [source]);

  const isField = !saved.model && reading?.kind === 'field';

  useEffect(() => {
    let stale = false;
    setAbout(undefined);
    if (!model || isField) return;
    simulator()
      .then(async ({ client }) => {
        const run = await client.openRun(model);
        const found = await client.about(run);
        void client.closeRun(run);
        if (stale) return;
        setAbout(found);
        setParameters((old) =>
          Object.fromEntries(Object.entries(old).filter(([name]) => name in found.parameters)),
        );
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [model, isField]);

  const apply = () => {
    try {
      const value: unknown = JSON.parse(text ?? '');
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('a model is a JSON object');
      }
      onSave({ sketch, model: JSON.stringify(value, null, 2) });
      setText(undefined);
      setTextError(undefined);
    } catch (reason) {
      setTextError(message(reason));
    }
  };

  const general = reading?.problems.filter((p) => !p.element) ?? [];

  return (
    <div className="grid min-h-0 flex-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      {/* Left: Sketch canvas */}
      <section aria-label="Drawing" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface/40 px-3 py-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{sketch.name || 'Model sketch'}</span>
            <span className="font-mono tabular-nums">
              {sketch.elements.length} element{sketch.elements.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 text-xs"
              onClick={() => onSave({ sketch: EXAMPLE, model: null })}
              disabled={sketch.elements.length > 0}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              Start with an example
            </Button>
            {sketch.elements.length === 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => onSave({ sketch: THERMAL_PRESET, model: null })}
              >
                Thermal preset
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 text-xs"
              onClick={() => onSave({ sketch: EMPTY, model: null })}
              disabled={!sketch.elements.length}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Clear
            </Button>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-background">
          <SketchEditor
            sketch={sketch}
            reading={reading}
            onChange={(next) => onSave({ ...saved, sketch: next })}
          />
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {general.length > 0 && (
          <ul className="list-disc space-y-1 rounded-lg border border-warning/40 bg-warning/5 py-2 pr-3 pl-7 text-xs text-foreground">
            {general.map((p, i) => (
              <li key={i}>{p.detail}</li>
            ))}
          </ul>
        )}
      </section>

      {/* Right: Solver output & parameter sliders */}
      <section aria-label="Run" className="flex min-w-0 flex-col gap-4">
        <div className="rounded-lg border border-border bg-surface/30 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Play className="size-4 text-primary" aria-hidden="true" />
              <h2 className="text-sm font-medium text-foreground">
                {about?.name ?? 'Simulation run'}
              </h2>
            </div>
            {saved.model && <Badge variant="outline">Manual JSON</Badge>}
          </div>

          {!model && (
            <div className="rounded-md border border-dashed border-border bg-background/60 p-6 text-center">
              <p className="text-sm text-foreground">No model to solve yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Draw a stock and a flow on the left, or load one of the starter presets.
              </p>
            </div>
          )}

          {isField && (
            <p className="rounded-md border border-border bg-background p-3 text-sm text-foreground">
              This is a field of heat or sound. The browser does not solve it: give the model below to{' '}
              <code className="rounded bg-surface-2 px-1 py-0.5 font-mono text-xs">chora solve</code>.
            </p>
          )}

          {model && !isField && (
            <div className="space-y-4">
              {about && (
                <ParameterSliders
                  defaults={about.parameters}
                  values={parameters}
                  onChange={setParameters}
                />
              )}
              <RunPlayer label={about?.name ?? 'Run'} model={model} parameters={parameters} />
            </div>
          )}
        </div>

        {source && (
          <details
            className="rounded-lg border border-border bg-surface/20 p-3.5"
            onToggle={(event) => {
              if (!event.currentTarget.open) {
                setText(undefined);
                setTextError(undefined);
              }
            }}
          >
            <summary className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
              <Code2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Model source (chora.model-v2)</span>
              {saved.model && <Badge variant="outline">changed by hand</Badge>}
            </summary>
            <label className="mt-3 grid gap-1.5 text-xs text-muted-foreground">
              <span>What was read from the sketch. Edit JSON directly to override.</span>
              <textarea
                className="h-64 w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs text-foreground"
                spellCheck={false}
                value={text ?? source}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            {textError && (
              <p role="alert" className="mt-1.5 text-xs text-destructive">
                {textError}
              </p>
            )}
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={text === undefined} onClick={apply}>
                Use this model
              </Button>
              {saved.model && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setText(undefined);
                    onSave({ sketch, model: null });
                  }}
                >
                  Use the drawing again
                </Button>
              )}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}

export function Recordings() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [shown, setShown] = useState<{ name: string; source: ChoraSource }>();
  const [error, setError] = useState<string>();
  const [task, setTask] = useState('');
  const [following, setFollowing] = useState<string>();
  const [dragOver, setDragOver] = useState(false);

  const open = async (file?: File) => {
    if (!file) return;
    setFollowing(undefined);
    try {
      setShown({ name: file.name, source: await readRecording(file) });
      setError(undefined);
    } catch (reason) {
      setShown(undefined);
      setError(message(reason));
    }
  };

  useEffect(() => {
    if (!following) return;
    const controller = new AbortController();
    const entries: PraxisEntry[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      timer = undefined;
      if (entries.length) {
        setShown({
          name: `Task ${following}`,
          source: { kind: 'timeline', timeline: fromPraxis(entries) },
        });
      }
    };
    followEvents(following, {
      after: 0,
      signal: controller.signal,
      onEvent: (event) => {
        entries.push(event);
        timer ??= setTimeout(show, 200);
      },
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(message(reason));
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [following]);

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void open(f);
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Dropzone for recordings */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3 transition-colors',
            dragOver ? 'border-primary bg-primary/5' : 'border-border bg-surface/30',
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <FileUp className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">
                Drop a recording or telemetry buffer
              </div>
              <div className="text-xs text-muted-foreground">
                Chora buffer, Apache Arrow (.arrow), Morphe 3D (.glb/.step), Laplace, or Praxis
              </div>
            </div>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface">
            <Upload className="size-3.5" aria-hidden="true" />
            <span>Open file</span>
            <input
              ref={fileRef}
              type="file"
              aria-label="Recording file"
              className="sr-only"
              onChange={(event) => {
                void open(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
        </div>

        {/* Live Praxis stream follow */}
        <form
          className="flex items-end gap-2 rounded-lg border border-border bg-surface/30 px-3.5 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            setError(undefined);
            setShown(undefined);
            setFollowing(task.trim() || undefined);
          }}
        >
          <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
            <span>Follow live Praxis task</span>
            <Input
              value={task}
              onChange={(event) => setTask(event.target.value)}
              placeholder="process id"
              className="h-8 bg-background font-mono text-xs"
            />
          </label>
          <Button type="submit" size="sm" variant="outline" className="h-8" disabled={!task.trim()}>
            Follow
          </Button>
        </form>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {shown ? (
        <div className="space-y-2 rounded-lg border border-border bg-surface/20 p-3">
          <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
            <div className="flex items-center gap-2 text-xs">
              <Activity className="size-3.5 text-primary" aria-hidden="true" />
              <span className="font-mono font-medium text-foreground">{shown.name}</span>
              {following && (
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                  Streaming
                </span>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-xs text-muted-foreground"
              onClick={() => {
                setShown(undefined);
                setFollowing(undefined);
              }}
            >
              <X className="size-3.5" aria-hidden="true" />
              Close
            </Button>
          </div>
          <ChoraCanvas label={shown.name} source={shown.source} />
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border/80 bg-surface/15 px-6 py-12 text-center">
          <Activity className="mx-auto size-6 text-muted-foreground/70" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-foreground">No recording loaded</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Open an Arrow IPC buffer, Chora frame, or attach to a running Praxis task to inspect timelines, graphs, or 2D fields.
          </p>
        </div>
      )}
    </div>
  );
}

export function MorpheAssemblyPreview() {
  const [assembly, setAssembly] = useState<{
    name: string;
    buffer: ArrayBuffer;
    format?: 'glb' | 'gltf' | 'step';
  }>();
  const [error, setError] = useState<string>();
  const [dragOver, setDragOver] = useState(false);

  const open = async (file?: File) => {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const lower = file.name.toLowerCase();
      const format =
        lower.endsWith('.step') || lower.endsWith('.stp')
          ? 'step'
          : lower.endsWith('.gltf')
            ? 'gltf'
            : undefined;
      setAssembly({ name: file.name, buffer, format });
      setError(undefined);
    } catch (reason) {
      setError(message(reason));
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void open(f);
  };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3 transition-colors',
          dragOver ? 'border-primary bg-primary/5' : 'border-border bg-surface/30',
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <Box className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">
              Morphe 3D assembly (.glb, .gltf, .step)
            </div>
            <div className="text-xs text-muted-foreground">
              Drop a collider mesh or STEP assembly here to inspect parts and dimensions in 3D.
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface">
            <Upload className="size-3.5" aria-hidden="true" />
            <span>Open 3D file</span>
            <input
              type="file"
              aria-label="Morphe 3D assembly file"
              accept=".glb,.gltf,.step,.stp"
              className="sr-only"
              onChange={(event) => {
                void open(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={() => {
              setError(undefined);
              setAssembly({
                name: 'colliders.glb (sample)',
                buffer: demoMorpheGlb(),
                format: 'glb',
              });
            }}
          >
            Load sample colliders.glb
          </Button>
          {assembly && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-2 text-xs text-muted-foreground"
              onClick={() => setAssembly(undefined)}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {assembly ? (
        <div className="rounded-lg border border-border bg-surface/20 p-3">
          <ChoraCanvas
            label={assembly.name}
            source={{
              kind: 'assembly',
              buffer: assembly.buffer,
              format: assembly.format,
              name: assembly.name,
            }}
          />
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border/80 bg-surface/15 px-6 py-12 text-center">
          <Box className="mx-auto size-6 text-muted-foreground/70" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-foreground">No 3D assembly loaded</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Open a Morphe <code className="rounded bg-surface-2 px-1">colliders.glb</code> or STEP
            file, or load the sample collider assembly to inspect parts and dimensions in 3D.
          </p>
        </div>
      )}
    </div>
  );
}

export function SimulationsView() {
  const state = usePluginState<StateJson>(
    CHORA_PLUGIN_ID,
    'drawing',
    { sketch: EMPTY, model: null } as unknown as StateJson,
    'modulo.chora-simulations.drawing',
  );
  const stored = state.value as unknown as Partial<Saved> | null;
  const saved: Saved = isSketch(stored?.sketch)
    ? { sketch: stored.sketch, model: typeof stored.model === 'string' ? stored.model : null }
    : { sketch: EMPTY, model: null };

  const [local, setLocal] = useState<Saved>();
  const [tab, setTab] = useState<SimTab>('model');
  const { set } = state;
  const [error, setError] = useState<string>();
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  useEffect(() => {
    if (!local) return;
    setSaveState('saving');
    const timer = setTimeout(() => {
      set(local as unknown as StateJson)
        .then(() => {
          setError(undefined);
          setSaveState('saved');
        })
        .catch((reason: unknown) => {
          setError(message(reason));
          setSaveState('idle');
        });
    }, 600);
    return () => clearTimeout(timer);
    // `set` is new in each render; only a new drawing is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local]);

  return (
    <div
      data-testid="chora-simulations-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Clean Studio Header with Underline Tabs */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border bg-surface/30 px-5">
        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2">
            <Waves className="size-4 text-primary" aria-hidden="true" />
            <h1 className="text-sm font-semibold text-foreground">Simulations</h1>
          </div>

          <nav aria-label="Simulation views" className="flex h-12 items-stretch gap-1">
            {(
              [
                { id: 'model', label: 'Model workbench' },
                { id: 'recordings', label: 'Recordings & streams' },
                { id: 'morphe', label: '3D assembly (Morphe)' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={cn(
                  'relative flex items-center px-2.5 text-xs font-medium transition-colors',
                  tab === item.id
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
                {tab === item.id && (
                  <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary" />
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {saveState === 'saving' && <span>Saving…</span>}
          {saveState === 'saved' && <span>Saved</span>}
        </div>
      </header>

      {/* Main Content Stage */}
      <main className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4">
          {(error ?? state.error) && (
            <Alert variant="destructive">
              <AlertDescription>
                The drawing is not saved: {error ?? state.error}
              </AlertDescription>
            </Alert>
          )}

          {tab === 'model' && <ModelWorkbench saved={local ?? saved} onSave={setLocal} />}
          {tab === 'recordings' && <Recordings />}
          {tab === 'morphe' && <MorpheAssemblyPreview />}
        </div>
      </main>
    </div>
  );
}
