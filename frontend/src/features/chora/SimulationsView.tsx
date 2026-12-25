import { useEffect, useState } from 'react';
import { Alert, AlertDescription, Badge, Button, Input, Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui';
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

function useReading(sketch: Sketch) {
  const [reading, setReading] = useState<SketchReading>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    if (!sketch.elements.length) { setReading(undefined); setError(undefined); return; }
    const timer = setTimeout(() => {
      simulator().then(({ client }) => client.readSketch(sketch))
        .then((read) => { if (!stale) { setReading(read); setError(undefined); } })
        .catch((reason: unknown) => { if (!stale) { setReading(undefined); setError(message(reason)); } });
    }, 80);
    return () => { stale = true; clearTimeout(timer); };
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
  useEffect(() => { setModel(source ? JSON.parse(source) as object : undefined); }, [source]);
  const isField = !saved.model && reading?.kind === 'field';

  useEffect(() => {
    let stale = false;
    setAbout(undefined);
    if (!model || isField) return;
    simulator().then(async ({ client }) => {
      const run = await client.openRun(model);
      const found = await client.about(run);
      void client.closeRun(run);
      if (stale) return;
      setAbout(found);
      setParameters((old) => Object.fromEntries(Object.entries(old).filter(([name]) => name in found.parameters)));
    }).catch(() => undefined); // the run below says why it does not work
    return () => { stale = true; };
  }, [model, isField]);

  const apply = () => {
    try {
      const value: unknown = JSON.parse(text ?? '');
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('a model is a JSON object');
      onSave({ sketch, model: JSON.stringify(value, null, 2) });
      setText(undefined);
      setTextError(undefined);
    } catch (reason) { setTextError(message(reason)); }
  };
  const general = reading?.problems.filter((p) => !p.element) ?? [];
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <section aria-label="Drawing" className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => onSave({ sketch: EXAMPLE, model: null })} disabled={sketch.elements.length > 0}>Start with an example</Button>
          <Button size="sm" variant="outline" onClick={() => onSave({ sketch: EMPTY, model: null })} disabled={!sketch.elements.length}>Clear</Button>
        </div>
        <SketchEditor sketch={sketch} reading={reading} onChange={(next) => onSave({ ...saved, sketch: next })} />
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {general.length > 0 && <ul className="list-disc pl-5 text-sm">{general.map((p, i) => <li key={i}>{p.detail}</li>)}</ul>}
      </section>
      <section aria-label="Run" className="min-w-0 space-y-4">
        {!model && <p className="text-sm text-muted-foreground">Draw a stock and a flow, or start with the example.</p>}
        {isField && <p className="text-sm">This is a field of heat or sound. The browser does not solve it: give the model below to <code>chora solve</code>.</p>}
        {model && !isField && about && <ParameterSliders defaults={about.parameters} values={parameters} onChange={setParameters} />}
        {model && !isField && <RunPlayer label={about?.name ?? 'Run'} model={model} parameters={parameters} />}
        {source && (
          <details className="rounded-md border border-border p-3" onToggle={(event) => { if (!event.currentTarget.open) { setText(undefined); setTextError(undefined); } }}>
            <summary className="cursor-pointer text-sm font-medium">Model {saved.model && <Badge variant="outline">changed by hand</Badge>}</summary>
            <label className="mt-3 grid gap-1 text-sm">What was read, as chora.model-v2. It can be corrected here.
              <textarea className="h-72 w-full rounded-md border border-input bg-background p-2 font-mono text-xs" spellCheck={false} value={text ?? source} onChange={(event) => setText(event.target.value)} />
            </label>
            {textError && <p role="alert" className="mt-1 text-sm text-destructive">{textError}</p>}
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="outline" disabled={text === undefined} onClick={apply}>Use this model</Button>
              {saved.model && <Button size="sm" variant="outline" onClick={() => { setText(undefined); onSave({ sketch, model: null }); }}>Use the drawing again</Button>}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}

export function Recordings() {
  const [shown, setShown] = useState<{ name: string; source: ChoraSource }>();
  const [error, setError] = useState<string>();
  const [task, setTask] = useState('');
  const [following, setFollowing] = useState<string>();
  const open = async (file?: File) => {
    if (!file) return;
    setFollowing(undefined);
    try { setShown({ name: file.name, source: await readRecording(file) }); setError(undefined); } catch (reason) { setShown(undefined); setError(message(reason)); }
  };
  useEffect(() => {
    if (!following) return;
    const controller = new AbortController();
    const entries: PraxisEntry[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => { timer = undefined; if (entries.length) setShown({ name: `Task ${following}`, source: { kind: 'timeline', timeline: fromPraxis(entries) } }); };
    followEvents(following, { after: 0, signal: controller.signal, onEvent: (event) => { entries.push(event); timer ??= setTimeout(show, 200); } })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [following]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1 text-sm">File: Chora buffer, Apache Arrow (.arrow), Morphe 3D (.glb/.step), Laplace or Praxis
          <Input type="file" onChange={(event) => void open(event.target.files?.[0])} />
        </label>
        <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); setError(undefined); setShown(undefined); setFollowing(task.trim() || undefined); }}>
          <label className="grid gap-1 text-sm">Praxis task<Input value={task} onChange={(event) => setTask(event.target.value)} placeholder="process id" /></label>
          <Button type="submit" size="sm" variant="outline" disabled={!task.trim()}>Follow</Button>
        </form>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {shown && <ChoraCanvas label={shown.name} source={shown.source} />}
    </div>
  );
}

export function MorpheAssemblyPreview() {
  const [assembly, setAssembly] = useState<{ name: string; buffer: ArrayBuffer; format?: 'glb' | 'gltf' | 'step' }>();
  const [error, setError] = useState<string>();
  const open = async (file?: File) => {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const lower = file.name.toLowerCase();
      const format = lower.endsWith('.step') || lower.endsWith('.stp') ? 'step' : lower.endsWith('.gltf') ? 'gltf' : undefined;
      setAssembly({ name: file.name, buffer, format });
      setError(undefined);
    } catch (reason) {
      setError(message(reason));
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1 text-sm">Morphe 3D assembly (colliders.glb, .gltf, or .step)
          <Input type="file" accept=".glb,.gltf,.step,.stp" onChange={(event) => void open(event.target.files?.[0])} />
        </label>
        <Button size="sm" variant="outline" onClick={() => { setError(undefined); setAssembly({ name: 'colliders.glb (sample)', buffer: demoMorpheGlb(), format: 'glb' }); }}>
          Load sample colliders.glb
        </Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {assembly
        ? <ChoraCanvas label={assembly.name} source={{ kind: 'assembly', buffer: assembly.buffer, format: assembly.format, name: assembly.name }} />
        : <p className="text-sm text-muted-foreground">Open a Morphe <code>colliders.glb</code> or STEP file, or load the sample collider assembly to inspect parts and dimensions in 3D.</p>}
    </div>
  );
}

export function SimulationsView() {
  const state = usePluginState<StateJson>(CHORA_PLUGIN_ID, 'drawing', { sketch: EMPTY, model: null } as unknown as StateJson, 'modulo.chora-simulations.drawing');
  const stored = state.value as unknown as Partial<Saved> | null;
  const saved: Saved = isSketch(stored?.sketch) ? { sketch: stored.sketch, model: typeof stored.model === 'string' ? stored.model : null } : { sketch: EMPTY, model: null };
  // Shown at once, saved when the pointer rests: a drag is many small changes.
  const [local, setLocal] = useState<Saved>();
  const { set } = state;
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!local) return;
    const timer = setTimeout(() => { set(local as unknown as StateJson).then(() => setError(undefined)).catch((reason: unknown) => setError(message(reason))); }, 600);
    return () => clearTimeout(timer);
    // `set` is new in each render; only a new drawing is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local]);
  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">Simulations</h1>
      {(error ?? state.error) && <Alert variant="destructive"><AlertDescription>The drawing is not saved: {error ?? state.error}</AlertDescription></Alert>}
      <Tabs defaultValue="model">
        <TabsList>
          <TabsTrigger value="model">Model</TabsTrigger>
          <TabsTrigger value="recordings">Recordings</TabsTrigger>
          <TabsTrigger value="morphe">3D Assembly (Morphe)</TabsTrigger>
        </TabsList>
        <TabsContent value="model"><ModelWorkbench saved={local ?? saved} onSave={setLocal} /></TabsContent>
        <TabsContent value="recordings"><Recordings /></TabsContent>
        <TabsContent value="morphe"><MorpheAssemblyPreview /></TabsContent>
      </Tabs>
    </div>
  );
}
