import { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';
import { Button } from '@/ui';

/** The 15-minute limit for the daily scan. It ticks on its own, so the story list does not render every second. */
export function ScanTimer({ day, deadline, disabled, onStart }: { day: string; deadline: number; disabled: boolean; onStart: (day: string, deadline: number) => void }) {
  const [now, setNow] = useState(Date.now());
  const today = new Date(now).toLocaleDateString('en-CA');
  const end = day === today ? deadline : 0;
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const remaining = Math.max(0, Math.ceil((end - now) / 1000));
  if (remaining > 0) return <span role="timer" className="flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-sm tabular-nums"><Timer className="size-3.5" aria-hidden="true" />{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>;
  return <>
    {end > 0 && <span role="timer" className="text-xs text-muted-foreground">Time is up. Finish this story and stop.</span>}
    <Button size="sm" variant="outline" disabled={disabled} onClick={() => { const start = Date.now(); setNow(start); onStart(new Date(start).toLocaleDateString('en-CA'), start + 15 * 60 * 1000); }}><Timer />{end > 0 ? '15 more minutes' : 'Start 15 minutes'}</Button>
  </>;
}
