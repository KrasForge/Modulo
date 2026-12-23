import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui';
import { inProgress, type FocusContexts } from './focusContexts';

/** Asked before something new begins above the limit. Parking one is the way on; nothing starts without it. */
export function ParkFirst({ what, state, onPark, onCancel }: { what: string; state: FocusContexts; onPark: (slot: number) => void; onCancel: () => void }) {
  const working = inProgress(state);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="gap-3">
        <DialogTitle>Park something first</DialogTitle>
        <DialogDescription>{working.length} of {state.limit ?? working.length} are in progress. Park one to begin: {what}</DialogDescription>
        <ul className="space-y-2">{working.map((one) => <li key={one.slot}>
          <Button className="min-h-14 w-full justify-start gap-3 text-left" variant="secondary" onClick={() => onPark(one.slot)}>
            <span className="font-mono text-lg">{one.slot}</span><span className="min-w-0 truncate">Park {one.name || 'Untitled'}</span>
          </Button>
        </li>)}</ul>
        <Button className="min-h-12" variant="ghost" onClick={onCancel}>Begin nothing</Button>
      </DialogContent>
    </Dialog>
  );
}
