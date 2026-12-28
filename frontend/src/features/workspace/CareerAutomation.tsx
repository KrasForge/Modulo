import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Badge, Button, Input } from '@/ui';
import { cvGuidance } from './cvVariants';
import { useCvVariants } from './useCvVariants';
import { useLifeCollection } from './useLifeCollection';
import { authenticatedRequest } from '../../services/authenticatedRequest';

interface Permission { policyId: string; drivers: string[]; maxPerDay: number; expiresOn: string; state: 'waiting' | 'active' | 'expired' | 'revoked' | 'rejected'; usedToday: number }
interface State { available: boolean; permissions: Permission[]; drivers: string[] }

const SITES: Record<string, string> = {
  driver_greenhouse_v2: 'Greenhouse', driver_lever_v1: 'Lever', driver_ashby_v1: 'Ashby', driver_personio_workable_v1: 'Personio and Workable',
};
const MESSAGES: Record<string, string> = {
  InvalidCareerBundle: 'These are not the bundle and the receipt that Noesis made.',
  InvalidStandingPermission: 'Choose at least one site, 1 to 10 applications a day, and 1 to 90 days.',
  InvalidCvChoice: 'The CV that is chosen for this application cannot be used. Look at its settings.',
  VacancyIncomplete: 'Fill in the company, the role and the address of the posting (https) first.',
  ApplicationInPreparation: 'This application is being prepared already.',
  ApplicationAlreadySent: 'This application was sent already.',
  ApplicationNotFound: 'This application is not saved yet. Try again in a moment.',
  PraxisNotConfigured: 'Praxis is not connected.',
};

async function call(path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await authenticatedRequest(`/api/career${path}`, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = (answer as { code?: string }).code ?? '';
    throw new Error(MESSAGES[code] ?? `It did not work${code ? ` (${code})` : ''}.`);
  }
  return answer;
}

const readJson = async (file: File | null): Promise<unknown> => {
  if (!file) throw new Error('Choose both files.');
  try { return JSON.parse(await file.text()); } catch { throw new Error(`${file.name} is not a JSON file.`); }
};

