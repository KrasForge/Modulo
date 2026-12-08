import { useEffect, useMemo, useState } from 'react';
import { Receipt, Trash2 } from 'lucide-react';
import { Input } from '@/ui';
import { FieldGroup } from './viewkit';
import { usePlugins } from './plugins/PluginProvider';
import { PAPERLESS_DOCUMENT_SCHEMA, parsePaperlessDocument, type PaperlessDocument } from '../../packs/paperless/paperless';
import type { StateView } from '../../services/pluginStateClient';

/** Paperless documents, read-only, for linking receipts. */
function usePaperlessDocuments(): PaperlessDocument[] {
  const plugins = usePlugins();
  const [records, setRecords] = useState<StateView[]>([]);
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    if (!plugins.stateSessionKey) return;
    void plugins.state('paperless').then((state) => {
      if (!live) return;
      const update = () => { if (live && state.status !== 'closed') setRecords(state.list()); };
      stop = state.watch(update);
      update();
    }).catch(() => undefined);
    return () => { live = false; stop?.(); };
  }, [plugins.stateSessionKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => records.filter((record) => record.schemaId === PAPERLESS_DOCUMENT_SCHEMA && !record.deleted).map((record) => parsePaperlessDocument(record.value)).filter((document): document is PaperlessDocument => !!document && !document.deleted), [records]);
}

export function ReceiptPicker({ ids, onChange, legend = 'Receipts (Paperless)' }: { ids: number[]; onChange: (ids: number[]) => void; legend?: string }) {
  const documents = usePaperlessDocuments();
  const [query, setQuery] = useState('');
  const label = (document?: PaperlessDocument, id?: number) => document ? `${document.title || `Document #${document.paperlessId}`}${document.correspondent ? ` · ${document.correspondent}` : ''}${document.documentDate ? ` · ${document.documentDate}` : ''}` : `Document #${id}`;
  const matches = query.trim() ? documents.filter((document) => !ids.includes(document.paperlessId) && `${document.title ?? ''} ${document.correspondent ?? ''} ${document.paperlessId}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 6) : [];
  return (
    <FieldGroup legend={legend}>
      {ids.length === 0 && <p className="text-xs text-muted-foreground">No receipt linked.</p>}
      {ids.map((id) => (
        <div key={id} className="flex items-center gap-2 text-sm">
          <Receipt className="size-4 text-muted-foreground" aria-hidden="true" />
          <span className="flex-1 truncate">{label(documents.find((document) => document.paperlessId === id), id)}</span>
          <button type="button" aria-label={`Unlink document #${id}`} className="text-muted-foreground hover:text-destructive" onClick={() => onChange(ids.filter((item) => item !== id))}><Trash2 className="size-3.5" /></button>
        </div>
      ))}
      {documents.length > 0 ? (
        <>
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Paperless by title or correspondent…" aria-label="Search Paperless documents" />
          {matches.map((document) => (
            <button key={document.paperlessId} type="button" className="truncate rounded px-2 py-1 text-left text-sm hover:bg-muted" onClick={() => { onChange([...ids, document.paperlessId]); setQuery(''); }}>+ {label(document)}</button>
          ))}
        </>
      ) : <p className="text-xs text-muted-foreground">No Paperless documents are synced into this workspace.</p>}
    </FieldGroup>
  );
}

