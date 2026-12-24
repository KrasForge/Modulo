// Personal Triage: everything captured and not yet dealt with, whichever page captured it, each with its next step.
import { useState } from 'react';
import { Box, FolderKanban, Inbox, ListTodo, Map as MapIcon, NotebookText, PackagePlus, ReceiptText, Trash2, type LucideIcon } from 'lucide-react';
import { Badge, Button, ToastAction, useToast } from '@/ui';
import { EmptyPanel, FilterChips, LinkOut, ListRow, ListRows, Panel, ViewShell } from '../viewkit';
import { bodyOf } from '../workspaceTools/shared';
import { INBOX_KINDS, type InboxKind } from '../para';
import { noteOf, type ParaDestination } from '../../../packs/para/paraRouting';
import type { WorkspaceData } from '../useCoreWorkspace';
import { useCaptures, type Capture } from './useCaptures';
import { FileReceipt } from './FileReceipt';
import { StockPart } from './StockPart';
import { CaptureForm } from './CaptureForm';
import { KIND_LABELS } from './kinds';
import { WaitingCaptures } from './WaitingCaptures';

const DESTINATIONS: { value: ParaDestination; label: string; icon: LucideIcon }[] = [
  { value: 'task', label: 'Task', icon: ListTodo }, { value: 'resource', label: 'Resource', icon: Box },
  { value: 'project', label: 'Project', icon: FolderKanban }, { value: 'area', label: 'Area', icon: MapIcon },
];
/** Where a kind usually goes; a receipt goes to a payment and a part to the stock instead. */
const USUAL: Partial<Record<InboxKind, ParaDestination>> = { Thought: 'task', Task: 'task', Voice: 'task', Idea: 'resource', Link: 'resource' };

export function TriageView({ data, openNote }: { data: Pick<WorkspaceData, 'notes'>; openNote: (id: number) => void }) {
  const inbox = useCaptures();
  const { toast } = useToast();
  const [error, setError] = useState('');
  const [shown, setShown] = useState<'all' | InboxKind>('all');

  /** `elsewhere` takes back what the step did outside the inbox, such as the stock of a part. */
  const filed = (title: string, what: string, undo: (() => void) | null, elsewhere?: () => void) => {
    if (!undo) { elsewhere?.(); return setError('The inbox is not available yet. Nothing was changed.'); }
    toast({ title: what, description: title, action: <ToastAction altText={`Undo: ${title}`} onClick={() => { undo(); elsewhere?.(); }}>Undo</ToastAction> });
  };

  const rows = inbox.captures.filter((item) => shown === 'all' || item.kind === shown).map((item) => ({ ...item, title: titleOf(item, data) }));
  const kinds = INBOX_KINDS.filter((one) => inbox.captures.some((item) => item.kind === one));
  return (
    <ViewShell title="Personal Triage" icon={Inbox} subtitle="Capture now, decide what it becomes later.">
      <CaptureForm className="rounded-lg border border-border bg-card p-4" />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <WaitingCaptures />
      <Panel title="Captures" icon={Inbox} description="A next step takes a capture out of the inbox. You can undo it." bodyClassName="p-0">
        {kinds.length > 1 && <div className="border-b border-border p-3"><FilterChips label="Show captures" value={shown} onChange={setShown} options={[
          { value: 'all' as const, label: 'All', count: inbox.captures.length },
          ...kinds.map((value) => ({ value, label: KIND_LABELS[value], count: inbox.captures.filter((item) => item.kind === value).length })),
        ]} /></div>}
        {rows.length === 0 ? <EmptyPanel icon={Inbox} title="Inbox zero" description="Nothing waits for a decision of yours." /> : (
          <ListRows>{rows.map((item) => <CaptureRow key={item.id} item={item} data={data} openNote={openNote}
            route={(destination) => filed(item.title, `Filed as ${destination}`, inbox.route(item, destination))}
            settle={(what, elsewhere) => filed(item.title, what, inbox.file(item), elsewhere)} />)}</ListRows>
        )}
      </Panel>
    </ViewShell>
  );
}

const noteOfCapture = (item: Capture, data: Pick<WorkspaceData, 'notes'>) => data.notes.find((note) => note.id === noteOf(item));
const titleOf = (item: Capture, data: Pick<WorkspaceData, 'notes'>) => item.title || noteOfCapture(item, data)?.title || `Note ${noteOf(item)}`;

function CaptureRow({ item, data, openNote, route, settle }: {
  item: Capture; data: Pick<WorkspaceData, 'notes'>; openNote: (id: number) => void; route: (destination: ParaDestination) => void; settle: (what: string, elsewhere?: () => void) => void;
}) {
  const [step, setStep] = useState(false);
  const note = noteOf(item);
  const body = noteOfCapture(item, data);
  const usual = USUAL[item.kind];
  const special = item.kind === 'Receipt' || item.kind === 'Part';
  return (
    <>
      <ListRow
        className="flex-wrap"
        title={item.title}
        detail={item.kind === 'Link' && /^https?:\/\//i.test(item.detail ?? '') ? <LinkOut url={item.detail!} /> : item.detail || `Captured ${item.capturedAt.slice(0, 10)}`}
        meta={<Badge variant="secondary">{KIND_LABELS[item.kind]}</Badge>}
        actions={<span className="flex flex-wrap items-center gap-1" role="group" aria-label={`Next step for “${item.title}”`}>
          {item.kind === 'Receipt' && note && <Button size="sm" aria-expanded={step} onClick={() => setStep(!step)}><ReceiptText aria-hidden="true" />Add to a payment</Button>}
          {item.kind === 'Part' && <Button size="sm" aria-expanded={step} onClick={() => setStep(!step)}><PackagePlus aria-hidden="true" />Put in stock</Button>}
          {DESTINATIONS.filter((one) => !special || one.value === 'task').sort((a, b) => Number(b.value === usual) - Number(a.value === usual)).map((one) => (
            <Button key={one.value} size="sm" variant={one.value === usual ? 'primary' : 'outline'} onClick={() => route(one.value)}><one.icon aria-hidden="true" />{one.label}</Button>
          ))}
          {note && <Button size="sm" variant="outline" onClick={() => openNote(note)}><NotebookText aria-hidden="true" />Open note</Button>}
          <Button size="sm" variant="ghost" onClick={() => settle(note ? 'Kept as a note only' : 'Discarded')} aria-label={note ? `Keep “${item.title}” as a note only` : `Discard “${item.title}”`}>
            {note ? 'Done' : <Trash2 aria-hidden="true" />}
          </Button>
        </span>}
      />
      {step && item.kind === 'Receipt' && note && <FileReceipt noteId={note} text={body ? bodyOf(body) : ''} onFiled={(where, undo) => settle(`Receipt added to ${where}`, undo)} />}
      {step && item.kind === 'Part' && <StockPart code={item.title} onStocked={settle} />}
    </>
  );
}
