import { useEffect, useMemo, useState } from 'react';
import { Rocket } from 'lucide-react';
import { Alert, AlertDescription, Button, cn, Combobox, EmptyState, Input, Label, Spinner, Textarea } from '@/ui';
import { randomId } from '../../../lib/randomId';
import type { ContextActions } from '../contexts/useFocusContexts';
import { DEPTHS, missionsApi, readInput, type DepthName, type Mission, type MissionInput } from './missionsApi';

const LONG = 1000;
export const minutes = (seconds: number | null) => (seconds === null ? 'no time limit' : `up to ${Math.round(seconds / 60)} min`);

export function InputField({ id, input, value, onChange }: { id: string; input: MissionInput; value: string; onChange: (value: string) => void }) {
  const common = { id, value, required: input.required };
  return <div className="space-y-1">
    <Label htmlFor={id}>{input.description}{input.required ? '' : ' (optional)'}</Label>
    {input.choices || input.type === 'boolean'
      ? <Combobox
        id={id}
        value={value}
        className="h-12 w-full"
        onValueChange={onChange}
        options={(input.choices ?? [false, true]).map((one) => ({ value: String(one), label: String(one) }))}
      />
      : input.type === 'integer' || input.type === 'number' ? <Input {...common} className="h-12" inputMode="decimal" onChange={(event) => onChange(event.target.value)} />
        : <Textarea {...common} rows={(input.max_length ?? 0) > LONG ? 3 : 2} maxLength={input.max_length} onChange={(event) => onChange(event.target.value)} />}
  </div>;
}

