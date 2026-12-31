import { useState } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Alert, AlertDescription, Button, cn, Label, Popover, PopoverContent, PopoverTrigger, Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue, Textarea } from '@/ui';
import { ENCLAVES } from './enclaves';
import type { TaskEnclave } from './praxisApi';
import { explain, lastWord, MOST_INSTRUCTIONS, newRunKey, startAgent, taskRef, useRun, useTaskRuns, type TaskSource } from './taskRuns';

export interface TaskAgentButtonProps {
  source: TaskSource;
  id: string;
  title: string;
  /** More about the task; it is put below the title and can be edited before the start. */
  details?: string;
  enclave?: TaskEnclave;
  /** A finished task keeps the button only to show what its agent said. */
  done?: boolean;
  className?: string;
  /** Longer material for the agent, by name. It is sent as it is. */
  inputs?: Record<string, string>;
  /** Shown beside the icon. */
  caption?: string;
}

function Run({ processId, active, onAgain }: { processId: string; active: boolean; onAgain?: () => void }) {
  const navigate = useNavigate();
  const { view, error } = useRun(processId, active);
  const answer = view?.result?.outcome?.stdout;
  return <div className="space-y-3">
    {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      : <p role="status" className="text-sm">{view ? lastWord(view) : 'Loading…'}</p>}
    {answer && <pre aria-label="Answer of the agent" tabIndex={0}
      className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border p-2 font-sans text-xs">{answer}</pre>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => navigate(`/app/praxis-tasks?task=${encodeURIComponent(processId)}`)}>Open the run</Button>
      {onAgain && (error || view?.summary.finished) && <Button size="sm" variant="ghost" onClick={onAgain}>Start again</Button>}
    </div>
  </div>;
}

function Start({ reference, title, details, enclave: given, inputs, onStarted }:
  { reference: string; title: string; details?: string; enclave?: TaskEnclave; inputs?: Record<string, string>; onStarted: () => void }) {
  const [text, setText] = useState(() => [title, details?.trim()].filter(Boolean).join('\n\n').slice(0, MOST_INSTRUCTIONS));
  const [enclave, setEnclave] = useState<TaskEnclave>(given ?? 'internal_eng');
  const [key] = useState(() => newRunKey(reference)); // a second click after a lost answer starts nothing twice
  const { network, writes, devices } = useTaskRuns();
  const [wantsDevices, setWantsDevices] = useState(false);
  const onDevices = devices && wantsDevices && enclave === 'internal_eng';
  const reaches = network && enclave === 'internal_eng';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await startAgent(key, text, enclave, onDevices, inputs);
      onStarted();
    } catch (reason) {
      setError(explain(reason));
      setBusy(false);
    }
  };
  return <form className="space-y-3" onSubmit={event => { event.preventDefault(); void start(); }}>
    <div className="space-y-1">
      <Label htmlFor={`agent-text-${reference}`}>What the agent should do</Label>
      <Textarea id={`agent-text-${reference}`} rows={5} value={text} maxLength={MOST_INSTRUCTIONS} onChange={event => setText(event.target.value)}
        aria-describedby={`agent-hint-${reference}`} className="text-sm" />
      <p id={`agent-hint-${reference}`} className="text-xs text-muted-foreground">
        {onDevices
          ? 'It gets this text and your own devices, without the internet, repositories or GitHub. It can see their state and system files and restart some containers. Personal data there stays closed. What it reads goes to the model in the cloud. The answer appears here.'
          : reaches
          ? writes
            ? 'It gets this text, the internet, your public repositories with their CI, and the server. Without asking you it can push agent/ branches, open pull requests, comment, merge its pull requests when CI is green, restart services, and deploy what is on main. It cannot see your notes. Do not put secrets in here. The answer appears here.'
            : 'It gets this text, the internet, your public repositories with their CI, and the state of the server, which it can only read. It cannot see your notes. Do not put secrets in here. The answer appears here.'
          : 'It gets only this text. It cannot see your notes or repositories, has no internet access and sends nothing. The answer appears here.'}</p>
    </div>
    {devices && enclave === 'internal_eng' && <div className="space-y-1">
      <Label htmlFor={`agent-reach-${reference}`}>What it can reach</Label>
      <Select value={wantsDevices ? 'devices' : 'internet'} onValueChange={value => setWantsDevices(value === 'devices')}>
        <SelectTrigger id={`agent-reach-${reference}`}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="internet">Internet, repositories and server</SelectItem>
          <SelectItem value="devices">My devices, without internet</SelectItem>
        </SelectContent>
      </Select>
    </div>}
    <div className="space-y-1">
      <Label htmlFor={`agent-enclave-${reference}`}>Enclave</Label>
      <Select value={enclave} onValueChange={value => setEnclave(value as TaskEnclave)} disabled={given !== undefined}>
        <SelectTrigger id={`agent-enclave-${reference}`} title="Only internal engineering may use a cloud model."><SelectValue /></SelectTrigger>
        <SelectContent>{Object.entries(ENCLAVES).map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
      </Select>
      {enclave !== 'internal_eng' && <p className="text-xs text-muted-foreground">Only a local model may do this. Without one, the agent is refused.</p>}
    </div>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    <Button type="submit" size="sm" disabled={busy || !text.trim()}>{busy ? 'Starting…' : 'Start agent'}</Button>
  </form>;
}

/** Gives a task to an agent, and shows on the task what became of it. The task itself is never ticked off here. */
export function TaskAgentButton({ source, id, title, details, enclave, done, className, inputs, caption }: TaskAgentButtonProps) {
  const { ready, runs } = useTaskRuns();
  const [open, setOpen] = useState(false);
  const [again, setAgain] = useState(false);
  const reference = taskRef(source, id);
  const run = runs.get(reference);
  if (!ready || (done && !run)) return null;
  const label = !run ? `Let an agent do ${title}` : run.active ? `Agent at work on ${title}` : `Answer of the agent for ${title}`;
  // Rows open, drag and take keys themselves; what happens in here is not meant for them.
  return <span className="inline-flex shrink-0" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
    draggable={false}>
    <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setAgain(false); }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="ghost" aria-label={label} title={label}
          className={cn('h-6 gap-1 px-1.5 text-xxs', run ? 'text-primary' : 'text-muted-foreground hover:text-primary', className)}>
          {run?.active ? <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Bot aria-hidden className="size-3.5" />}
          {run ? (run.active ? 'Working' : 'Answer') : caption ?? 'Agent'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label}
        className="max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto">
        {run && !again ? <Run processId={run.processId} active={run.active === true} onAgain={done ? undefined : () => setAgain(true)} />
          : <Start reference={reference} title={title} details={details} enclave={enclave} inputs={inputs} onStarted={() => setAgain(false)} />}
      </PopoverContent>
    </Popover>
  </span>;
}
