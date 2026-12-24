import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Copy, LockKeyhole } from 'lucide-react';
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Label } from '@/ui';
import type { PluginStateClient } from '../../../services/pluginStateClient';
import { setSharedValue } from '../../../services/sharedSession';
import { usePlugins } from '../plugins/pluginsContext';
import { encryptOldEntries, JOURNAL_KEY, KEY_RECORD, KEY_SCHEMA, oldEntries, OPEN_JOURNAL, settled, storedKey, VAULT } from './journalVault';
import { useJournalKey } from './useJournal';
import { newVault, openWithPassphrase, openWithRecovery, SHORTEST_PASSPHRASE, withNewRecovery, withPassphrase, type VaultKey } from './vaultCrypto';

/** Away for this long, and the journal closes. */
const AWAY_MS = 15 * 60_000;
const said = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
interface Stores { vault: PluginStateClient; collections: PluginStateClient }
type Step = 'open' | 'recover' | 'manage' | { recovery: string; key: Uint8Array; first: boolean };

/** Fields that a password manager recognizes. They are here, in Modulo's page, because it fills in no field of a sandboxed frame. */
function Passphrases({ label, submit, fresh, busy, onSubmit, children }: { label: string; submit: string; fresh: boolean; busy: boolean; onSubmit: (passphrase: string) => void; children?: ReactNode }) {
  const id = useId();
  const [first, setFirst] = useState(''), [second, setSecond] = useState('');
  const differs = fresh && second !== '' && first !== second;
  const send = (event: FormEvent) => { event.preventDefault(); if (!fresh || first === second) onSubmit(first); };
  return <form className="space-y-3" onSubmit={send}>
    <input type="text" name="username" autoComplete="username" value="Modulo journal" readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
    <div className="grid gap-1.5"><Label htmlFor={id}>{label}</Label>
      <Input id={id} type="password" name="password" required minLength={fresh ? SHORTEST_PASSPHRASE : undefined} autoComplete={fresh ? 'new-password' : 'current-password'} value={first} onChange={(event) => setFirst(event.target.value)} /></div>
    {fresh && <div className="grid gap-1.5"><Label htmlFor={`${id}-2`}>The same once more</Label>
      <Input id={`${id}-2`} type="password" required autoComplete="new-password" aria-invalid={differs} value={second} onChange={(event) => setSecond(event.target.value)} /></div>}
    {differs && <p className="text-sm text-destructive">The two are not the same.</p>}
    {children}
    <Button type="submit" className="min-h-12" disabled={busy || !first || (fresh && first !== second)}>{busy ? 'Working…' : submit}</Button>
  </form>;
}

