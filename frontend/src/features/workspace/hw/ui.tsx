import { AlertTriangle, CheckCircle2, CircleDashed, XCircle } from 'lucide-react';
import { cn } from '@/ui';

const STATES = {
  pass: { icon: CheckCircle2, tone: 'text-success', text: 'Passed' }, fail: { icon: XCircle, tone: 'text-destructive', text: 'Failed' },
  warn: { icon: AlertTriangle, tone: 'text-warning', text: 'Warnings' }, open: { icon: CircleDashed, tone: 'text-muted-foreground', text: 'Open' }, none: { icon: CircleDashed, tone: 'text-muted-foreground', text: 'No verdict' },
} as const;

/** A verdict as an icon with a word, never as a colour alone. */
export function Verdict({ state, text, hideText, className }: { state: keyof typeof STATES; text?: string; hideText?: boolean; className?: string }) {
  const { icon: Icon, tone, text: usual } = STATES[state];
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap text-xs', className)} title={hideText ? text ?? usual : undefined}><Icon className={cn('size-3.5 shrink-0', tone)} aria-hidden="true" /><span className={hideText ? 'sr-only' : undefined}>{text ?? usual}</span></span>;
}

export function Digest({ sha256 }: { sha256: string }) {
  return <code className="text-xxs text-muted-foreground" title={sha256}>sha256 {sha256.slice(0, 12)}</code>;
}
