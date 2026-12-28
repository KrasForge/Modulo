import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, FileText, FileUser, Globe, List, ListChecks, Mail, MapPin, Pencil, Phone, Plus, Printer, Trash2, X } from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import { Choice, Field, ViewShell } from './viewkit';
import { LifeCollectionView } from './LifeCollectionView';
import { domainConfig } from './domainConfigs';
import { useLifeCollection, useLifeCollections } from './useLifeCollection';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import type { LifeCollectionData, LifeRecord } from './lifeStore';
import { CV_LANGUAGES, MAIN_CV, chooseEntries, chosenEntries, copyCv, inLanguage, removeCv, updateCv, type CvLanguage, type CvVariant, type CvVariants } from './cvVariants';
import { useCvVariants } from './useCvVariants';
import { RecordPicker } from './CareerRecordsView';
import {
  CV_HEADER_NAMESPACE, CV_HEADER_SCHEMA, CV_SECTIONS, CV_STATUSES, blankCvEntry, cvTitle, emptyCvHeader, formatCvRange, highlightLines,
  isUntouched, parseCvHeader, sectionEntries, type CvHeader, type CvSection,
} from './cvDocument';

const PLUGIN_ID = 'career-portfolio';

/** Print only the page: everything else is hidden, scroll containers are opened up, A4 margins come from @page. */
const PRINT_CSS = `
.cv-print-portal { display: none; }
@media print {
  @page { size: A4; margin: 14mm 16mm; }
  body > *:not(.cv-print-portal) { display: none !important; }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  .cv-print-portal { display: block !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .cv-paper-print { max-width: none !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
  .cv-noprint { display: none !important; }
  .cv-entry { break-inside: avoid; }
  .cv-section h2 { break-after: avoid; }
}`;

