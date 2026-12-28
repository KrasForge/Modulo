import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { inboxCards, InboxCardError, KIND_LABELS, offeredOutcomes, type CardOutcome, type InboxCard } from './inboxCards';
import { loadFormFields, loadPage, loadPreviewFile, parseJobApplicationPreview, type Claim, type FormField, type PreviewFile } from './jobApplicationPreview';

const field =
  'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
const heading = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';

const TABS: { id: PreviewFile; label: string }[] = [
  { id: 'cv', label: 'CV' },
  { id: 'cover-letter', label: 'Cover letter' },
  { id: 'form-fields', label: 'Form' },
  { id: 'screenshot', label: 'Screenshot' },
];

interface Props {
  card: InboxCard;
  outcomes: CardOutcome[];
  about?: ReactNode;
  onDecided: (text: string, conflict?: boolean) => void;
}

/** One staged job application (ADR-0023): both documents, where each statement comes from, the form, and the signature that lets it go. */
export function JobApplicationPreviewCard({ card, outcomes, about, onDecided }: Props) {
  const preview = useMemo(() => parseJobApplicationPreview(card), [card]);
  const [tab, setTab] = useState<PreviewFile>('cv');
  const [seen, setSeen] = useState<PreviewFile[]>([]);
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rationaleId = `job-application-${card.id}`;
  const unseen = TABS.filter(({ id }) => !seen.includes(id));

  async function decide(outcome: CardOutcome) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const receipt = await inboxCards.resolve(card, outcome, rationale.trim() || (outcome === 'APPROVED' ? 'Reviewed the documents and the form.' : 'Not sent.'));
      const { delivery } = receipt;
      const signed = `${card.title}: signed (receipt ${receipt.id}).`;
      if (outcome !== 'APPROVED') onDecided(`${card.title}: rejected. Nothing is sent.`);
      else if (delivery?.state === 'REFUSED') onDecided(`${signed} Praxis refused to send it, so the card is open again: ${delivery.error}`, true);
      else if (delivery?.state === 'DELIVERED') onDecided(`${signed} It is being sent now, if the form is still the same.`);
      else onDecided(`${signed} Praxis could not be reached yet; Modulo keeps trying for as long as the signature holds (72 hours).`);
    } catch (e) {
      if (e instanceof InboxCardError && e.status === 409) onDecided(`${card.title}: ${e.message}`, true);
      else setError(e instanceof Error ? e.message : 'The decision could not be recorded.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="py-4" data-testid="job-application-preview-card">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{KIND_LABELS[card.kind] ?? card.kind}</p>
      <p className="mt-1 font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 text-sm">{card.summary}</p>}
      {about}
      {!preview ? <p role="alert" className="mt-2 text-sm">This application cannot be read, so it cannot be signed here.</p> : <>
        <p className="mt-1 text-sm text-muted-foreground">
          {preview.applyUrl && <a className="break-all underline" href={preview.applyUrl} target="_blank" rel="noreferrer noopener">{preview.applyUrl}</a>}
          {` · ${preview.driver} · ${preview.steps} ${preview.steps === 1 ? 'step' : 'steps'}`}
        </p>
        {preview.openQuestions.length > 0 && (
          <div role="note" className="mt-2 rounded border border-border p-3 text-sm">
            <h3 className={heading}>Needs your answer</h3>
            <ul className="mt-1 list-disc pl-5">{preview.openQuestions.map((question) => <li key={question}>{question}</li>)}</ul>
          </div>
        )}
        <div role="tablist" aria-label="Parts of the application" className="mt-3 flex flex-wrap gap-2">
          {TABS.map(({ id, label }) => (
            <button key={id} type="button" role="tab" id={`${rationaleId}-tab-${id}`} aria-selected={tab === id} aria-controls={`${rationaleId}-panel`}
              className={`${field} ${tab === id ? 'border-primary font-medium' : ''}`} onClick={() => setTab(id)}>
              {label}{seen.includes(id) ? ' ✓' : ''}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`${rationaleId}-panel`} aria-labelledby={`${rationaleId}-tab-${tab}`} className="mt-3 grid gap-3 lg:grid-cols-2">
          <FilePane key={tab} card={card} name={tab} fields={preview.fields} onSeen={() => setSeen((known) => known.includes(tab) ? known : [...known, tab])} />
          {(tab === 'cv' || tab === 'cover-letter') && <Sources claims={preview.claims.filter((claim) => claim.where === tab)} />}
        </div>
      </>}
      <label htmlFor={rationaleId} className="mt-3 block text-sm">Reason (optional)</label>
      <textarea id={rationaleId} className={`${field} mt-1 w-full max-w-2xl`} rows={2} maxLength={2000} value={rationale} onChange={(event) => setRationale(event.target.value)} />
      {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {offeredOutcomes(card, outcomes.length ? outcomes : ['APPROVED', 'REJECTED']).map((outcome) => (
          <button key={outcome} type="button" className={field} disabled={busy || (outcome === 'APPROVED' && (!preview || !preview.locked || unseen.length > 0))} onClick={() => void decide(outcome)}>
            {outcome === 'APPROVED' ? 'Sign and allow sending' : outcome === 'REJECTED' ? 'Reject' : outcome}
          </button>
        ))}
        {preview && preview.openQuestions.length === 0 && unseen.length > 0 && <span className="text-sm text-muted-foreground">To sign, first open: {unseen.map(({ label }) => label).join(', ')}</span>}
      </div>
    </li>
  );
}

type PaneProps = { card: InboxCard; name: PreviewFile; fields?: FormField[]; onSeen: () => void };

const FilePane = (props: PaneProps) => props.name === 'cv' || props.name === 'cover-letter' ? <DocumentPane {...props} name={props.name} /> : <DataPane {...props} />;

/** The pages as pictures, drawn by the server from the very file that is signed. It counts as seen with its last page. */
function DocumentPane({ card, name, onSeen }: PaneProps & { name: 'cv' | 'cover-letter' }) {
  const [pages, setPages] = useState<string[]>([]);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const title = name === 'cv' ? 'CV' : 'Cover letter';
  useEffect(() => {
    const stop = new AbortController();
    const made: string[] = [];
    void (async () => {
      for (let number = 1, of = 1; number <= of; number++) {
        const page = await loadPage(card, name, number, stop.signal);
        if (stop.signal.aborted) return;
        of = page.of;
        made.push(URL.createObjectURL(page.image));
        setPages([...made]);
      }
      setComplete(true);
      onSeen();
    })().catch((reason) => { if (!stop.signal.aborted) setError(reason instanceof Error ? reason.message : 'The file could not be loaded.'); });
    return () => { stop.abort(); made.forEach((url) => URL.revokeObjectURL(url)); };
  }, [card, name]); // eslint-disable-line react-hooks/exhaustive-deps

  async function download() {
    try {
      const url = URL.createObjectURL(await loadPreviewFile(card, name));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${name}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The file could not be loaded.');
    }
  }

  return (
    <div>
      {error && <p role="alert" className="text-sm">{error}</p>}
      <div role="group" aria-label={title} tabIndex={0} className="max-h-[70vh] space-y-2 overflow-auto">
        {pages.map((url, n) => <img key={url} src={url} alt={`${title}, page ${n + 1}`} className="w-full rounded border border-border" />)}
      </div>
      {!complete && !error && <p role="status">Loading…</p>}
      {complete && <button type="button" className={`${field} mt-2`} onClick={() => void download()}>Download the PDF</button>}
    </div>
  );
}

function DataPane({ card, name, fields, onSeen }: PaneProps) {
  const [url, setUrl] = useState('');
  const [table, setTable] = useState<FormField[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const stop = new AbortController();
    let made = '';
    const show = name === 'form-fields'
      ? loadFormFields(card, stop.signal).then((read) => () => setTable(read))
      : loadPreviewFile(card, name, stop.signal).then((file) => () => { made = URL.createObjectURL(file); setUrl(made); });
    void show.then((apply) => {
      if (stop.signal.aborted) return;
      apply();
      onSeen();
    }).catch((reason) => { if (!stop.signal.aborted) setError(reason instanceof Error ? reason.message : 'The file could not be loaded.'); });
    return () => { stop.abort(); if (made) URL.revokeObjectURL(made); };
  }, [card, name]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p role="alert" className="text-sm">{error}</p>;
  if (name === 'form-fields') {
    const rows = table ?? fields;
    if (!rows) return <p role="status">Loading…</p>;
    return (
      <div className="overflow-x-auto lg:col-span-2">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">What was filled into the form</caption>
          <thead><tr>{['Question', 'Answer', 'Source'].map((title) => <th key={title} scope="col" className={`${heading} py-1 pr-3`}>{title}</th>)}</tr></thead>
          <tbody>{rows.map((row, n) => (
            <tr key={`${row.label}-${n}`} className="border-t border-border align-top">
              <th scope="row" className="py-1 pr-3 font-normal">{row.question || row.label}{row.required ? ' *' : ''}</th>
              <td className="whitespace-pre-wrap break-words py-1 pr-3">{row.value || '—'}</td>
              <td className="py-1 font-mono text-xs">{row.source || '—'}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">Personal data appears by name only. The browser puts in the values.</p>
      </div>
    );
  }
  if (!url) return <p role="status">Loading…</p>;
  return <img src={url} alt="The filled form before sending" className="max-w-full rounded border border-border lg:col-span-2" />;
}

function Sources({ claims }: { claims: Claim[] }) {
  return (
    <section aria-label="Where each statement comes from">
      <h3 className={heading}>Where each statement comes from</h3>
      {claims.length === 0 ? <p className="mt-1 text-sm">No list of sources came with this application.</p> : (
        <ul className="mt-1 divide-y divide-border text-sm">{claims.map((claim) => (
          <li key={claim.id} className="py-2">
            <p>{claim.text}</p>
            {claim.noteId && <p className="text-xs text-muted-foreground">Note {claim.noteId}</p>}
            {claim.evidence.map((span) => (
              <p key={`${span.document}-${span.from}`} className="font-mono text-xs text-muted-foreground" title={span.document}>{span.kb} · {span.document.slice(0, 12)} · bytes {span.from}–{span.to}</p>
            ))}
          </li>
        ))}</ul>
      )}
    </section>
  );
}
