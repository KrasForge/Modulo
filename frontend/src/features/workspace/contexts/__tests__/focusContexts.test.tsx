import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ContextsView } from '../ContextsView';
import { NO_CONTEXTS, readChord, runIdOf, start, validateContexts, type FocusContexts, type Place } from '../focusContexts';
import { useFocusContexts } from '../useFocusContexts';

const saved = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../../useWorkspaceStore', () => ({
  useServerWorkspaceStore: (_: string, __: string, ___: string, initial: unknown) => {
    const [value, setValue] = useState(saved.value ?? initial);
    return [value, (next: unknown) => {
      setValue((current: unknown) => (saved.value = typeof next === 'function' ? next(current) : next));
      return true;
    }, true];
  },
}));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
if (!HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = () => undefined;
}
beforeEach(() => { saved.value = null; });

const chord = (code: string) => fireEvent.keyDown(document.activeElement ?? document.body, { code, key: '!', altKey: true, shiftKey: true });

/** A note editor, an inbox and a task that load late, as the real ones do. */
function Late({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => act(() => setReady(true)), 60);
    return () => clearTimeout(timer);
  }, []);
  return ready ? <>{children}</> : <p>Loading</p>;
}
function Reason({ id }: { id: string }) {
  const [text, setText] = useState('');
  return <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} />;
}
function Shell({ notify = () => undefined }: { notify?: (title: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState('/app/notes?note=5');
  const [noteId, setNoteId] = useState<number | null>(5);
  const [editMode, setEditMode] = useState(true);
  const [search, setSearch] = useState('acme');
  const contexts = useFocusContexts({
    root, where: { path, label: path, noteId, editMode, search }, openOverview: () => setPath('/app/contexts'), notify,
    open: (place: Place) => { setPath(place.path); setNoteId(place.noteId); setEditMode(place.editMode); setSearch(place.search); },
  });
  const [, view, query] = /^\/app\/(\w+)(.*)$/.exec(path)!;
  return <>
    <output>{`${view}${query}|${noteId}|${editMode}|${search}`}</output>
    <button onClick={() => { setPath('/app/approvals'); setNoteId(null); setEditMode(false); setSearch(''); }}>Inbox</button>
    <button onClick={() => setPath('/app/tasks?record=task-9')}>Task</button>
    <div ref={root}>
      {view === 'notes' && <Late key={noteId}><div data-testid="page"><textarea aria-label="Note" defaultValue="A long note about Acme" /></div></Late>}
      {view === 'approvals' && <Late><ul data-testid="list"><li><Reason id="inbox-card-1" /></li><li><Reason id="inbox-card-2" /></li></ul></Late>}
      {view === 'tasks' && <Late><button id="task-9">Task nine</button></Late>}
      {view === 'contexts' && <ContextsView contexts={contexts} />}
    </div>
  </>;
}

test('one chord brings back the exact note, inbox and task', async () => {
  render(<Shell />);
  const note = await screen.findByLabelText<HTMLTextAreaElement>('Note');
  note.focus();
  note.setSelectionRange(7, 11);
  note.scrollTop = 120;
  chord('KeyS');

  fireEvent.click(screen.getByText('Inbox'));
  const list = await screen.findByTestId('list');
  const reason = list.querySelector<HTMLTextAreaElement>('#inbox-card-2')!;
  fireEvent.change(reason, { target: { value: 'Checked the plan' } });
  reason.focus();
  reason.setSelectionRange(3, 3);
  list.scrollTop = 40;
  chord('KeyS');

  fireEvent.click(screen.getByText('Task'));
  (await screen.findByText('Task nine')).focus();
  chord('KeyS');

  chord('Digit1');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Note')));
  const again = screen.getByLabelText<HTMLTextAreaElement>('Note');
  expect(again).not.toBe(note);
  expect([again.selectionStart, again.selectionEnd, again.scrollTop]).toEqual([7, 11, 120]);
  expect(screen.getByRole('status').textContent).toBe('notes?note=5|5|true|acme');

  chord('Digit2'); // from inside the text field
  await waitFor(() => expect(document.activeElement?.id).toBe('inbox-card-2'));
  const field = document.activeElement as HTMLTextAreaElement;
  expect([field.value, field.selectionStart, screen.getByTestId('list').scrollTop]).toEqual(['Checked the plan', 3, 40]);
  expect(screen.getByRole('status').textContent).toBe('approvals|null|false|');

  chord('Digit3');
  await waitFor(() => expect(document.activeElement?.id).toBe('task-9'));
  expect(screen.getByRole('status').textContent).toMatch(/^tasks\?record=task-9/);
});

test('whoever starts to work is not moved any more', async () => {
  saved.value = { ...NO_CONTEXTS, contexts: [{ slot: 1, name: 'Inbox', nextStep: '', leftAt: '', place: {
    path: '/app/approvals', label: '', noteId: null, editMode: false, search: '', scroll: [], focus: { at: 'inbox-card-2', start: 0, end: 0 }, drafts: [] } }] };
  render(<Shell />);
  await screen.findByLabelText('Note');
  chord('Digit1');
  fireEvent.keyDown(document.body, { key: 'Tab', code: 'Tab' });
  await screen.findByTestId('list');
  await new Promise((done) => setTimeout(done, 150));
  expect(document.activeElement).toBe(document.body);
});

test('the overview starts, limits, resumes with a digit and finishes', async () => {
  const notify = vi.fn();
  render(<Shell notify={notify} />);
  await screen.findByLabelText('Note');
  chord('Digit0');
  fireEvent.click(await screen.findByRole('button', { name: 'Start a context where I was' }));
  expect((saved.value as FocusContexts).contexts[0].place.path).toBe('/app/notes?note=5');
  fireEvent.click(screen.getByRole('combobox'));
  fireEvent.click(screen.getByRole('option', { name: '1' }));
  expect(screen.getByRole('button', { name: /finish one before/ })).toBeDisabled();
  const name = screen.getByLabelText('Name of context 1');
  fireEvent.change(name, { target: { value: 'Acme' } });
  fireEvent.keyDown(name, { key: '1' }); // typed, not a command
  fireEvent.blur(name);
  expect(screen.getByRole('status').textContent).toMatch(/^contexts/);
  fireEvent.keyDown(screen.getByRole('button', { name: /^1\s*Acme/ }), { key: '1' });
  expect(screen.getByRole('status').textContent).toMatch(/^notes/);
  chord('KeyS');
  expect(notify).toHaveBeenLastCalledWith('No room for another context', 'Park or finish one of the 1 in progress first.');
  chord('Digit0');
  fireEvent.click(await screen.findByRole('button', { name: 'Finish Acme' }));
  expect((saved.value as FocusContexts).contexts).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Really finish Acme' }));
  expect(saved.value).toEqual({ active: null, limit: 1, contexts: [] });
});

test('keys keep their number, and damaged data is refused', () => {
  const place: Place = { path: '/app/notes', label: 'x', noteId: null, editMode: false, search: '', scroll: [], focus: null, drafts: [] };
  let state = NO_CONTEXTS;
  for (const name of ['a', 'b', 'c']) state = start(state, name, place, '')!;
  state = { ...state, contexts: state.contexts.filter((one) => one.slot !== 2) };
  state = start(state, 'd', place, '')!;
  expect(state.contexts.map((one) => `${one.slot}${one.name}`)).toEqual(['1a', '2d', '3c']);
  expect(validateContexts(state)).toBe(state);
  expect(() => validateContexts({ ...state, contexts: [{ ...state.contexts[0], place: { ...place, path: 'https://example.org' } }] })).toThrow();
  const key = (init: KeyboardEventInit) => readChord(new KeyboardEvent('keydown', { altKey: true, shiftKey: true, code: 'Digit4', ...init }));
  expect(key({})).toEqual({ kind: 'switch', slot: 4 });
  expect(key({ ctrlKey: true })).toBeNull();
  expect(key({ shiftKey: false })).toBeNull();
  expect(key({ repeat: true })).toBeNull();
});

test('context capsules validate optional runId, gitDiffHash, and nextVerificationCommand backward-compatibly', () => {
  const legacyPlace: Place = { path: '/app/praxis-tasks?task=legacy-run-7', label: 'Legacy', noteId: null, editMode: false, search: '', scroll: [], focus: null, drafts: [] };
  const legacyState = start(NO_CONTEXTS, 'Legacy', legacyPlace, '2026-12-20T00:00:00Z')!;
  expect(validateContexts(legacyState)).toBe(legacyState);
  expect(runIdOf(legacyState.contexts[0])).toBe('legacy-run-7');

  const capsuleState = start(NO_CONTEXTS, 'Modern', legacyPlace, '2026-12-25T00:00:00Z', {
    runId: 'run-21',
    gitDiffHash: 'a'.repeat(64),
    nextVerificationCommand: 'mise run check',
  })!;
  expect(validateContexts(capsuleState)).toBe(capsuleState);
  expect(runIdOf(capsuleState.contexts[0])).toBe('run-21');

  expect(() => validateContexts({ ...capsuleState, contexts: [{ ...capsuleState.contexts[0], runId: 123 as unknown as string }] })).toThrow();
  expect(() => validateContexts({ ...capsuleState, contexts: [{ ...capsuleState.contexts[0], gitDiffHash: null as unknown as string }] })).toThrow();
  expect(() => validateContexts({ ...capsuleState, contexts: [{ ...capsuleState.contexts[0], nextVerificationCommand: [] as unknown as string }] })).toThrow();
});
