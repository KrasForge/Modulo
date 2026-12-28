import { useMemo, useState } from 'react';
import {
  BellOff,
  Filter,
  Lock,
  Plus,
  Route,
  Search,
  ShieldAlert,
  Trash2,
  Webhook,
} from 'lucide-react';
import { Badge, Button, Input, Switch, cn } from '@/ui';
import {
  ENCLAVE_LIST,
  enclaveMetaFor,
  newInboxId,
  type CustodyEnclave,
  type RoutingQuietRule,
} from './inboxHubModel';

export interface RoutingQuietRulesViewProps {
  activeEnclave: CustodyEnclave;
  quietMode: boolean;
  quietBufferedCount: number;
  rules: RoutingQuietRule[];
  onAddRule: (rule: RoutingQuietRule) => void;
  onUpdateRule: (id: string, patch: Partial<RoutingQuietRule>) => void;
  onDeleteRule: (id: string) => void;
  onToggleQuietMode?: (enabled: boolean) => void;
}

type RuleCategory = RoutingQuietRule['category'];
type CategoryFilter = 'all' | RuleCategory;

interface CategoryMeta {
  label: string;
  plugin: string;
  icon: typeof Route;
  patternLabel: string;
  patternPlaceholder: string;
  defaultAction: string;
  description: string;
}

const CATEGORY_META: Record<RuleCategory, CategoryMeta> = {
  nats_router: {
    label: 'NATS Router',
    plugin: '#087',
    icon: Route,
    patternLabel: 'NATS Subject Pattern',
    patternPlaceholder: 'e.g. modulo.inbox.oikos.rollout.>',
    defaultAction: 'route_to_triage',
    description: 'Routes NATS v2.15.4 event subjects into enclave boundary queues.',
  },
  webhook_ingress: {
    label: 'Webhook Ingress',
    plugin: '#091',
    icon: Webhook,
    patternLabel: 'Endpoint / HMAC Source',
    patternPlaceholder: 'e.g. /ingress/github-advisory (HMAC-SHA256)',
    defaultAction: 'stage_raw_capture',
    description: 'Verifies signed inbound webhooks before landing in Captures & Drops.',
  },
  quiet_digest: {
    label: 'Quiet Digest',
    plugin: '#095',
    icon: BellOff,
    patternLabel: 'Schedule / Focus Condition',
    patternPlaceholder: 'e.g. deep_work_quiet | 21:00-08:00 UTC',
    defaultAction: 'buffer_until_focus_end',
    description: 'Buffers non-critical engineering & client notifications during Focus / Off-Hours.',
  },
  bloom_token: {
    label: 'Airgap Bloom Token',
    plugin: '#073',
    icon: ShieldAlert,
    patternLabel: 'Sensitive Airgap Token (min 4 chars)',
    patternPlaceholder: 'e.g. CANARY_CLIENT_CODENAME',
    defaultAction: 'block_outbound_airlock (#052)',
    description: 'Feeds directly into #052 Outbound OPSEC Airlock pre-flight leak checks.',
  },
};