export function CvView() {
  const [data, persist] = useLifeCollection(PLUGIN_ID);
  const [header, setHeader] = useServerWorkspaceStore<CvHeader>(CV_HEADER_NAMESPACE, 'header', CV_HEADER_SCHEMA, emptyCvHeader(), parseCvHeader, undefined, 'CV header');
  const profiles = useLifeCollections(['career-profiles'])['career-profiles'];
  const [projects] = useLifeCollection('career-projects');
  const { variants, variant, select, change } = useCvVariants();
  const [panel, setPanel] = useState<'settings' | 'records' | null>(null);
  const [mode, setMode] = useState<'document' | 'entries'>('document');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{ record: LifeRecord; isNew: boolean } | null>(null);
  const [headerOpen, setHeaderOpen] = useState(false);
  const config = domainConfig(PLUGIN_ID);

  const shown = useMemo((): LifeCollectionData => {
    const chosen = new Set(chosenEntries(variant, data));
    return { ...data, records: data.records.filter((record) => chosen.has(record.id)).map((record) => inLanguage(record, variant.language)) };
  }, [data, variant]);
  const work = useMemo(() => {
    const chosen = new Set(variant.entries ?? []);
    const found = projects.records.filter((record) => chosen.has(record.id) && record.status !== 'Draft' && record.status !== 'Archived').map((record) => inLanguage(record, variant.language));
    const isText = (record: LifeRecord) => ['Publication', 'Write-up', 'Talk'].includes(record.category);
    return { projects: found.filter((record) => !isText(record)), publications: found.filter(isText) };
  }, [projects, variant]);
  const headline = variant.headline || header.headline;
  const summary = variant.summary || header.summary;

  const isEmpty = data.records.length === 0 && !header.fullName;
  const editable = editing || isEmpty;

  const save = (record: LifeRecord) => {
    if (isUntouched(record)) { setDraft(null); return; }
    persist((current) => ({
      ...current,
      records: current.records.some((item) => item.id === record.id)
        ? current.records.map((item) => item.id === record.id ? record : item)
        : [...current.records, record],
    }));
    // A new entry belongs on the CV it was written on.
    if (variant.entries && !data.records.some((item) => item.id === record.id)) change(chooseEntries(variant.id, data, [record.id], true));
    setDraft(null);
  };
  const remove = (id: string) => {
    persist((current) => ({ ...current, records: current.records.filter((item) => item.id !== id) }));
    setDraft(null);
  };

  const profileLinks = header.showProfiles
    ? (profiles?.records ?? []).filter((record) => record.status === 'Active' && record.values.visibility !== 'Private' && record.values.profileUrl)
    : [];

  const paper = (print: boolean) => {
    const edit = editable && !print;
    const open = headerOpen && !print;
    return (
          <article
            className={cn(print ? 'cv-paper-print' : 'cv-paper', 'mx-auto w-full max-w-[210mm] rounded-sm bg-white px-8 py-10 text-[13.5px] leading-relaxed text-zinc-800 shadow-lg ring-1 ring-black/5 sm:px-[16mm] sm:py-[14mm]')}
            aria-label="CV"
            lang={variant.language}
          >
            {/* Header */}
            {open ? (
              <HeaderEditor header={header} onSave={(next) => { setHeader(next); setHeaderOpen(false); }} onCancel={() => setHeaderOpen(false)} />
            ) : (
              <Editable active={edit} onEdit={() => setHeaderOpen(true)} label="Edit name and contact details">
                <header className="border-b-2 border-zinc-800 pb-4">
                  <h1 className="font-serif text-[30px] font-semibold leading-tight tracking-tight text-zinc-950">
                    {header.fullName || <span className="text-zinc-300">Your name</span>}
                  </h1>
                  {headline && <p className="mt-1 text-[15px] text-zinc-600">{headline}</p>}
                  <ContactLine header={header} />
                  {profileLinks.length > 0 && (
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[12.5px] text-zinc-600">
                      {profileLinks.map((record) => (
                        <a key={record.id} href={record.values.profileUrl} target="_blank" rel="noreferrer" className="hover:underline">
                          <span className="font-medium text-zinc-800">{record.values.platform || record.title}</span>{' '}
                          {record.values.handle || prettyUrl(record.values.profileUrl)}
                        </a>
                      ))}
                    </p>
                  )}
                </header>
              </Editable>
            )}

            {summary && !open && (
              <p className="mt-4 whitespace-pre-line text-zinc-700">{summary}</p>
            )}

            {CV_SECTIONS.map((section) => {
              const entries = sectionEntries(shown, section.category, edit);
              const adding = !print && draft?.isNew && draft.record.category === section.category ? draft : null;
              // Projects follow the jobs, publications the education.
              const extra = section.category === 'Experience' ? <WorkSection title="Projects" records={work.projects} variant={variant} />
                : section.category === 'Education' ? <WorkSection title="Publications" records={work.publications} variant={variant} /> : null;
              if (!edit && entries.length === 0) return extra && <Fragment key={section.category}>{extra}</Fragment>;
              return (
                <Fragment key={section.category}>
                <section className="cv-section mt-6">
                  <h2 className="mb-2.5 border-b border-zinc-300 pb-1 text-[11.5px] font-semibold uppercase tracking-[0.18em] text-zinc-500">{cvTitle(section.title, variant.language)}</h2>
                  <SectionBody
                    section={section}
                    entries={entries}
                    editable={edit}
                    language={variant.language}
                    editingId={draft && !print && !draft.isNew ? draft.record.id : null}
                    renderEditor={(record) => <EntryEditor key={record.id} section={section} initial={record} onSave={save} onCancel={() => setDraft(null)} onDelete={() => remove(record.id)} />}
                    onEdit={(record) => { setDraft({ record: data.records.find((item) => item.id === record.id) ?? record, isNew: false }); setHeaderOpen(false); }}
                  />
                  {adding && <EntryEditor key={adding.record.id} section={section} initial={adding.record} onSave={save} onCancel={() => setDraft(null)} />}
                  {edit && !adding && (
                    <button
                      type="button"
                      className="cv-noprint mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                      onClick={() => { setDraft({ record: blankCvEntry(section.category), isNew: true }); setHeaderOpen(false); }}
                    >
                      <Plus className="h-3.5 w-3.5" />Add {section.title.toLowerCase().replace(/s$/, '')}
                    </button>
                  )}
                </section>
                {extra}
                </Fragment>
              );
            })}
          </article>
    );
  };

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="CV view">
        <Button size="sm" variant={mode === 'document' ? 'secondary' : 'ghost'} onClick={() => setMode('document')} aria-pressed={mode === 'document'}>
          <FileText className="mr-1.5 h-4 w-4" />Document
        </Button>
        <Button size="sm" variant={mode === 'entries' ? 'secondary' : 'ghost'} onClick={() => setMode('entries')} aria-pressed={mode === 'entries'}>
          <List className="mr-1.5 h-4 w-4" />All entries
        </Button>
      </div>
      {mode === 'document' && (
        <>
          <Button size="sm" variant={panel === 'records' ? 'secondary' : 'outline'} onClick={() => setPanel(panel === 'records' ? null : 'records')} aria-pressed={panel === 'records'}>
            <ListChecks className="mr-1.5 h-4 w-4" />Choose records
          </Button>
          <Button size="sm" variant={editing ? 'primary' : 'outline'} onClick={() => { setEditing(!editing); setDraft(null); setHeaderOpen(false); }} aria-pressed={editing}>
            {editing ? <Check className="mr-1.5 h-4 w-4" /> : <Pencil className="mr-1.5 h-4 w-4" />}{editing ? 'Done' : 'Edit'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-4 w-4" />Print / PDF
          </Button>
        </>
      )}
    </div>
  );

  return (
    <ViewShell title="CV" icon={FileUser} subtitle="Your CVs as pages: choose the records, edit in place, print or save as PDF." actions={actions}>
      {mode === 'document' && (
        <div className="cv-noprint border-b border-border px-4 py-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="CVs">
            {variants.variants.map((one) => (
              <Button key={one.id} size="sm" variant={one.id === variant.id ? 'secondary' : 'ghost'} aria-pressed={one.id === variant.id} onClick={() => { select(one.id); setDraft(null); }}>
                {one.name}<span className="ml-1.5 text-xxs uppercase text-muted-foreground">{one.language}</span>
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => {
              const made = copyCv(variant, data, `Copy of ${variant.name}`);
              change((current) => ({ ...current, variants: [...current.variants, made] }));
              select(made.id);
              setPanel('settings');
            }}><Copy className="mr-1.5 h-4 w-4" />New CV</Button>
            <Button size="sm" variant="ghost" aria-pressed={panel === 'settings'} onClick={() => setPanel(panel === 'settings' ? null : 'settings')}><Pencil className="mr-1.5 h-4 w-4" />CV settings</Button>
          </div>
          {panel === 'settings' && <CvSettings key={variant.id} variant={variant} header={header} change={change} onClose={() => setPanel(null)} />}
          {panel === 'records' && (
            <div className="mt-2 max-h-[45vh] overflow-auto rounded-md border border-border">
              <RecordPicker cv={data} projects={projects} variants={[variant]} onChoose={(id, records, on) => change(chooseEntries(id, data, records, on))} />
            </div>
          )}
        </div>
      )}
      {mode === 'entries' && config ? <LifeCollectionView config={config} /> : (
        <div className="bg-muted/40 px-2 py-6 sm:px-6">
          <style>{PRINT_CSS}</style>
          {paper(false)}
          {createPortal(<div className="cv-print-portal" aria-hidden="true">{paper(true)}</div>, document.body)}
          {editable && (
            <p className="cv-noprint mx-auto mt-3 max-w-[210mm] text-center text-xs text-muted-foreground">
              Click any part of the page to edit it. Drafts and hidden entries are shown faded here and left out of the printed CV.
            </p>
          )}
        </div>
      )}
    </ViewShell>
  );
}

/** Projects or publications of the portfolio. They are edited there. */
function WorkSection({ title, records, variant }: { title: string; records: LifeRecord[]; variant: CvVariant }) {
  if (records.length === 0) return null;
  return (
    <section className="cv-section mt-6">
      <h2 className="mb-2.5 border-b border-zinc-300 pb-1 text-[11.5px] font-semibold uppercase tracking-[0.18em] text-zinc-500">{cvTitle(title, variant.language)}</h2>
      <div className="space-y-3">
        {records.map((record) => {
          const bullets = highlightLines(record.values.highlight);
          return (
            <div key={record.id} className="cv-entry">
              <h3 className="text-[14.5px] font-semibold text-zinc-950">{record.title}</h3>
              {record.values.summary && <p className="italic text-zinc-600">{record.values.summary}</p>}
              {record.values.stack && <p className="text-[12.5px] text-zinc-500">{record.values.stack}</p>}
              {bullets.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-5 marker:text-zinc-400">
                  {(variant.projectBullets ? bullets.slice(0, variant.projectBullets) : bullets).map((line, index) => <li key={index}>{line}</li>)}
                </ul>
              )}
              {record.values.url && <a href={record.values.url} target="_blank" rel="noreferrer" className="mt-0.5 inline-block text-[12px] text-zinc-500 underline decoration-zinc-300 underline-offset-2">{prettyUrl(record.values.url)}</a>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CvSettings({ variant, header, change, onClose }: { variant: CvVariant; header: CvHeader; change: (update: (current: CvVariants) => CvVariants) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(variant);
  const [asking, setAsking] = useState(false);
  const languages = Object.values(CV_LANGUAGES);
  return (
    <form
      aria-label="CV settings"
      className="mt-2 space-y-3 rounded-md border border-border bg-background p-3"
      onSubmit={(event) => { event.preventDefault(); const { name, language, focus, headline, summary, projectBullets } = draft; change(updateCv(variant.id, { name: name.trim() || variant.name, language, focus, headline, summary, projectBullets })); onClose(); }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" layout="stacked"><Input autoFocus value={draft.name} maxLength={80} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
        <Choice label="Language" layout="stacked" value={CV_LANGUAGES[draft.language]} options={languages} onChange={(chosen) => setDraft({ ...draft, language: chosen === CV_LANGUAGES.de ? 'de' : 'en' })} />
        <Field label="Focus" hint="What this CV is for, e.g. security roles. The agent follows it too." layout="stacked"><Input value={draft.focus} maxLength={500} onChange={(event) => setDraft({ ...draft, focus: event.target.value })} /></Field>
        <Field label="Headline" hint="Empty: the one of the header" layout="stacked"><Input value={draft.headline} placeholder={header.headline} onChange={(event) => setDraft({ ...draft, headline: event.target.value })} /></Field>
        <Field label="Bullets per project" hint="0 shows all" layout="stacked"><Input type="number" min={0} max={20} value={draft.projectBullets} onChange={(event) => setDraft({ ...draft, projectBullets: Math.min(20, Math.max(0, Math.trunc(Number(event.target.value)) || 0)) })} /></Field>
      </div>
      <Field label="Summary" hint="Empty: the one of the header" layout="stacked"><Textarea rows={3} value={draft.summary} placeholder={header.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm">Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        {variant.id !== MAIN_CV && (
          <Button type="button" size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => { if (!asking) { setAsking(true); return; } change(removeCv(variant.id)); onClose(); }}>
            <Trash2 className="mr-1.5 h-4 w-4" />{asking ? 'Delete this CV? The records stay' : 'Delete CV'}
          </Button>
        )}
      </div>
    </form>
  );
}

function ContactLine({ header }: { header: CvHeader }) {
  const items: { key: string; icon: ReactNode; node: ReactNode }[] = [];
  if (header.location) items.push({ key: 'loc', icon: <MapPin className="h-3.5 w-3.5" />, node: header.location });
  if (header.email) items.push({ key: 'mail', icon: <Mail className="h-3.5 w-3.5" />, node: <a href={`mailto:${header.email}`} className="hover:underline">{header.email}</a> });
  if (header.phone) items.push({ key: 'tel', icon: <Phone className="h-3.5 w-3.5" />, node: <a href={`tel:${header.phone.replace(/\s+/g, '')}`} className="hover:underline">{header.phone}</a> });
  if (header.website) items.push({ key: 'web', icon: <Globe className="h-3.5 w-3.5" />, node: <a href={withScheme(header.website)} target="_blank" rel="noreferrer" className="hover:underline">{prettyUrl(header.website)}</a> });
  if (items.length === 0) return null;
  return (
    <p className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-zinc-600">
      {items.map((item) => <span key={item.key} className="inline-flex items-center gap-1.5 text-zinc-500">{item.icon}<span className="text-zinc-700">{item.node}</span></span>)}
    </p>
  );
}

function SectionBody({ section, entries, editable, editingId, language, renderEditor, onEdit }: {
  language: CvLanguage; section: CvSection; entries: LifeRecord[]; editable: boolean; editingId: string | null;
  renderEditor: (record: LifeRecord) => ReactNode; onEdit: (record: LifeRecord) => void;
}) {
  const editingEntry = entries.find((record) => record.id === editingId);
  const shown = entries.filter((record) => record.id !== editingId);
  const faded = (record: LifeRecord) => record.status === 'Hidden' || record.status === 'Draft';

  if (section.kind === 'timeline') {
    return (
      <div className="space-y-3.5">
        {entries.map((record) => record.id === editingId ? renderEditor(record) : (
          <Editable key={record.id} active={editable} onEdit={() => onEdit(record)} label={`Edit ${record.title || 'entry'}`} faded={faded(record)}>
            <TimelineEntry record={record} language={language} />
          </Editable>
        ))}
      </div>
    );
  }

  // Compact sections: inline lists, with the open editor below them.
  let body: ReactNode;
  if (section.kind === 'skills') {
    const groups = new Map<string, LifeRecord[]>();
    for (const record of shown) {
      const group = record.values.organization?.trim() || '';
      groups.set(group, [...(groups.get(group) ?? []), record]);
    }
    body = (
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {[...groups.entries()].map(([group, records]) => (
          <div key={group || '_'} className="contents">
            <dt className="font-medium text-zinc-900">{group || (groups.size > 1 ? 'Other' : '')}</dt>
            <dd className="flex flex-wrap gap-x-1">
              {records.map((record, index) => (
                <InlineItem key={record.id} active={editable} onEdit={() => onEdit(record)} faded={faded(record)}>
                  {record.title}{index < records.length - 1 ? ',' : ''}
                </InlineItem>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    );
  } else if (section.kind === 'languages') {
    body = (
      <p className="flex flex-wrap gap-x-5 gap-y-1">
        {shown.map((record) => (
          <InlineItem key={record.id} active={editable} onEdit={() => onEdit(record)} faded={faded(record)}>
            <span className="font-medium text-zinc-900">{record.title}</span>
            {record.values.level && <span className="text-zinc-500"> — {record.values.level}</span>}
          </InlineItem>
        ))}
      </p>
    );
  } else {
    body = (
      <ul className="space-y-0.5">
        {shown.map((record) => (
          <li key={record.id}>
            <InlineItem active={editable} onEdit={() => onEdit(record)} faded={faded(record)}>
              {record.values.evidenceUrl && !editable
                ? <a href={record.values.evidenceUrl} target="_blank" rel="noreferrer" className="underline decoration-zinc-300 underline-offset-2">{record.title}</a>
                : record.title}
            </InlineItem>
          </li>
        ))}
      </ul>
    );
  }
  return <>{shown.length > 0 && body}{editingEntry && renderEditor(editingEntry)}</>;
}

function TimelineEntry({ record, language }: { record: LifeRecord; language: CvLanguage }) {
  const range = formatCvRange(record, language);
  const org = [record.values.organization, record.values.location].filter(Boolean).join(', ');
  const bullets = highlightLines(record.values.impact);
  return (
    <div className="cv-entry">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-[14.5px] font-semibold text-zinc-950">
          {record.title || <span className="text-zinc-300">Untitled</span>}
          {(record.status === 'Draft' || record.status === 'Hidden') && <span className="cv-noprint ml-2 text-xxs font-normal uppercase tracking-wide text-zinc-400">{record.status}</span>}
        </h3>
        {range && <span className="shrink-0 text-[12.5px] tabular-nums text-zinc-500">{range}</span>}
      </div>
      {org && record.values.organization !== record.title && <p className="italic text-zinc-600">{org}</p>}
      {org && record.values.organization === record.title && record.values.location && <p className="italic text-zinc-600">{record.values.location}</p>}
      {bullets.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 marker:text-zinc-400">
          {bullets.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
      )}
      {record.values.evidenceUrl && (
        <a href={record.values.evidenceUrl} target="_blank" rel="noreferrer" className="mt-0.5 inline-block text-[12px] text-zinc-500 underline decoration-zinc-300 underline-offset-2">
          {prettyUrl(record.values.evidenceUrl)}
        </a>
      )}
    </div>
  );
}

/** A block that becomes a click-to-edit target in edit mode. */
function Editable({ active, onEdit, label, faded, children }: { active: boolean; onEdit: () => void; label: string; faded?: boolean; children: ReactNode }) {
  if (!active) return <>{children}</>;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={onEdit}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onEdit(); } }}
      className={cn('-mx-2 cursor-pointer rounded px-2 py-1 outline-none ring-sky-400/60 transition hover:bg-sky-50/70 hover:ring-1 focus-visible:ring-2', faded && 'opacity-45')}
    >
      {children}
    </div>
  );
}

function InlineItem({ active, onEdit, faded, children }: { active: boolean; onEdit: () => void; faded?: boolean; children: ReactNode }) {
  if (!active) return <span className={cn(faded && 'hidden')}>{children}</span>;
  return (
    <button type="button" onClick={onEdit} className={cn('rounded px-0.5 text-left hover:bg-sky-50 hover:ring-1 hover:ring-sky-400/60', faded && 'opacity-45')}>
      {children}
    </button>
  );
}

const DATE_HINT = 'YYYY or YYYY-MM';

function EntryEditor({ section, initial, onSave, onCancel, onDelete }: {
  section: CvSection; initial: LifeRecord; onSave: (record: LifeRecord) => void; onCancel: () => void; onDelete?: () => void;
}) {
  const [record, setRecord] = useState(initial);
  const value = (key: string) => record.values[key] ?? '';
  const setValue = (key: string, next: string) => setRecord({ ...record, values: { ...record.values, [key]: next } });
  const titleLabel = { Experience: 'Role', Education: 'Degree or programme', Certification: 'Certification', Volunteering: 'Role', Award: 'Award', Skill: 'Skill', Language: 'Language', 'CV document': 'Document name' }[section.category];

  return (
    <form
      className="cv-noprint my-2 space-y-3 rounded-md border border-border-strong bg-background p-3 font-sans text-sm text-foreground shadow-lg"
      onSubmit={(event) => { event.preventDefault(); onSave({ ...record, title: record.title.trim() }); }}
      onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={titleLabel} layout="stacked"><Input autoFocus value={record.title} onChange={(event) => setRecord({ ...record, title: event.target.value })} /></Field>
        {section.kind === 'timeline' && <Field label={section.category === 'Education' ? 'Institution' : 'Organization'} layout="stacked"><Input value={value('organization')} onChange={(event) => setValue('organization', event.target.value)} /></Field>}
        {section.kind === 'skills' && <Field label="Group" hint="e.g. Languages, Tools, Reverse engineering" layout="stacked"><Input value={value('organization')} onChange={(event) => setValue('organization', event.target.value)} /></Field>}
        {section.kind === 'languages' && <Field label="Level" hint="e.g. Native, C1, B2" layout="stacked"><Input value={value('level')} onChange={(event) => setValue('level', event.target.value)} /></Field>}
        {section.kind === 'documents' && <Field label="URL" layout="stacked"><Input type="url" value={value('evidenceUrl')} onChange={(event) => setValue('evidenceUrl', event.target.value)} /></Field>}
        {section.kind === 'timeline' && (
          <>
            <Field label="Location" layout="stacked"><Input value={value('location')} onChange={(event) => setValue('location', event.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="From" hint={DATE_HINT} layout="stacked"><Input value={value('startedOn')} placeholder="2024-03" onChange={(event) => setValue('startedOn', event.target.value.trim())} /></Field>
              <Field label="To" hint="Empty while current" layout="stacked"><Input value={value('endedOn')} placeholder="2025" onChange={(event) => setValue('endedOn', event.target.value.trim())} /></Field>
            </div>
          </>
        )}
        <Choice label="Status" layout="stacked" value={record.status} options={CV_STATUSES} onChange={(status) => setRecord({ ...record, status })} />
        {section.kind === 'timeline' && <Field label="Link" layout="stacked"><Input type="url" value={value('evidenceUrl')} onChange={(event) => setValue('evidenceUrl', event.target.value)} /></Field>}
      </div>
      {section.kind === 'timeline' && (
        <Field label="Highlights" hint="One bullet per line" layout="stacked">
          <Textarea rows={4} value={value('impact')} onChange={(event) => setValue('impact', event.target.value)} />
        </Field>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm"><Check className="mr-1.5 h-4 w-4" />Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}><X className="mr-1.5 h-4 w-4" />Cancel</Button>
        {onDelete && (
          <Button type="button" size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={onDelete}>
            <Trash2 className="mr-1.5 h-4 w-4" />Delete
          </Button>
        )}
      </div>
    </form>
  );
}

function HeaderEditor({ header, onSave, onCancel }: { header: CvHeader; onSave: (header: CvHeader) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(header);
  const input = (key: 'fullName' | 'headline' | 'email' | 'phone' | 'location' | 'website', label: string, extra?: { type?: string; placeholder?: string }) => (
    <Field label={label} layout="stacked"><Input {...extra} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></Field>
  );
  return (
    <form
      className="cv-noprint space-y-3 rounded-md border border-border-strong bg-background p-3 font-sans text-sm text-foreground shadow-lg"
      onSubmit={(event) => { event.preventDefault(); onSave(draft); }}
      onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {input('fullName', 'Full name')}
        {input('headline', 'Headline', { placeholder: 'e.g. Security researcher' })}
        {input('location', 'Location')}
        {input('email', 'Email', { type: 'email' })}
        {input('phone', 'Phone', { type: 'tel' })}
        {input('website', 'Website')}
      </div>
      <Field label="Summary" hint="A short profile paragraph under the header" layout="stacked">
        <Textarea rows={3} value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.showProfiles} onChange={(event) => setDraft({ ...draft, showProfiles: event.target.checked })} />
        Show active public profiles from Career → Profiles
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm"><Check className="mr-1.5 h-4 w-4" />Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}><X className="mr-1.5 h-4 w-4" />Cancel</Button>
      </div>
    </form>
  );
}

const withScheme = (url: string) => /^https?:\/\//i.test(url) ? url : `https://${url}`;
const prettyUrl = (url: string | undefined) => (url ?? '').replace(/^https?:\/\//i, '').replace(/^www\./, '').replace(/\/$/, '');
