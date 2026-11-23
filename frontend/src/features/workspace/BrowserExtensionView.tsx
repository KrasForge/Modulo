// Knowledge → Maintenance → Browser extension: connect Modulo capture, see and revoke connected browsers.
import { useEffect, useState } from 'react';
import { Check, Copy, Download, Loader2, Plug, ShieldOff } from 'lucide-react';
import { Button, Textarea } from '@/ui';
import { ToolEmpty, ToolPage } from './workspaceTools/ToolPage';
import { PAIRING_DAYS, createPairing, listPairings, revokePairing, type Workload } from './browserPairing';

export function BrowserExtensionView() {
  const [pairings, setPairings] = useState<Workload[]>([]);
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => listPairings().then(setPairings).catch((cause) => setError(String(cause)));
  useEffect(() => { void load(); }, []);
  const active = pairings.filter((item) => !item.revoked && Date.parse(item.expiresAt) > Date.now());

  const connect = async () => {
    setBusy(true); setError(''); setCopied(false);
    try { const pairing = await createPairing(); setCode(pairing.code); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const copy = async () => { await navigator.clipboard.writeText(code); setCopied(true); };

  return <ToolPage title="Browser extension" icon={Plug} description="Modulo capture: flag pages for Exploration, add them to a running trail, or send them to Deep Research and Problem-Solving from your browser"
    notice={error ? <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : undefined}
    actions={<Button size="sm" variant="outline" asChild><a href="/downloads/modulo-capture.zip" download><Download />Download extension</a></Button>}>
    <section className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm">
      <h2 className="font-semibold">Connect a browser</h2>
      <ol className="list-inside list-decimal space-y-1 text-muted-foreground">
        <li>Download the extension and unpack it. In Firefox open <code>about:debugging</code> → This Firefox → Load Temporary Add-on (pick <code>manifest.json</code>); in Chromium open the extensions page, turn on developer mode and “Load unpacked”.</li>
        <li>Create a pairing code below and paste it into the extension’s popup.</li>
      </ol>
      <Button size="sm" disabled={busy} onClick={() => void connect()}>{busy ? <Loader2 className="animate-spin" /> : <Plug />}Create pairing code</Button>
      {code && <div className="space-y-2">
        <Textarea readOnly rows={3} value={code} className="font-mono text-xs" onFocus={(event) => event.currentTarget.select()} aria-label="Pairing code" />
        <div className="flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy code'}</Button>
          <span className="text-xs text-muted-foreground">Shown once. It only lets the extension add and read Knowledge flow items, for {PAIRING_DAYS} days.</span></div>
      </div>}
    </section>
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">Connected browsers</h2>
      {active.length === 0 ? <ToolEmpty icon={Plug} title="No browser connected">Create a pairing code to connect one.</ToolEmpty> : (
        <ul className="divide-y divide-border rounded-lg border border-border">{active.map((item) => <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">Browser connection <span className="font-mono text-xs text-muted-foreground">{item.id.slice(0, 10)}</span></span>
          <span className="text-xs text-muted-foreground">until {new Date(item.expiresAt).toLocaleDateString()}</span>
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void revokePairing(item.id).then(load).catch((cause) => setError(String(cause)))}><ShieldOff />Revoke</Button>
        </li>)}</ul>
      )}
    </section>
  </ToolPage>;
}