/** Opens, sets up and closes the encrypted journal. Mounted once, in Modulo's own page. */
export function JournalVaultDialog() {
  const plugins = usePlugins(), key = useJournalKey();
  const [shown, setShown] = useState(false), [step, setStep] = useState<Step>('open');
  const [stores, setStores] = useState<Stores>(), [stored, setStored] = useState<VaultKey | null>(), [old, setOld] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [written, setWritten] = useState(false);
  const [recovery, setRecovery] = useState('');
  const latest = useRef(plugins);
  latest.current = plugins;
  const recoveryField = useId();

  const act = useCallback(async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (cause) { setError(said(cause)); } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    const open = () => {
      setShown(true); setStep('open'); setStored(undefined); setRecovery(''); setWritten(false);
      void act(async () => {
        const vault = await latest.current.workspaceState(VAULT), collections = await latest.current.workspaceState('life-collections');
        setStores({ vault, collections });
        // Whether there is a key is for the server to say: a second key would shut out the entries of the first.
        if (!storedKey(vault)) { await vault.refreshAll(); await collections.refreshAll(); }
        setStored(storedKey(vault)); setOld(oldEntries(collections));
      });
    };
    window.addEventListener(OPEN_JOURNAL, open);
    return () => window.removeEventListener(OPEN_JOURNAL, open);
  }, [act]);
  // The key belongs to this account and this visit.
  useEffect(() => () => { setSharedValue(JOURNAL_KEY, undefined); }, [plugins.stateSessionKey]);
  useEffect(() => {
    if (!key) return;
    let left = 0;
    const seen = () => {
      if (document.visibilityState === 'hidden') left = Date.now();
      else if (left && Date.now() - left > AWAY_MS) setSharedValue(JOURNAL_KEY, undefined);
    };
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [key]);

  const save = async (next: VaultKey) => {
    await stores!.vault.set(KEY_RECORD, JSON.parse(JSON.stringify(next)) as never, KEY_SCHEMA, 1);
    await settled(stores!.vault);
    setStored(next);
  };
  const enter = async (opened: Uint8Array) => {
    // If old entries cannot be moved now, the journal opens all the same, and the dialog says why.
    try { await encryptOldEntries(stores!.vault, stores!.collections, opened); } finally { setSharedValue(JOURNAL_KEY, opened); }
  };
  const close = () => { setShown(false); setStep('open'); setRecovery(''); setError(''); };
  const shows = typeof step === 'object' ? 'recovery' : key ? 'manage' : stored ? step : stored === null ? 'setup' : 'loading';

  return <Dialog open={shown} onOpenChange={(open) => { if (!open && !busy) close(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><LockKeyhole className="size-4" />{shows === 'setup' ? 'Encrypt the journal' : shows === 'recovery' ? 'Keep the recovery key' : 'Journal'}</DialogTitle>
        <DialogDescription>{shows === 'setup' ? 'Entries are encrypted on this device. Nobody else can read them, not even your server, and nobody can reset the passphrase.'
          : shows === 'recovery' ? 'It opens the journal if the passphrase is lost. It is shown only now. Store it in your password manager and one copy somewhere else, on paper for example.'
            : shows === 'manage' ? 'The journal is open until you close it, sign out, or are away for 15 minutes.' : 'Enter the passphrase, or let your password manager do it.'}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {shows === 'loading' && !error && <p role="status" className="text-sm text-muted-foreground">Looking for the key…</p>}
      {shows === 'setup' && <Passphrases key="setup" label="New passphrase" submit="Encrypt the journal" fresh busy={busy} onSubmit={(passphrase) => void act(async () => {
        const made = await newVault(passphrase);
        await stores!.vault.refreshAll();
        if (storedKey(stores!.vault)) { setStored(storedKey(stores!.vault)); throw new Error('Another device has set up the journal in the meantime. Use its passphrase.'); }
        await stores!.vault.create(KEY_RECORD, JSON.parse(JSON.stringify(made.stored)) as never, KEY_SCHEMA, 1);
        await settled(stores!.vault);
        setStored(made.stored); setWritten(false); setStep({ recovery: made.recovery, key: made.key, first: true });
      })}>
        <p className="text-sm text-muted-foreground">At least {SHORTEST_PASSPHRASE} characters; one that your password manager makes up is best.{old > 0 && ` ${old} existing ${old === 1 ? 'entry' : 'entries'} will be encrypted, and the readable ${old === 1 ? 'copy' : 'copies'} deleted from the server. Backups made before that still contain them until you delete those backups.`}</p>
      </Passphrases>}
      {typeof step === 'object' && <div className="space-y-3">
        <code className="block select-all break-all rounded-md border border-border bg-muted p-3 text-sm" aria-label="Recovery key">{step.recovery}</code>
        <Button type="button" variant="outline" size="sm" onClick={() => void act(async () => { await navigator.clipboard.writeText(step.recovery); setNotice('Copied.'); })}><Copy />Copy</Button>
        <label className="flex min-h-12 items-center gap-2 text-sm"><Checkbox checked={written} onCheckedChange={(on) => setWritten(on === true)} />I have stored the recovery key.</label>
        <Button type="button" className="min-h-12" disabled={!written || busy} onClick={() => void act(async () => { await enter(step.key); if (step.first) close(); else setStep('open'); })}>{busy ? 'Encrypting…' : 'Go on'}</Button>
      </div>}
      {shows === 'open' && <Passphrases key="open" label="Passphrase" submit="Open the journal" fresh={false} busy={busy} onSubmit={(passphrase) => void act(async () => { await enter(await openWithPassphrase(stored!, passphrase)); close(); })}>
        <Button type="button" variant="link" size="sm" className="px-0" onClick={() => { setStep('recover'); setError(''); }}>I have lost the passphrase</Button>
      </Passphrases>}
      {shows === 'recover' && <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void act(async () => { await enter(openWithRecovery(stored!, recovery)); setRecovery(''); setNotice('Set a new passphrase now.'); }); }}>
        <div className="grid gap-1.5"><Label htmlFor={recoveryField}>Recovery key</Label>
          <Input id={recoveryField} autoComplete="off" spellCheck={false} value={recovery} onChange={(event) => setRecovery(event.target.value)} /></div>
        <Button type="submit" className="min-h-12" disabled={busy || !recovery.trim()}>Open the journal</Button>
      </form>}
      {shows === 'manage' && typeof step !== 'object' && stored && <div className="space-y-4">
        <Button type="button" className="min-h-12" onClick={() => { setSharedValue(JOURNAL_KEY, undefined); close(); }}><LockKeyhole />Close the journal</Button>
        <details><summary className="cursor-pointer text-sm font-medium">Change the passphrase</summary><div className="pt-3">
          <Passphrases key="change" label="New passphrase" submit="Change it" fresh busy={busy} onSubmit={(passphrase) => void act(async () => { await save(await withPassphrase(stored, key!, passphrase)); setNotice('The new passphrase is in force. The recovery key stays the same.'); })} /></div></details>
        <details><summary className="cursor-pointer text-sm font-medium">New recovery key</summary><div className="space-y-2 pt-3">
          <p className="text-sm text-muted-foreground">The one you have stops working.</p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void act(async () => { const made = withNewRecovery(stored, key!); await save(made.stored); setWritten(false); setStep({ recovery: made.recovery, key: key!, first: false }); })}>Make a new one</Button></div></details>
      </div>}
    </DialogContent>
  </Dialog>;
}
