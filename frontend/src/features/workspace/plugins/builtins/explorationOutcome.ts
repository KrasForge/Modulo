import type { Outcome } from './explorationTrail';

/** One colour per outcome, shared by the History filters, list and map. */
export const OUTCOME_COLOR: Record<Outcome, string> = {
  research: 'hsl(var(--primary))', decision: 'hsl(var(--info))', bookmarked: 'hsl(var(--success))',
  saved: 'hsl(var(--warning))', visited: 'hsl(var(--muted-foreground))', 'dead-end': 'hsl(var(--destructive))',
};
