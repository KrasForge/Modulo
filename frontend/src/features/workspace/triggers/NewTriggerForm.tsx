import { useState } from 'react';
import { Alert, AlertDescription, Button, Checkbox, Combobox, Input, Label } from '@/ui';
import { PraxisError } from '../../praxis/praxisApi';
import { EVENTS, fixedValue, reason, triggersApi, type InputSource, type InstalledWorkflow } from './triggersApi';

const FIXED = '';

export function NewTriggerForm({ workflows, onCreated, onInstalled }: { workflows: InstalledWorkflow[]; onCreated: () => void; onInstalled: () => void }) {
  const [chosen, setChosen] = useState('');
  const [name, setName] = useState('');
  const [when, setWhen] = useState('modulo.capture.created');
  const [schedule, setSchedule] = useState('0 7 * * *');
  const [from, setFrom] = useState<Record<string, string>>({});
  const [fixed, setFixed] = useState<Record<string, string>>({});
  const [permitted, setPermitted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const workflow = workflows.find((one) => `${one.name}@${one.version}` === chosen) ?? workflows[0];
  const fields = when === 'cron' ? ['data.scheduled_at'] : EVENTS[when].fields;

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await work(); } catch (failure) {
      setError(failure instanceof PraxisError ? reason(failure.code) : failure instanceof Error ? failure.message : 'It was not saved.');
    } finally { setBusy(false); }
  };
  const create = () => run(async () => {
    const inputs: Record<string, InputSource> = {};
    for (const input of workflow.inputs) {
      const source = from[input.name] ?? FIXED, text = fixed[input.name] ?? '';
      if (source !== FIXED && fields.includes(source)) inputs[input.name] = { event: source };
      else if (text || input.required) inputs[input.name] = { value: fixedValue(input, text) };
    }
    const created = await triggersApi.create({
      name: name.trim(), workflow: { name: workflow.name, version: workflow.version, digest: workflow.digest }, inputs,
      ...(when === 'cron' ? { kind: 'cron', cron: { schedule: schedule.trim(), time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, missed: 'once' } } : { kind: 'event', event: { type: when } }),
    });
    // The trigger exists by now. Without the permission it works too, but asks; the list shows which it is.
    if (permitted) await triggersApi.permit(created, true).catch(() => undefined);
    setName('');
    onCreated();
  });

  return <section className="space-y-4 rounded-lg border border-border p-4" aria-label="New trigger">
    {workflow && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="trigger-name">Name</Label>
          <Input id="trigger-name" className="h-12" required maxLength={64} pattern="[a-z0-9][a-z0-9_\-]*" title="Small letters, digits, - and _" value={name} onChange={(event) => setName(event.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="trigger-workflow">Starts the workflow</Label>
          <Combobox
            id="trigger-workflow"
            className="h-12 w-full"
            value={`${workflow.name}@${workflow.version}`}
            onValueChange={setChosen}
            options={workflows.map((one) => ({ value: `${one.name}@${one.version}`, label: `${one.name} ${one.version}` }))}
          /></div>
        <div className="space-y-1"><Label htmlFor="trigger-when">When</Label>
          <Combobox
            id="trigger-when"
            className="h-12 w-full"
            value={when}
            onValueChange={(next) => { setWhen(next); setFrom({}); }}
            options={[...Object.entries(EVENTS).map(([type, { label }]) => ({ value: type, label })), { value: 'cron', label: 'At fixed times' }]}
          /></div>
        {when === 'cron' && <div className="space-y-1"><Label htmlFor="trigger-schedule">Minute, hour, day, month, weekday</Label>
          <Input id="trigger-schedule" className="h-12 font-mono" required value={schedule} onChange={(event) => setSchedule(event.target.value)} /></div>}
      </div>
      {workflow.inputs.map((input) => {
        const source = from[input.name] ?? FIXED;
        return <fieldset key={input.name} className="grid gap-2 sm:grid-cols-2"><legend className="mb-1 text-sm font-medium">{input.name}{input.required ? '' : ' (optional)'}{input.description && <span className="font-normal text-muted-foreground"> · {input.description}</span>}</legend>
          <Combobox
            aria-label={`${input.name} comes from`}
            className="h-12 w-full"
            value={source}
            onValueChange={(next) => setFrom((now) => ({ ...now, [input.name]: next }))}
            options={[{ value: FIXED, label: 'A fixed value' }, ...fields.map((field) => ({ value: field, label: `The event: ${field.replace('data.', '').replaceAll('_', ' ')}` }))]}
          />
          {source === FIXED && <Input aria-label={`${input.name}, value`} className="h-12" required={input.required && input.type !== 'string'} value={fixed[input.name] ?? ''} onChange={(event) => setFixed((now) => ({ ...now, [input.name]: event.target.value }))} />}
        </fieldset>;
      })}
      <div className="flex min-h-12 items-start gap-3"><Checkbox id="trigger-permitted" className="mt-1" checked={permitted} onCheckedChange={(on) => setPermitted(on === true)} />
        <Label htmlFor="trigger-permitted" className="font-normal">Let it change things in Modulo without asking on every run
          <span className="block text-sm text-muted-foreground">Only for this version of the workflow. Questions it asks on purpose and messages to others still come to the inbox.</span></Label></div>
      <Button type="submit" className="min-h-12" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Create trigger'}</Button>
    </form>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    <div className="space-y-1"><Label htmlFor="trigger-install">{workflow ? 'Install another workflow file' : 'Install a workflow file first'}</Label>
      <Input id="trigger-install" type="file" accept=".toml" className="h-12" disabled={busy} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void run(async () => { const found = await triggersApi.install(await file.text()); setChosen(`${found.name}@${found.version}`); onInstalled(); });
      }} /></div>
  </section>;
}
