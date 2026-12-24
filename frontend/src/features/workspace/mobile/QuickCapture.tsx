import { Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, useToast } from '@/ui';
import { CaptureForm } from '../inbox/CaptureForm';

/** Captures something without leaving the screen it occurred on. */
export function QuickCapture({ open, onOpenChange, onOpenInbox }: { open: boolean; onOpenChange: (open: boolean) => void; onOpenInbox: () => void }) {
  const { toast } = useToast();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[85%] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Capture</SheetTitle>
          <SheetDescription>It goes to your inbox, also without a connection.</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-4">
          <CaptureForm onCaptured={(title) => { onOpenChange(false); toast({ title: 'Captured', description: title }); }} />
          <Button variant="ghost" className="mt-3 w-full" onClick={() => { onOpenChange(false); onOpenInbox(); }}>Open the inbox</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