/** One mission with its inputs and depths. Anything but recon is a piece of work of its own and takes a slot. */
function MissionForm({ mission, ask, depth: wanted, contexts, onStarted }: {
  mission: Mission; ask: string; depth: DepthName | null; contexts: ContextActions; onStarted: (process: string) => void;
}) {
  const depths = DEPTHS.filter((one) => mission.depths[one]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(mission.inputs.map((input, n) => [input.name,
    n === 0 && ask ? ask : input.default !== undefined ? (input.type === 'json' ? JSON.stringify(input.default) : String(input.default)) : String(input.choices?.[0] ?? (input.type === 'boolean' ? false : ''))])));
  const [depth, setDepth] = useState<DepthName | null>(() => (wanted && depths.includes(wanted) ? wanted : depths[0] ?? null));
  const [key, setKey] = useState(() => `mission-${randomId(16)}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setKey(`mission-${randomId(16)}`);
  };
  const start = async (inputs: Record<string, unknown>, ownContext: boolean) => {
    setBusy(true);
    setError('');
    try {
      const { process_id: process } = await missionsApi.start(mission.name, depth, inputs, key);
      setKey(`mission-${randomId(16)}`);
      const title = `${mission.command ?? mission.name} ${String(Object.values(inputs)[0] ?? '')}`.replace(/\s+/g, ' ').trim();
      if (ownContext) contexts.begin(title, `/app/praxis-tasks?task=${encodeURIComponent(process)}`, { runId: process });
      else onStarted(process);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The mission did not start.');
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    try {
      const inputs = Object.fromEntries(mission.inputs.filter((input) => input.required || values[input.name].trim() !== '')
        .map((input) => [input.name, readInput(input, values[input.name])]));
      if (depth === 'deep' || depth === 'campaign') contexts.withRoom(`${mission.command ?? mission.name}, ${depth}`, () => void start(inputs, true));
      else void start(inputs, false);
    } catch (reason) {
      setError((reason as Error).message);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-primary p-4" aria-label={`Start ${mission.command ?? mission.name}`}>
      {mission.inputs.map((input) => <InputField key={input.name} id={`mission-${mission.name}-${input.name}`} input={input} value={values[input.name]} onChange={(value) => change(input.name, value)} />)}
      {depths.length > 0 && <fieldset className="space-y-2"><legend className="text-sm font-medium">Depth</legend>
        <div className="grid gap-2 sm:grid-cols-3">{depths.map((one) => {
          const limits = mission.depths[one]!;
          return <label key={one} className={cn('flex min-h-14 cursor-pointer items-start gap-2 rounded-lg border p-3', one === depth ? 'border-primary bg-primary/10' : 'border-border')}>
            <input type="radio" name={`depth-${mission.name}`} value={one} checked={one === depth} onChange={() => { setDepth(one); setKey(`mission-${randomId(16)}`); }} className="mt-1" />
            <span><span className="block font-medium">{one}</span><span className="block text-xs text-muted-foreground">
              {minutes(limits.wall_seconds)}{limits.output_tokens != null && `, up to ${limits.output_tokens.toLocaleString('en-US')} tokens written`}{limits.subagents > 0 && `, ${limits.subagents} helpers`}</span></span>
          </label>;
        })}</div></fieldset>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Button type="submit" className="min-h-12" disabled={busy || mission.inputs.some((input) => input.required && !values[input.name].trim())}>{busy ? 'Starting…' : 'Start mission'}</Button>
    </form>
  );
}

export function MissionsView({ contexts, navigate, query }: { contexts: ContextActions; navigate: (path: string) => void; query: URLSearchParams }) {
  const [missions, setMissions] = useState<Mission[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const chosen = query.get('mission'), ask = query.get('ask') ?? '';
  const depth = DEPTHS.find((one) => one === query.get('depth')) ?? null;
  useEffect(() => {
    let shown = true;
    setError('');
    missionsApi.list().then((found) => { if (shown) { setMissions(found.missions ?? []); setConfigured(found.configured === true); } },
      (reason: Error) => { if (shown) setError(reason.message); });
    return () => { shown = false; };
  }, [attempt]);
  const kit = contexts.state.contexts.find((one) => one.slot === contexts.state.active)?.workspace?.kit;
  const ordered = useMemo(() => [...(missions ?? [])].sort((a, b) => Number(kit?.missions.includes(b.name) ?? false) - Number(kit?.missions.includes(a.name) ?? false)), [missions, kit]);
  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8"><div className="mx-auto max-w-3xl space-y-5">
      <header><h1 className="text-xl font-semibold">Mission Launcher</h1>
        <p className="mt-1 text-sm text-muted-foreground">Agents work on it within the limits of the depth. Deep missions and campaigns take a place among your work in progress.</p></header>
      {error ? <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">{error}<Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></AlertDescription></Alert>
        : !missions ? <Spinner className="size-5 text-muted-foreground" />
          : !configured ? <EmptyState icon={<Rocket className="size-5" />} title="No missions yet" description="Missions are playbooks of Techne that run through Praxis. This server is not connected to both." />
            : <ul className="space-y-3">{ordered.map((mission) => {
              const open = mission.name === chosen;
              return <li key={mission.name} className="space-y-2">
                <button type="button" aria-expanded={open} onClick={() => navigate(open ? 'missions' : `missions?mission=${encodeURIComponent(mission.name)}`)}
                  className="flex min-h-14 w-full flex-wrap items-center gap-x-3 rounded-lg border border-border px-4 py-3 text-left hover:bg-muted">
                  <span className="font-mono font-medium">{mission.command ?? mission.name}</span>
                  <span className="min-w-0 flex-1 text-sm text-muted-foreground">{mission.description}</span>
                  {kit?.missions.includes(mission.name) && <span className="text-xs text-primary">for {kit.title}</span>}
                </button>
                {open && (mission.missing?.length ?? 0) > 0 && <p className="px-4 text-sm text-muted-foreground">It cannot start here: the worker lacks tools of {mission.missing!.join(', ')}.</p>}
                {open && !mission.missing?.length && <MissionForm key={`${mission.name}:${ask}:${depth}`} mission={mission} ask={ask} depth={depth} contexts={contexts}
                  onStarted={(process) => navigate(`praxis-tasks?task=${encodeURIComponent(process)}`)} />}
              </li>;
            })}</ul>}
    </div></main>
  );
}
