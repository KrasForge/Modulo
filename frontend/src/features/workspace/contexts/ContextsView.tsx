import { useEffect, useRef, useState } from 'react';
import { Button, Combobox, EmptyState, Input, cn } from '@/ui';
import { Bookmark } from 'lucide-react';
import { isWorkspaceShortcut } from '../workspaceKeyboard';
import { isFull, SLOTS, type FocusContext } from './focusContexts';
import { capsules } from './capsule';
import type { ContextActions } from './useFocusContexts';

const Key = ({ children }: { children: string }) => <kbd className="rounded border border-border-strong bg-surface-3 px-1.5 py-0.5 font-mono text-xs">{children}</kbd>;

/** Saves when the field is left, so that not every letter is a write. */
function Field({ value, label, placeholder, onSave }: { value: string; label: string; placeholder?: string; onSave: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input value={text} aria-label={label} placeholder={placeholder} maxLength={200} className="h-12"
      onChange={(event) => setText(event.target.value)} onBlur={() => { if (text !== value) onSave(text); }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  );
}

/** The contexts of the account. Rows and buttons are large on purpose: they need no exact aim. */
export function ContextsView({ contexts: { state, ready, update, resume, parkContext, startHere } }: { contexts: ContextActions }) {
  const [finishing, setFinishing] = useState<number | null>(null);
  const [worktrees, setWorktrees] = useState(false);
  useEffect(() => { let shown = true; void capsules.available().then((found) => { if (shown) setWorktrees(found); }); return () => { shown = false; }; }, []);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (ready) first.current?.focus(); }, [ready]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // The digit alone is enough here, also while a button of this page has the focus.
      const onButton = event.target instanceof HTMLButtonElement && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat;
      if (!/^[1-9]$/.test(event.key) || !(onButton || isWorkspaceShortcut(event))) return;
      event.preventDefault();
      resume(Number(event.key));
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [resume]);
  const change = (slot: number, patch: Partial<FocusContext>) =>
    update((current) => ({ ...current, contexts: current.contexts.map((one) => (one.slot === slot ? { ...one, ...patch } : one)) }));
  const finish = (slot: number) => {
    if (finishing !== slot) return setFinishing(slot);
    setFinishing(null);
    update((current) => ({ ...current, active: current.active === slot ? null : current.active, contexts: current.contexts.filter((one) => one.slot !== slot) }));
  };
  const noKey = state.contexts.length >= SLOTS;
  const full = noKey || isFull(state);
  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Contexts</h1>
            <p className="mt-1 text-sm text-muted-foreground max-md:hidden"><Key>Alt+Shift+1</Key> to <Key>9</Key> switch from anywhere, <Key>Alt+Shift+S</Key> starts one, <Key>Alt+Shift+0</Key> opens this page.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">At most in progress
            <Combobox
              className="h-12"
              value={state.limit != null ? String(state.limit) : ''}
              disabled={!ready}
              searchable={false}
              onValueChange={(next) => { const limit = next ? Number(next) : null; update((current) => ({ ...current, limit })); }}
              options={[{ value: '', label: '9 (no limit)' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))]}
            />
          </label>
        </header>
        {!ready ? <p role="status" className="text-sm text-muted-foreground">Loading contexts…</p> : state.contexts.length === 0
          ? <EmptyState icon={<Bookmark className="size-5" />} title="No contexts yet" description="A context remembers where you are: the page, the open note, the scroll position, the cursor and unsent text." />
          : <ul className="space-y-3">
            {state.contexts.map((one, n) => (
              <li key={one.slot} className={cn('space-y-2 rounded-lg border p-3', one.slot === state.active ? 'border-primary' : 'border-border')}>
                <div className="flex flex-wrap items-center gap-2">
                  <Button ref={(state.contexts.some((c) => c.slot === state.active) ? one.slot === state.active : n === 0) ? first : undefined}
                    className="min-h-14 min-w-40 flex-1 justify-start gap-3 text-left" variant={one.slot === state.active ? 'primary' : 'secondary'} onClick={() => resume(one.slot)}>
                    <span className="font-mono text-lg">{one.slot}</span>
                    <span className="min-w-0"><span className="block truncate">{one.name || 'Untitled'}</span>
                      <span className="block truncate text-xs font-normal opacity-80">{one.place.label} · {one.parked ? 'parked' : 'left'} {new Date(one.leftAt).toLocaleString()}</span></span>
                  </Button>
                  {!one.parked && <Button className="min-h-14" variant="ghost" aria-label={`Park ${one.name}`} onClick={() => parkContext(one.slot)}>Park</Button>}
                  <Button className="min-h-14" variant={finishing === one.slot ? 'destructive' : 'ghost'} onBlur={() => setFinishing(null)} onClick={() => finish(one.slot)}
                    aria-label={finishing === one.slot ? `Really finish ${one.name}` : `Finish ${one.name}`}>{finishing === one.slot ? 'Really finish?' : 'Finish'}</Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field value={one.name} label={`Name of context ${one.slot}`} onSave={(name) => change(one.slot, { name })} />
                  <Field value={one.nextStep} label={`Next step of context ${one.slot}`} placeholder="Next step" onSave={(nextStep) => change(one.slot, { nextStep })} />
                  {(worktrees || one.repository) && <>
                    <Field value={one.repository ?? ''} label={`Working copy of context ${one.slot}`} placeholder="Working copy, by its name at Techne" onSave={(repository) => change(one.slot, { repository: repository.trim() || undefined })} />
                    <Field value={one.nextVerificationCommand ?? one.nextVerification ?? ''} label={`Next check of context ${one.slot}`} placeholder="Next check, such as pytest -q"
                      onSave={(nextVerification) => {
                        const clean = nextVerification.trim() || undefined;
                        change(one.slot, { nextVerification: clean, nextVerificationCommand: clean });
                      }} />
                  </>}
                </div>
                {one.parked && one.repository && <p className="break-all text-xs text-muted-foreground">{one.worktree
                  ? `${one.worktree.repository} at ${one.worktree.commit?.slice(0, 10) ?? 'no commit'}, ${one.worktree.changes.length} uncommitted, digest ${one.worktree.changes_sha256.slice(0, 16)}`
                  : `The state of ${one.repository} was not recorded.`}</p>}
              </li>
            ))}
          </ul>}
        <Button className="min-h-14 w-full" variant="outline" disabled={!ready || full} onClick={startHere}>
          {noKey ? 'All nine keys are taken. Finish one before you start another' : full ? `${state.contexts.filter((one) => !one.parked).length} in progress. Park or finish one before you start another` : 'Start a context where I was'}
        </Button>
      </div>
    </main>
  );
}
