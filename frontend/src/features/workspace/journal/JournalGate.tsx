import type { ReactNode } from 'react';
import { LockKeyhole } from 'lucide-react';
import { Button, EmptyState } from '@/ui';
import { closeJournal, openJournal, useJournalKey } from './useJournal';

/** Above the entries: closing, and what else the dialog offers. */
export const JournalBand = () => <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
  <LockKeyhole className="size-4" aria-hidden="true" /><span className="min-w-0 flex-1">Encrypted on this device. Search works here only.</span>
  <Button size="sm" variant="ghost" onClick={openJournal}>Passphrase…</Button><Button size="sm" variant="outline" onClick={closeJournal}>Close the journal</Button>
</div>;

/** Shows the journal only while it is open. */
export function JournalGate({ children }: { children: ReactNode }) {
  if (useJournalKey()) return children;
  return <EmptyState icon={<LockKeyhole className="size-5" />} title="The journal is closed" description="Its entries are encrypted on this device. The server cannot read them."
    action={<Button className="min-h-12" onClick={openJournal}>Open the journal</Button>} />;
}