/** An agent chooses what goes into the CV for this vacancy and fills in the form. The result waits in the inbox. */
export function PrepareApplication({ applicationId, hasText, cvId, onCv }: { applicationId: string; hasText: boolean; cvId?: string; onCv: (cvId: string | undefined) => void }) {
  const id = useId();
  const { variants } = useCvVariants();
  const [cv] = useLifeCollection('career-portfolio');
  const [projects] = useLifeCollection('career-projects');
  const chosen = variants.variants.find((one) => one.id === cvId);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean }>();
  const start = async () => {
    setBusy(true);
    setNote(undefined);
    try {
      await call('/runs/tailor', 'POST', { applicationId, ...(chosen ? { cv: cvGuidance(chosen, cv, projects) } : {}) });
      setNote({ text: 'Started. The CV, the letter and the filled in form come to your inbox. Nothing is sent before you sign.', bad: false });
    } catch (reason) {
      setNote({ text: reason instanceof Error ? reason.message : 'It did not work.', bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-1.5" aria-label="Prepare application">
      <label htmlFor={`${id}-cv`} className="block text-xs">CV to follow</label>
      <select id={`${id}-cv`} value={chosen?.id ?? ''} onChange={(event) => onCv(event.target.value || undefined)} className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs">
        <option value="">Choose from all records for this vacancy</option>
        {variants.variants.map((one) => <option key={one.id} value={one.id}>{one.name} ({one.language.toUpperCase()})</option>)}
      </select>
      <Button type="button" size="sm" disabled={busy} onClick={() => void start()}>Prepare application</Button>
      <p className="text-[11px] text-muted-foreground">
        Writes a CV and a letter for this vacancy from your dossier and fills in the form.
        {hasText ? '' : ' Without a saved posting text it reads the page at the address.'}
      </p>
      {note && <p role={note.bad ? 'alert' : 'status'} className="text-xs">{note.text}</p>}
    </section>
  );
}

/** Starts the browser for a finished application, and holds the permissions under which it may send without asking (ADR-0023). */
export function CareerAutomation() {
  const id = useId();
  const [state, setState] = useState<State>();
  const [bundle, setBundle] = useState<File | null>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [employer, setEmployer] = useState('');
  const [sites, setSites] = useState<string[]>([]);
  const [perDay, setPerDay] = useState('3');
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean }>();

  const load = useCallback(async () => setState(await call('/runs/state') as State), []);
  useEffect(() => { load().catch((reason: Error) => setNote({ text: reason.message, bad: true })); }, [load]);

  const act = async (work: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const text = await work();
      await load();
      setNote({ text, bad: false });
    } catch (reason) {
      setNote({ text: reason instanceof Error ? reason.message : 'It did not work.', bad: true });
    } finally {
      setBusy(false);
    }
  };
  const start = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      await call('/runs', 'POST', { bundle: await readJson(bundle), receipt: await readJson(receipt), employer: employer.trim() || null });
      return 'Started. The application comes to your inbox when the form is filled in. Nothing is sent before you sign.';
    });
  };
  const ask = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      await call('/standing-permissions', 'POST', { drivers: sites, maxPerDay: Number(perDay), days: Number(days) });
      return 'The permission waits in your inbox. It holds once you sign it there.';
    });
  };

  return (
    <div>
      {note && <p role={note.bad ? 'alert' : 'status'} className="mt-2 text-sm">{note.text}</p>}
      {state && !state.available && <p className="mt-2 text-sm">Praxis is not connected, so nothing can be started here.</p>}
      <div className="mt-3 grid gap-6 lg:grid-cols-2">
        <form onSubmit={start} className="space-y-2">
          <h3 className="text-sm font-semibold">Fill in a form</h3>
          <label htmlFor={`${id}-bundle`} className="block text-sm">Bundle (JSON)</label>
          <input id={`${id}-bundle`} type="file" accept=".json,application/json" className="block text-sm" onChange={(event) => setBundle(event.target.files?.[0] ?? null)} />
          <label htmlFor={`${id}-receipt`} className="block text-sm">Receipt of the grounding check (JSON)</label>
          <input id={`${id}-receipt`} type="file" accept=".json,application/json" className="block text-sm" onChange={(event) => setReceipt(event.target.files?.[0] ?? null)} />
          <label htmlFor={`${id}-employer`} className="block text-sm">Employer</label>
          <Input id={`${id}-employer`} value={employer} maxLength={300} onChange={(event) => setEmployer(event.target.value)} />
          <Button type="submit" disabled={busy || !state?.available || !bundle || !receipt}>Fill in the form</Button>
        </form>
        <div className="space-y-2">
          <form onSubmit={ask} className="space-y-2">
            <h3 className="text-sm font-semibold">Send without asking</h3>
            <p className="text-sm text-muted-foreground">Only on the sites you choose, only forms with one page, and never with an open question.</p>
            <fieldset>
              <legend className="text-sm">Sites</legend>
              {(state?.drivers ?? []).map((driver) => (
                <label key={driver} className="mr-4 inline-flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={sites.includes(driver)} onChange={(event) => setSites((now) => event.target.checked ? [...now, driver] : now.filter((one) => one !== driver))} />
                  {SITES[driver] ?? driver}
                </label>
              ))}
            </fieldset>
            <div className="flex gap-3">
              <div><label htmlFor={`${id}-day`} className="block text-sm">At most per day</label>
                <Input id={`${id}-day`} type="number" min={1} max={10} value={perDay} onChange={(event) => setPerDay(event.target.value)} /></div>
              <div><label htmlFor={`${id}-days`} className="block text-sm">For how many days</label>
                <Input id={`${id}-days`} type="number" min={1} max={90} value={days} onChange={(event) => setDays(event.target.value)} /></div>
            </div>
            <Button type="submit" variant="outline" disabled={busy || sites.length === 0}>Ask for my signature</Button>
          </form>
          <ul className="divide-y divide-border text-sm">{(state?.permissions ?? []).map((one) => (
            <li key={one.policyId} className="flex flex-wrap items-center gap-2 py-2">
              <Badge variant="outline">{one.state}</Badge>
              <span>{one.drivers.map((driver) => SITES[driver] ?? driver).join(', ')} · {one.usedToday} of {one.maxPerDay} today · until {one.expiresOn.slice(0, 10)}</span>
              {(one.state === 'active' || one.state === 'waiting') && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
                  await call(`/standing-permissions/${encodeURIComponent(one.policyId)}`, 'DELETE');
                  return 'The permission has ended.';
                })}>End now</Button>
              )}
            </li>
          ))}</ul>
        </div>
      </div>
    </div>
  );
}