export function RoutingQuietRulesView({
  activeEnclave,
  quietMode,
  quietBufferedCount,
  rules,
  onAddRule,
  onUpdateRule,
  onDeleteRule,
  onToggleQuietMode,
}: RoutingQuietRulesViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [enclaveOnly, setEnclaveOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline + Add Rule / Bloom Token composer
  const [category, setCategory] = useState<RuleCategory>('bloom_token');
  const [name, setName] = useState('');
  const [pattern, setPattern] = useState('');
  const [action, setAction] = useState(CATEGORY_META.bloom_token.defaultAction);
  const [enclave, setEnclave] = useState<CustodyEnclave>(activeEnclave);

  const activeBloomRules = useMemo(
    () => rules.filter((r) => r.category === 'bloom_token' && r.enabled),
    [rules],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<RuleCategory, number> = {
      nats_router: 0,
      webhook_ingress: 0,
      quiet_digest: 0,
      bloom_token: 0,
    };
    for (const r of rules) {
      counts[r.category] += 1;
    }
    return counts;
  }, [rules]);

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rules.filter((r) => {
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (enclaveOnly && r.enclave !== activeEnclave) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.pattern.toLowerCase().includes(q) ||
        r.action.toLowerCase().includes(q) ||
        enclaveMetaFor(r.enclave).label.toLowerCase().includes(q)
      );
    });
  }, [rules, categoryFilter, enclaveOnly, activeEnclave, searchQuery]);

  const handleCategoryChange = (next: RuleCategory) => {
    setCategory(next);
    setAction(CATEGORY_META[next].defaultAction);
  };

  const handleAddRule = () => {
    if (!name.trim() || !pattern.trim()) return;
    if (category === 'bloom_token' && pattern.trim().length < 4) return;
    onAddRule({
      id: newInboxId('rule'),
      category,
      name: name.trim(),
      pattern: pattern.trim(),
      action: action.trim() || CATEGORY_META[category].defaultAction,
      enabled: true,
      enclave,
    });
    setName('');
    setPattern('');
  };

  const selectedMeta = CATEGORY_META[category];

  return (
    <div
      data-testid="inbox-routing-rules"
      className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-background p-5"
    >
      <div className="mx-auto w-full max-w-5xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Filter className="size-4 text-primary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-foreground">Routing &amp; Quiet Rules</h2>
              <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                #087 · #091 · #095 · #073
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Manage NATS subject routers, signed webhook ingress, Quiet Digest buffering, and #073 airgap Bloom
              filter tokens.
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface/50 px-3 py-1.5">
            <BellOff className={cn('size-3.5', quietMode ? 'text-primary' : 'text-muted-foreground')} />
            <span className="text-xs text-foreground">
              Quiet Digest (#095):{' '}
              <strong className="font-mono">{quietMode ? 'ACTIVE' : 'OFF'}</strong>
            </span>
            <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
              {quietBufferedCount} buffered
            </span>
            {onToggleQuietMode && (
              <Switch
                checked={quietMode}
                onCheckedChange={onToggleQuietMode}
                aria-label="Toggle Quiet Digest mode"
              />
            )}
          </div>
        </div>

        {/* Highlighted #073 Airgap Bloom Filter -> #052 Outbound OPSEC Airlock Bridge */}
        <div
          data-testid="bloom-filter-airlock-banner"
          className="rounded-lg border border-warning/35 bg-warning/10 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-foreground">
                  #073 Airgap Bloom Filter &rarr; #052 Outbound OPSEC Airlock Pre-Flight
                </p>
                <p className="text-[11px] text-subtle-foreground">
                  Every enabled <span className="font-mono">#073 bloom_token</span> below is scanned live during{' '}
                  <span className="font-mono">#052 outbound_comms_gate</span> pre-flight. Any match locks{' '}
                  <span className="font-mono">[s] Sign &amp; Release</span> disabled.
                </p>
              </div>
            </div>
            <Badge
              variant="outline"
              className="border-warning/40 bg-background/60 font-mono text-[10px] text-warning"
            >
              {activeBloomRules.length} active Bloom token{activeBloomRules.length === 1 ? '' : 's'} armed
            </Badge>
          </div>

          {activeBloomRules.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {activeBloomRules.map((tokenRule) => (
                <span
                  key={tokenRule.id}
                  className="inline-flex items-center gap-1.5 rounded border border-warning/35 bg-background/80 px-2 py-0.5 font-mono text-[11px] text-foreground"
                >
                  <ShieldAlert className="size-3 text-warning" />
                  <span>{tokenRule.pattern}</span>
                  <span className="text-[10px] text-muted-foreground">
                    ({enclaveMetaFor(tokenRule.enclave).shortLabel})
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Inline + Add Rule / Bloom Token Composer */}
        <div className="rounded-lg border border-border bg-surface/40 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Plus className="size-3.5 text-primary" />
              Add Rule / Bloom Token
            </div>
            <span className="text-[11px] text-muted-foreground">{selectedMeta.description}</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <select
              value={category}
              onChange={(e) => handleCategoryChange(e.target.value as RuleCategory)}
              aria-label="Rule category"
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="bloom_token">Bloom Token (#073)</option>
              <option value="nats_router">NATS Router (#087)</option>
              <option value="webhook_ingress">Webhook Ingress (#091)</option>
              <option value="quiet_digest">Quiet Digest (#095)</option>
            </select>

            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule / token label"
              className="h-8 bg-background text-xs"
            />

            <Input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddRule();
                }
              }}
              placeholder={selectedMeta.patternPlaceholder}
              aria-label={selectedMeta.patternLabel}
              className="h-8 bg-background font-mono text-xs lg:col-span-2"
            />

            <select
              value={enclave}
              onChange={(e) => setEnclave(e.target.value as CustodyEnclave)}
              aria-label="Target custody enclave"
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              {ENCLAVE_LIST.map((enc) => (
                <option key={enc.id} value={enc.id}>
                  {enc.label}
                </option>
              ))}
            </select>

            <Button
              size="sm"
              className="h-8 gap-1 text-xs"
              disabled={
                !name.trim() ||
                !pattern.trim() ||
                (category === 'bloom_token' && pattern.trim().length < 4)
              }
              onClick={handleAddRule}
            >
              <Plus className="size-3.5" />
              Add
            </Button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Input
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder="Action (e.g. route_to_triage, block_outbound_airlock)"
              aria-label="Rule action"
              className="h-7 max-w-md bg-background font-mono text-[11px]"
            />
            {category === 'bloom_token' && pattern.trim().length > 0 && pattern.trim().length < 4 && (
              <span className="text-[11px] text-warning">
                Bloom tokens require at least 4 characters to avoid false-positive airlock blocks.
              </span>
            )}
          </div>
        </div>

        {/* Category Filter Tabs & Search */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                categoryFilter === 'all'
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              All ({rules.length})
            </button>
            {(['bloom_token', 'nats_router', 'webhook_ingress', 'quiet_digest'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  categoryFilter === cat
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                )}
              >
                {CATEGORY_META[cat].label} ({CATEGORY_META[cat].plugin}) · {categoryCounts[cat]}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEnclaveOnly((prev) => !prev)}
              className={cn(
                'rounded-md border px-2 py-1 font-mono text-[10px] transition-colors',
                enclaveOnly
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {enclaveOnly ? `Only ${enclaveMetaFor(activeEnclave).shortLabel}` : 'All enclaves'}
            </button>

            <div className="relative w-48">
              <Search className="pointer-events-none absolute top-1.5 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter rules…"
                aria-label="Filter routing rules"
                className="h-7 bg-background pl-8 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Rules List */}
        {filteredRules.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface/25 px-6 py-12 text-center text-xs text-muted-foreground">
            {rules.length === 0
              ? 'No routing rules or #073 airgap Bloom tokens configured yet. Add your first rule above.'
              : 'No rules match the current category or search filter.'}
          </div>
        ) : (
          <div className="divide-y divide-border/70 rounded-lg border border-border bg-surface/35">
            {filteredRules.map((rule) => {
              const meta = CATEGORY_META[rule.category];
              const RuleIcon = meta.icon;
              const isArmedBloom = rule.category === 'bloom_token' && rule.enabled;

              return (
                <div
                  key={rule.id}
                  className={cn(
                    'flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between',
                    !rule.enabled && 'opacity-60',
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className={cn(
                          'gap-1 font-mono text-[10px]',
                          rule.category === 'bloom_token'
                            ? 'border-warning/40 bg-warning/10 text-warning'
                            : 'border-border bg-surface-2 text-subtle-foreground',
                        )}
                      >
                        <RuleIcon className="size-3" />
                        {meta.plugin} {meta.label}
                      </Badge>

                      <span className="rounded border border-border bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {enclaveMetaFor(rule.enclave).shortLabel}
                      </span>

                      {isArmedBloom && (
                        <span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                          <Lock className="size-2.5" />
                          #052 Airlock Armed
                        </span>
                      )}
                    </div>

                    <p className="text-xs font-semibold text-foreground">{rule.name}</p>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 text-foreground">
                        {rule.pattern}
                      </span>
                      <span className="text-muted-foreground">&rarr;</span>
                      <span className="text-subtle-foreground">{rule.action}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-muted-foreground">
                        {rule.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                      <Switch
                        checked={rule.enabled}
                        onCheckedChange={(checked) => onUpdateRule(rule.id, { enabled: checked })}
                        aria-label={`Toggle ${rule.name}`}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-muted-foreground hover:text-destructive"
                      onClick={() => onDeleteRule(rule.id)}
                      aria-label={`Delete ${rule.name}`}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
