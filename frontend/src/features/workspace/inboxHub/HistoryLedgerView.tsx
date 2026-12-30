import { useState } from 'react';
import { Archive, CheckCircle2, RotateCcw } from 'lucide-react';
import { Button, cn } from '@/ui';
import {
  formatRelativeTime,
  type BoundaryItem,
  type CustodyEnclave,
  type LedgerVerifyResult,
} from './inboxHubModel';
import type { DecidedHistoryEntry } from './useSystemDecisions';
import { DecisionLedgerView } from './DecisionLedgerView';

export interface HistoryLedgerViewProps {
  activeEnclave: CustodyEnclave;
  completedItems: BoundaryItem[];
  recentDecisions: DecidedHistoryEntry[];
  verification: LedgerVerifyResult | null;
  searchQuery?: string;
  onRestoreItem: (item: BoundaryItem) => Promise<void> | void;
  onReverifyLedger: () => Promise<void> | void;
  initialTab?: 'completed' | 'ledger';
}

export function HistoryLedgerView({
  activeEnclave,
  completedItems,
  recentDecisions,
  verification,
  searchQuery = '',
  onRestoreItem,
  onReverifyLedger,
  initialTab = 'completed',
}: HistoryLedgerViewProps) {
  const [tab, setTab] = useState<'completed' | 'ledger'>(initialTab);
  const q = searchQuery.trim().toLowerCase();

  const filteredCompleted = completedItems.filter(
    (item) =>
      !q ||
      item.title.toLowerCase().includes(q) ||
      item.summaryPreview.toLowerCase().includes(q),
  );
  const filteredDecisions = recentDecisions.filter(
    (entry) => !q || entry.text.toLowerCase().includes(q),
  );

  return (
    <div data-testid="history-ledger-view" className="mx-auto w-full max-w-4xl space-y-4 p-5">
      <div role="tablist" aria-label="History sections" className="flex items-center gap-4 border-b border-border">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'completed'}
          onClick={() => setTab('completed')}
          className={cn(
            'border-b-2 pb-2 text-xs font-medium transition-colors',
            tab === 'completed'
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          Completed ({filteredCompleted.length + filteredDecisions.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ledger'}
          onClick={() => setTab('ledger')}
          className={cn(
            'border-b-2 pb-2 text-xs font-medium transition-colors',
            tab === 'ledger'
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          Decision Ledger ({verification?.totalEntries ?? 0})
        </button>
      </div>

      {tab === 'completed' ? (
        <div className="space-y-4">
          {filteredDecisions.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">Recent decisions</h3>
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {filteredDecisions.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <CheckCircle2
                        className={cn(
                          'size-3.5 shrink-0',
                          entry.conflict ? 'text-warning' : 'text-success',
                        )}
                      />
                      <span className="truncate text-foreground">{entry.text}</span>
                    </div>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatRelativeTime(entry.at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {filteredCompleted.length === 0 && filteredDecisions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-12 text-center">
              <Archive className="mx-auto size-5 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium text-foreground">No completed items yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Routed captures, archived items, and signed decisions appear here.
              </p>
            </div>
          ) : (
            filteredCompleted.length > 0 && (
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {filteredCompleted.map((item) => (
                  <div
                    key={item.itemId}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {item.title}
                        </span>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] capitalize text-muted-foreground">
                          {item.status.replace('_', ' ')}
                        </span>
                      </div>
                      {item.summaryPreview && (
                        <p className="mt-0.5 line-clamp-1 text-muted-foreground">
                          {item.summaryPreview}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                    {item.status === 'archived' && !item.localCaptureId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => void onRestoreItem(item)}
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="size-3" />
                        Restore
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      ) : (
        <DecisionLedgerView
          activeEnclave={activeEnclave}
          verification={verification}
          onReverify={onReverifyLedger}
        />
      )}
    </div>
  );
}
