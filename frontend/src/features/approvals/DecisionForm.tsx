import { useState } from 'react';

const field = 'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

/** Two answers and the reason that both of them need. */
export function DecisionForm({ id, accept, reject, decide }: { id: string; accept: string; reject: string; decide: (accepted: boolean, reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reasonId = `reason-${id}`;
  async function answer(accepted: boolean) {
    if (busy || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      await decide(accepted, reason.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to record the decision.');
    } finally { setBusy(false); }
  }
  return <>
    {error && <p role="alert" className="my-2">{error}</p>}
    <label htmlFor={reasonId} className="mt-2 block text-sm">Reason (required)</label>
    <textarea id={reasonId} className={`${field} min-h-16 w-full max-w-xl`} value={reason} maxLength={2000} disabled={busy} onChange={e => setReason(e.target.value)} />
    <div className="mt-2 flex gap-2">
      <button className={field} disabled={busy || !reason.trim()} onClick={() => void answer(true)}>{accept}</button>
      <button className={field} disabled={busy || !reason.trim()} onClick={() => void answer(false)}>{reject}</button>
    </div>
  </>;
}
