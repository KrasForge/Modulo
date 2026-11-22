// Citation tools for the Sources library: DOI lookup, BibTeX/RIS/CSL JSON import, CSL formatting and export.
import { useState } from 'react';
import { Download, Loader2, Search, Upload } from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import type { CslItem, CslStyle } from './citationEngine';
import { lookupDoi } from './foundationActions';
import type { LifePluginConfig } from './lifeConfigs';
import { newLifeId } from './lifeStore';
import { useLifeCollection } from './useLifeCollection';
import { ChoiceInline } from './viewkit';

function citationKey(title: string, year?: string): string { return `${title.split(/\s+/)[0] || 'source'}${year || ''}`.replace(/[^a-z0-9]/gi, '').toLowerCase(); }
function downloadText(name: string, content: string) { const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); URL.revokeObjectURL(url); }

export function CitationWorkspace({ config }: { config: LifePluginConfig }) {
  const [data, persist] = useLifeCollection(config.id);
  const [doi, setDoi] = useState('');
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [style, setStyle] = useState<CslStyle>('APA');
  const [message, setMessage] = useState('');
  const addItems = async (items: CslItem[]) => {
    const { citationDuplicate, cslToRecordValues, uniqueCitationKey } = await import('./citationEngine');
    let added = 0; let duplicates = 0; let conflicts = 0;
    persist((current) => {
      const records = [...current.records];
      for (const item of items) {
        if (citationDuplicate(item, records)) { duplicates += 1; continue; }
        const converted = cslToRecordValues(item);
        const key = uniqueCitationKey(converted.values.citationKey || citationKey(converted.title, converted.values.year), records);
        if (key !== converted.values.citationKey.toLocaleLowerCase()) conflicts += 1;
        records.unshift({ id: newLifeId('record'), title: converted.title, status: 'Verified', category: converted.category, recurrence: 'Once', favorite: false, tags: [], values: { ...converted.values, citationKey: key }, checklist: [], log: [] }); added += 1;
      }
      return { ...current, records };
    });
    setDoi(''); setSource(''); setMessage(`Added ${added}; skipped ${duplicates} duplicate${duplicates === 1 ? '' : 's'}${conflicts ? `; renamed ${conflicts} conflicting key${conflicts === 1 ? '' : 's'}` : ''}.`);
  };
  const lookup = async () => { setBusy(true); setMessage(''); try { const item = await lookupDoi(doi); await addItems([{ id: citationKey(item.title || item.doi || 'source', item.year), type: 'article-journal', title: item.title, author: item.authors?.split(/,\s*/).filter(Boolean).map((literal) => ({ literal })), issued: item.year ? { 'date-parts': [[Number(item.year)]] } : undefined, 'container-title': item.container, DOI: item.doi, URL: item.url }]); } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Lookup failed.'); } finally { setBusy(false); } };
  const importText = async () => { try { const { parseCitationText } = await import('./citationEngine'); await addItems(parseCitationText(source)); } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Import failed.'); } };
  const exportAll = async (format: 'bibtex' | 'ris' | 'csl-json') => { const { exportCitations } = await import('./citationEngine'); downloadText(`modulo-citations.${format === 'bibtex' ? 'bib' : format === 'csl-json' ? 'json' : 'ris'}`, exportCitations(data.records, format)); };
  const formatAll = async () => { try { const { formatCslBibliography, lifeRecordToCsl } = await import('./citationEngine'); const formatted = formatCslBibliography(data.records, style); persist((current) => ({ ...current, records: current.records.map((record, index) => ({ ...record, values: { ...record.values, style, formatted: formatted[index] ?? '', cslJson: JSON.stringify(lifeRecordToCsl(record)) } })) })); setMessage(`Formatted ${data.records.length} citation${data.records.length === 1 ? '' : 's'} with the ${style} CSL style.`); } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Formatting failed.'); } };
  return <section aria-label="Citation tools" className="shrink-0 border-b border-border bg-muted/10 px-4 py-3"><div className="grid gap-2 xl:grid-cols-[minmax(16rem,0.8fr)_minmax(20rem,1.2fr)_auto]"><div className="flex gap-2"><Input value={doi} onChange={(event) => setDoi(event.target.value)} placeholder="10.xxxx/… or doi.org URL" className="h-9" /><Button size="sm" onClick={() => void lookup()} disabled={busy || !doi.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Search />}Lookup</Button></div><div className="flex gap-2"><Textarea value={source} onChange={(event) => setSource(event.target.value)} placeholder="Paste BibTeX, RIS, or Zotero CSL JSON" rows={1} className="min-h-9 resize-none" /><Button size="sm" variant="outline" onClick={() => void importText()} disabled={!source.trim()}><Upload />Import</Button></div><div className="flex flex-wrap gap-1"><ChoiceInline label="CSL style" value={style} onChange={(value) => setStyle(value as CslStyle)} options={['APA', 'Harvard', 'Vancouver']} className="min-w-32" /><Button size="sm" variant="outline" onClick={() => void formatAll()} disabled={!data.records.length}>Format</Button><Button size="sm" variant="outline" onClick={() => void exportAll('bibtex')} disabled={!data.records.length}><Download />BibTeX</Button><Button size="sm" variant="outline" onClick={() => void exportAll('ris')} disabled={!data.records.length}>RIS</Button><Button size="sm" variant="outline" onClick={() => void exportAll('csl-json')} disabled={!data.records.length}>CSL JSON</Button></div></div>{message && <p className={cn('mt-2 text-xs', /failed|enter|found/i.test(message) ? 'text-destructive' : 'text-muted-foreground')}>{message}</p>}</section>;
}
