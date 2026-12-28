import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BriefcaseBusiness,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSignature,
  Landmark,
  Mail,
  Plus,
  Receipt,
  ScrollText,
  Search,
  Trash2,
  Truck,
  Users,
} from 'lucide-react';
import { Button, Input, Textarea, cn } from '@/ui';
import { dayKey } from '../../features/workspace/noteDates';
import type { WorkspaceViewProps } from '../../features/workspace/plugins/types';
import { DAY_BLOCKS } from '../../features/workspace/dayBlocks';
import {
  AGREEMENT_STATUSES,
  AGREEMENT_TYPES,
  CLIENT_STATUSES,
  CORRESPONDENCE_STATUSES,
  ENGAGEMENT_STATUSES,
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  RECONCILIATION_STATUSES,
  VENDOR_STATUSES,
  businessAdminHealth,
  newBusinessAdminId,
  type BusinessAgreement,
  type BusinessClient,
  type BusinessCorrespondence,
  type BusinessEngagement,
  type BusinessObligation,
  type BusinessVendor,
  type ReconciliationItem,
} from '../../features/workspace/businessAdmin';
import { useBusinessAdminStore } from '../../features/workspace/useBusinessAdminStore';
import { computeTotals, extractInvoices, formatEur } from '../../features/workspace/invoicing';
import { expenseGross, type ExpenseRecord } from '../../features/workspace/euer';
import { entryAmountEur } from '../../features/workspace/timeTracking';
import { useEuerStore, useTimeEntriesStore } from '../../features/workspace/usePluginDataStores';
import {
  HealthLine,
  HealthList,
  ListRow,
  ListRows,
  Metric,
  MetricRow,
  Panel,
  ViewShell,
} from '../../features/workspace/viewkit';

const today = () => dayKey(new Date());

function addDaysIso(isoDateStr: string, days: number): string {
  const base = new Date(`${isoDateStr}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDateStr;
  return new Date(base.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

const matches = (needle: string, ...values: (string | number | undefined)[]) =>
  !needle ||
  values
    .filter((value) => value !== undefined && value !== '')
    .join(' ')
    .toLowerCase()
    .includes(needle);

const blockLabel = (id: string | undefined) => DAY_BLOCKS.find((item) => item.id === id)?.label;

function cycleIn<T extends string>(list: readonly T[], current: T): T {
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length];
}

// ── Shared Pill Tones ────────────────────────────────────────────────────────

function clientStatusTone(status: BusinessClient['status']): string {
  switch (status) {
    case 'Active':
      return 'border-success/30 bg-success/15 text-success';
    case 'Lead':
      return 'border-primary/30 bg-primary/15 text-primary';
    case 'Dormant':
      return 'border-warning/30 bg-warning/15 text-warning';
    case 'Archived':
      return 'border-border bg-surface-2 text-muted-foreground';
  }
}

function vendorStatusTone(status: BusinessVendor['status']): string {
  switch (status) {
    case 'Active':
      return 'border-success/30 bg-success/15 text-success';
    case 'Review':
      return 'border-primary/30 bg-primary/15 text-primary';
    case 'Ending':
      return 'border-warning/30 bg-warning/15 text-warning';
    case 'Archived':
      return 'border-border bg-surface-2 text-muted-foreground';
  }
}

function engagementStatusTone(status: BusinessEngagement['status']): string {
  switch (status) {
    case 'Active':
    case 'Complete':
      return 'border-success/30 bg-success/15 text-success';
    case 'Lead':
    case 'Proposed':
      return 'border-primary/30 bg-primary/15 text-primary';
    case 'Waiting':
      return 'border-warning/30 bg-warning/15 text-warning';
    case 'Archived':
      return 'border-border bg-surface-2 text-muted-foreground';
  }
}

function agreementStatusTone(status: BusinessAgreement['status']): string {
  switch (status) {
    case 'Accepted':
    case 'Signed':
      return 'border-success/30 bg-success/15 text-success';
    case 'Sent':
      return 'border-primary/30 bg-primary/15 text-primary';
    case 'Rejected':
    case 'Expired':
      return 'border-destructive/30 bg-destructive/15 text-destructive';
    case 'Draft':
      return 'border-border bg-surface-2 text-muted-foreground';
  }
}

function obligationStatusTone(status: BusinessObligation['status']): string {
  switch (status) {
    case 'Accepted':
      return 'border-success/30 bg-success/15 text-success';
    case 'Submitted':
      return 'border-primary/30 bg-primary/15 text-primary';
    case 'Prepared':
      return 'border-warning/30 bg-warning/15 text-warning';
    case 'Open':
      return 'border-border bg-surface-2 text-foreground';
    case 'Not applicable':
      return 'border-border bg-surface-2 text-muted-foreground';
  }
}

function correspondenceStatusTone(status: BusinessCorrespondence['status']): string {
  switch (status) {
    case 'Answered':
      return 'border-success/30 bg-success/15 text-success';
    case 'Open':
      return 'border-primary/30 bg-primary/15 text-primary';
    case 'Waiting':
      return 'border-warning/30 bg-warning/15 text-warning';
    case 'Filed':
      return 'border-border bg-surface-2 text-muted-foreground';
  }
}

function reconciliationStatusTone(status: ReconciliationItem['status']): string {
  switch (status) {
    case 'Reviewed':
    case 'Matched':
      return 'border-success/30 bg-success/15 text-success';
    case 'Unmatched':
      return 'border-warning/30 bg-warning/15 text-warning';
  }
}

const OBLIGATION_PROGRESSION: readonly BusinessObligation['status'][] = [
  'Open',
  'Prepared',
  'Submitted',
  'Accepted',
];

const SELECT_CLASS =
  'h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary';

function InspectorDeleteControl({
  itemId,
  itemName,
  confirmId,
  setConfirmId,
  onDelete,
  consequence,
}: {
  itemId: string;
  itemName: string;
  confirmId: string | null;
  setConfirmId: (id: string | null) => void;
  onDelete: () => void;
  consequence?: string;
}) {
  if (confirmId === itemId) {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={onDelete}
            className="font-semibold text-destructive hover:underline"
          >
            Confirm delete
          </button>
          <button
            type="button"
            onClick={() => setConfirmId(null)}
            className="text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
        </div>
        {consequence && <p className="max-w-60 text-right text-[10px] text-warning">{consequence}</p>}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setConfirmId(itemId)}
      aria-label={`Delete ${itemName}`}
      className="rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

// ── 1. Dashboard ─────────────────────────────────────────────────────────────

export function BusinessDashboardView({ data: workspace }: WorkspaceViewProps) {
  const [data] = useBusinessAdminStore();
  const [books] = useEuerStore();
  const [timeEntries] = useTimeEntriesStore();
  const date = today();
  const health = businessAdminHealth(data, date);
  const invoices = extractInvoices(workspace.notes);
  const unpaid = invoices.filter((item) => item.invoice.status !== 'paid');
  const unbilled = timeEntries
    .filter((entry) => entry.billable && !entry.billed)
    .reduce((total, entry) => total + entryAmountEur(entry), 0);
  const outstanding = unpaid.reduce((total, item) => total + computeTotals(item.invoice).gross, 0);
  const expenses = books.expenses.reduce((total, item) => total + expenseGross(item), 0);
  const openCorrespondence = data.correspondence.filter((item) =>
    ['Open', 'Waiting'].includes(item.status),
  ).length;

  return (
    <ViewShell
      title="Business overview"
      icon={BriefcaseBusiness}
      subtitle="Clients, commercial work, cash administration, filings, vendors, correspondence, and German accounting handoffs."
      bodyClassName="space-y-4 p-4"
    >
      <MetricRow className="xl:grid-cols-6">
        <Metric
          label="Active clients"
          value={data.clients.filter((item) => item.status === 'Active').length}
          detail={`${data.clients.length} in the directory`}
        />
        <Metric
          label="Active engagements"
          value={data.engagements.filter((item) => item.status === 'Active').length}
          detail={`${data.engagements.length} total`}
        />
        <Metric
          label="Unpaid invoices"
          value={unpaid.length}
          tone={unpaid.length ? 'warning' : 'default'}
          detail={formatEur(outstanding)}
        />
        <Metric
          label="Unmatched records"
          value={health.unmatched.length}
          tone={health.unmatched.length ? 'warning' : 'default'}
          detail="Awaiting reconciliation"
        />
        <Metric
          label="Overdue filings"
          value={health.overdueObligations.length}
          tone={health.overdueObligations.length ? 'danger' : 'default'}
          detail="Past their due date"
        />
        <Metric
          label="Open correspondence"
          value={openCorrespondence}
          detail="Open or waiting on a reply"
        />
      </MetricRow>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Panel title="Administrative health" icon={CalendarClock}>
          <HealthList>
            <HealthLine okay={!health.overdueObligations.length}>
              {health.overdueObligations.length
                ? `${health.overdueObligations.length} filing obligation${health.overdueObligations.length === 1 ? ' is' : 's are'} overdue.`
                : 'No tracked filing obligations are overdue.'}
            </HealthLine>
            <HealthLine okay={!health.unanswered.length}>
              {health.unanswered.length
                ? `${health.unanswered.length} correspondence item${health.unanswered.length === 1 ? ' needs' : 's need'} a response.`
                : 'No correspondence response deadline is overdue.'}
            </HealthLine>
            <HealthLine okay={!health.missingNextActions.length}>
              {health.missingNextActions.length
                ? `${health.missingNextActions.length} active engagement${health.missingNextActions.length === 1 ? ' needs' : 's need'} a next action.`
                : 'Active engagements have next actions.'}
            </HealthLine>
            <HealthLine okay={!health.expiringAgreements.length}>
              {health.expiringAgreements.length
                ? `${health.expiringAgreements.length} agreement${health.expiringAgreements.length === 1 ? ' expires' : 's expire'} within 30 days.`
                : 'No agreement expires within 30 days.'}
            </HealthLine>
          </HealthList>
        </Panel>

        <Panel
          title="Commercial snapshot"
          icon={Landmark}
          description="Administrative signals, not bank reconciliation or tax advice. Books remains the accounting source of truth."
          bodyClassName="p-0"
        >
          <ListRows>
            <ListRow
              title="Outstanding invoices"
              leading={<Landmark className="size-4 text-muted-foreground" aria-hidden="true" />}
              meta={<strong className="tabular-nums text-foreground">{formatEur(outstanding)}</strong>}
            />
            <ListRow
              title="Unbilled time"
              leading={<CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />}
              meta={<strong className="tabular-nums text-foreground">{formatEur(unbilled)}</strong>}
            />
            <ListRow
              title="Recorded expenses"
              leading={<Receipt className="size-4 text-muted-foreground" aria-hidden="true" />}
              meta={<strong className="tabular-nums text-foreground">{formatEur(expenses)}</strong>}
            />
          </ListRows>
        </Panel>
      </div>
    </ViewShell>
  );
}

// ── 2. Client & Vendor Directory Studio ──────────────────────────────────────

type DirectoryTab = 'clients' | 'vendors';

export function BusinessDirectoryView() {
  const [data, setData] = useBusinessAdminStore();
  const [tab, setTab] = useState<DirectoryTab>('clients');
  const [query, setQuery] = useState('');
  const [clientStatusFilter, setClientStatusFilter] = useState<string>('all');
  const [vendorStatusFilter, setVendorStatusFilter] = useState<string>('all');

  const [selectedClientId, setSelectedClientId] = useState<string | null>(() => data.clients[0]?.id ?? null);
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(() => data.vendors[0]?.id ?? null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Inline quick-add state
  const [newName, setNewName] = useState('');
  const [newRoleOrEmail, setNewRoleOrEmail] = useState('');
  const [newClientStatus, setNewClientStatus] = useState<BusinessClient['status']>('Active');
  const [newVendorStatus, setNewVendorStatus] = useState<BusinessVendor['status']>('Active');

  const needle = query.trim().toLowerCase();
  const date = today();
  const soonCutoff = addDaysIso(date, 30);

  const visibleClients = useMemo(
    () =>
      [...data.clients]
        .filter(
          (item) =>
            (clientStatusFilter === 'all' || item.status === clientStatusFilter) &&
            matches(needle, item.name, item.type, item.email, item.phone, item.vatId, item.address, item.notes),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data.clients, clientStatusFilter, needle],
  );

  const visibleVendors = useMemo(
    () =>
      [...data.vendors]
        .filter(
          (item) =>
            (vendorStatusFilter === 'all' || item.status === vendorStatusFilter) &&
            matches(needle, item.name, item.category, item.email, item.noticePeriod, item.notes),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data.vendors, vendorStatusFilter, needle],
  );

  const activeClient = useMemo(() => {
    if (selectedClientId) {
      const found = data.clients.find((c) => c.id === selectedClientId);
      if (found) return found;
    }
    return visibleClients[0] ?? data.clients[0] ?? null;
  }, [data.clients, visibleClients, selectedClientId]);

  const activeVendor = useMemo(() => {
    if (selectedVendorId) {
      const found = data.vendors.find((v) => v.id === selectedVendorId);
      if (found) return found;
    }
    return visibleVendors[0] ?? data.vendors[0] ?? null;
  }, [data.vendors, visibleVendors, selectedVendorId]);

  const addRecordInline = () => {
    const trimmedName = newName.trim();
    if (!trimmedName) return;
    const secondary = newRoleOrEmail.trim();

    if (tab === 'clients') {
      const next: BusinessClient = {
        id: newBusinessAdminId('client'),
        name: trimmedName,
        type: 'Company',
        status: newClientStatus,
        email: secondary.includes('@') ? secondary : '',
        phone: '',
        vatId: '',
        address: '',
        notes: secondary && !secondary.includes('@') ? secondary : '',
      };
      setData((current) => ({ ...current, clients: [...current.clients, next] }));
      setSelectedClientId(next.id);
    } else {
      const next: BusinessVendor = {
        id: newBusinessAdminId('vendor'),
        name: trimmedName,
        category: secondary.includes('@') ? '' : secondary,
        status: newVendorStatus,
        email: secondary.includes('@') ? secondary : '',
        noticePeriod: '',
        notes: '',
      };
      setData((current) => ({ ...current, vendors: [...current.vendors, next] }));
      setSelectedVendorId(next.id);
    }

    setNewName('');
    setNewRoleOrEmail('');
    setConfirmDeleteId(null);
  };

  const patchClient = (id: string, patch: Partial<BusinessClient>) => {
    setData((current) => ({
      ...current,
      clients: current.clients.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const patchVendor = (id: string, patch: Partial<BusinessVendor>) => {
    setData((current) => ({
      ...current,
      vendors: current.vendors.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeClient = (id: string) => {
    setData((current) => ({ ...current, clients: current.clients.filter((item) => item.id !== id) }));
    if (selectedClientId === id) {
      setSelectedClientId(data.clients.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const removeVendor = (id: string) => {
    setData((current) => ({ ...current, vendors: current.vendors.filter((item) => item.id !== id) }));
    if (selectedVendorId === id) {
      setSelectedVendorId(data.vendors.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const clientConsequence = (id: string) => {
    const engaged = data.engagements.filter((item) => item.clientId === id).length;
    const agreed = data.agreements.filter((item) => item.clientId === id).length;
    if (!engaged && !agreed) return undefined;
    return `${engaged} engagement${engaged === 1 ? '' : 's'} and ${agreed} agreement${agreed === 1 ? '' : 's'} will remain unassigned.`;
  };

  const vendorConsequence = (id: string) => {
    const linked = data.correspondence.filter((item) => item.counterpartyId === id).length;
    return linked
      ? `${linked} correspondence record${linked === 1 ? '' : 's'} will lose the vendor link.`
      : undefined;
  };

  const activeClientsCount = data.clients.filter((c) => c.status === 'Active').length;
  const activeVendorsCount = data.vendors.filter((v) => v.status === 'Active').length;

  return (
    <div
      data-testid="business-directory-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Top Studio Header */}
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Building2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">Client &amp; Vendor Directory</h1>
          <span className="hidden rounded-full bg-surface-2 px-2 py-px font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
            {activeClientsCount} active clients · {activeVendorsCount} active vendors
          </span>
        </div>

        {/* Segmented Clients | Vendors Switcher */}
        <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
          {(
            [
              { id: 'clients', label: `Clients (${data.clients.length})`, Icon: Users },
              { id: 'vendors', label: `Vendors (${data.vendors.length})`, Icon: Truck },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setConfirmDeleteId(null);
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors',
                tab === id ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </header>

      {/* Main 2-Pane Split */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* LEFT CANVAS */}
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <div className="space-y-4">
            {/* Inline Quick-Add Bar */}
            <div className="rounded-xl border border-border bg-surface/35 p-3">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_130px_auto]">
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addRecordInline();
                    }
                  }}
                  placeholder={
                    tab === 'clients'
                      ? 'Add client name (e.g. Acme GmbH)…'
                      : 'Add vendor name (e.g. Hetzner, Steuerberater)…'
                  }
                  aria-label={tab === 'clients' ? 'New client name' : 'New vendor name'}
                  className="h-8 bg-background text-xs"
                />
                <Input
                  value={newRoleOrEmail}
                  onChange={(e) => setNewRoleOrEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addRecordInline();
                    }
                  }}
                  placeholder={tab === 'clients' ? 'Email or role…' : 'Category or email…'}
                  aria-label={tab === 'clients' ? 'New client role or email' : 'New vendor category or email'}
                  className="h-8 bg-background text-xs"
                />
                {tab === 'clients' ? (
                  <select
                    aria-label="New client status"
                    value={newClientStatus}
                    onChange={(e) => setNewClientStatus(e.target.value as BusinessClient['status'])}
                    className={SELECT_CLASS}
                  >
                    {CLIENT_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    aria-label="New vendor status"
                    value={newVendorStatus}
                    onChange={(e) => setNewVendorStatus(e.target.value as BusinessVendor['status'])}
                    className={SELECT_CLASS}
                  >
                    {VENDOR_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                )}
                <Button size="sm" className="h-8" disabled={!newName.trim()} onClick={addRecordInline}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  {tab === 'clients' ? 'Add client' : 'Add vendor'}
                </Button>
              </div>
            </div>

            {/* Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/40 p-0.5">
                {tab === 'clients'
                  ? (['all', ...CLIENT_STATUSES] as const).map((st) => {
                      const count =
                        st === 'all'
                          ? data.clients.length
                          : data.clients.filter((c) => c.status === st).length;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setClientStatusFilter(st)}
                          className={cn(
                            'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                            clientStatusFilter === st
                              ? 'bg-background text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {st === 'all' ? 'All' : st}{' '}
                          <span className="font-mono text-[10px] opacity-70">{count}</span>
                        </button>
                      );
                    })
                  : (['all', ...VENDOR_STATUSES] as const).map((st) => {
                      const count =
                        st === 'all'
                          ? data.vendors.length
                          : data.vendors.filter((v) => v.status === st).length;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setVendorStatusFilter(st)}
                          className={cn(
                            'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                            vendorStatusFilter === st
                              ? 'bg-background text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {st === 'all' ? 'All' : st}{' '}
                          <span className="font-mono text-[10px] opacity-70">{count}</span>
                        </button>
                      );
                    })}
              </div>

              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tab === 'clients' ? 'Filter clients…' : 'Filter vendors…'}
                  aria-label={tab === 'clients' ? 'Filter clients' : 'Filter vendors'}
                  className="h-8 bg-background pl-8 text-xs"
                />
              </div>
            </div>

            {/* Cards Grid */}
            {tab === 'clients' ? (
              visibleClients.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                  <Users className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                  <div className="text-sm font-medium text-foreground">
                    {data.clients.length === 0 ? 'No clients yet' : 'No clients match'}
                  </div>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    {data.clients.length === 0
                      ? 'Add a company or individual above to start tracking contacts, VAT IDs, and commercial links.'
                      : 'Try clearing the search query or switching status filter.'}
                  </p>
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {visibleClients.map((client) => {
                    const selected = activeClient?.id === client.id;
                    const engagementCount = data.engagements.filter((e) => e.clientId === client.id).length;
                    const agreementCount = data.agreements.filter((a) => a.clientId === client.id).length;
                    return (
                      <div
                        key={client.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedClientId(client.id);
                          setConfirmDeleteId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedClientId(client.id);
                          }
                        }}
                        className={cn(
                          'flex cursor-pointer flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-left transition-colors',
                          selected
                            ? 'border-primary/40 bg-primary/5 ring-1 ring-primary/20'
                            : 'border-border bg-surface/30 hover:bg-surface/60',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-foreground">{client.name}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-foreground">
                                {client.type}
                              </span>
                              {client.vatId && <span className="font-mono">VAT {client.vatId}</span>}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              patchClient(client.id, { status: cycleIn(CLIENT_STATUSES, client.status) });
                            }}
                            title="Click to cycle client status"
                            aria-label={`Cycle status for ${client.name} (currently ${client.status})`}
                            className={cn(
                              'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                              clientStatusTone(client.status),
                            )}
                          >
                            {client.status}
                          </button>
                        </div>

                        <div className="space-y-0.5 text-xs text-muted-foreground">
                          <div className="truncate">
                            {[client.email, client.phone].filter(Boolean).join(' · ') || 'No contact details yet'}
                          </div>
                          {client.address && <div className="truncate text-[11px]">{client.address}</div>}
                        </div>

                        <div className="flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                          <span className="font-mono tabular-nums">
                            {engagementCount} engagement{engagementCount === 1 ? '' : 's'}
                          </span>
                          <span className="font-mono tabular-nums">
                            {agreementCount} agreement{agreementCount === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : visibleVendors.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                <Truck className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                <div className="text-sm font-medium text-foreground">
                  {data.vendors.length === 0 ? 'No vendors yet' : 'No vendors match'}
                </div>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {data.vendors.length === 0
                    ? 'Add suppliers, SaaS subscriptions, or advisors above to track renewals and notice periods.'
                    : 'Try clearing the search query or switching status filter.'}
                </p>
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {visibleVendors.map((vendor) => {
                  const selected = activeVendor?.id === vendor.id;
                  const renewingSoon =
                    Boolean(vendor.renewalDate) &&
                    vendor.renewalDate! >= date &&
                    vendor.renewalDate! <= soonCutoff;
                  return (
                    <div
                      key={vendor.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedVendorId(vendor.id);
                        setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedVendorId(vendor.id);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-left transition-colors',
                        selected
                          ? 'border-primary/40 bg-primary/5 ring-1 ring-primary/20'
                          : 'border-border bg-surface/30 hover:bg-surface/60',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-foreground">{vendor.name}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-foreground">
                              {vendor.category || 'Vendor'}
                            </span>
                            {renewingSoon && (
                              <span className="rounded border border-warning/30 bg-warning/15 px-1.5 py-px text-[10px] font-medium text-warning">
                                Renews soon
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            patchVendor(vendor.id, { status: cycleIn(VENDOR_STATUSES, vendor.status) });
                          }}
                          title="Click to cycle vendor status"
                          aria-label={`Cycle status for ${vendor.name} (currently ${vendor.status})`}
                          className={cn(
                            'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                            vendorStatusTone(vendor.status),
                          )}
                        >
                          {vendor.status}
                        </button>
                      </div>

                      <div className="space-y-0.5 text-xs text-muted-foreground">
                        <div className="truncate">{vendor.email || 'No contact email'}</div>
                        <div className="truncate text-[11px]">
                          {vendor.renewalDate ? `Renews ${vendor.renewalDate}` : 'No renewal date'}
                          {vendor.noticePeriod ? ` · Notice: ${vendor.noticePeriod}` : ''}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT LIVE INSPECTOR */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-surface/25 p-4 lg:w-80 lg:border-t-0 lg:border-l xl:w-96">
          {tab === 'clients' ? (
            activeClient ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Client Inspector
                  </span>
                  <InspectorDeleteControl
                    itemId={activeClient.id}
                    itemName={activeClient.name}
                    confirmId={confirmDeleteId}
                    setConfirmId={setConfirmDeleteId}
                    onDelete={() => removeClient(activeClient.id)}
                    consequence={clientConsequence(activeClient.id)}
                  />
                </div>

                <input
                  aria-label="Client name"
                  value={activeClient.name}
                  onChange={(e) => patchClient(activeClient.id, { name: e.target.value })}
                  className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
                />

                {/* Status Pills */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                  <div className="flex flex-wrap gap-1">
                    {CLIENT_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => patchClient(activeClient.id, { status: st })}
                        className={cn(
                          'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                          activeClient.status === st
                            ? clientStatusTone(st)
                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Type Segmented Toggle */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Entity Type
                  </div>
                  <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                    {(['Company', 'Individual'] as const).map((entityType) => (
                      <button
                        key={entityType}
                        type="button"
                        onClick={() => patchClient(activeClient.id, { type: entityType })}
                        className={cn(
                          'rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                          activeClient.type === entityType
                            ? 'bg-primary/15 text-primary'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {entityType}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <label className="col-span-2 space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Email
                    </span>
                    <Input
                      type="email"
                      value={activeClient.email}
                      onChange={(e) => patchClient(activeClient.id, { email: e.target.value })}
                      placeholder="billing@client.de"
                      className="h-8 bg-background text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Phone
                    </span>
                    <Input
                      value={activeClient.phone}
                      onChange={(e) => patchClient(activeClient.id, { phone: e.target.value })}
                      placeholder="+49…"
                      className="h-8 bg-background text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      VAT ID
                    </span>
                    <Input
                      value={activeClient.vatId}
                      onChange={(e) => patchClient(activeClient.id, { vatId: e.target.value })}
                      placeholder="DE123456789"
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </label>
                  <label className="col-span-2 space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Address
                    </span>
                    <Input
                      value={activeClient.address}
                      onChange={(e) => patchClient(activeClient.id, { address: e.target.value })}
                      placeholder="Street, postal code, city"
                      className="h-8 bg-background text-xs"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                  <Textarea
                    rows={4}
                    value={activeClient.notes}
                    onChange={(e) => patchClient(activeClient.id, { notes: e.target.value })}
                    placeholder="Billing contacts, payment terms, context…"
                    className="bg-background text-xs"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-background/70 p-2.5 text-xs">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Engagements</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                      {data.engagements.filter((item) => item.clientId === activeClient.id).length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Agreements</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                      {data.agreements.filter((item) => item.clientId === activeClient.id).length}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
                <Users className="mb-2 size-5 opacity-60" aria-hidden="true" />
                Select a client to inspect and edit inline.
              </div>
            )
          ) : activeVendor ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Vendor Inspector
                </span>
                <InspectorDeleteControl
                  itemId={activeVendor.id}
                  itemName={activeVendor.name}
                  confirmId={confirmDeleteId}
                  setConfirmId={setConfirmDeleteId}
                  onDelete={() => removeVendor(activeVendor.id)}
                  consequence={vendorConsequence(activeVendor.id)}
                />
              </div>

              <input
                aria-label="Vendor name"
                value={activeVendor.name}
                onChange={(e) => patchVendor(activeVendor.id, { name: e.target.value })}
                className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
              />

              {/* Status Pills */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                <div className="flex flex-wrap gap-1">
                  {VENDOR_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchVendor(activeVendor.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeVendor.status === st
                          ? vendorStatusTone(st)
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Category
                  </span>
                  <Input
                    value={activeVendor.category}
                    onChange={(e) => patchVendor(activeVendor.id, { category: e.target.value })}
                    placeholder="Cloud, Tax advisor, Insurance…"
                    className="h-8 bg-background text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Email</span>
                  <Input
                    type="email"
                    value={activeVendor.email}
                    onChange={(e) => patchVendor(activeVendor.id, { email: e.target.value })}
                    placeholder="support@vendor.com"
                    className="h-8 bg-background text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Renewal Date
                  </span>
                  <Input
                    type="date"
                    value={activeVendor.renewalDate ?? ''}
                    onChange={(e) => patchVendor(activeVendor.id, { renewalDate: e.target.value || undefined })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Contract End
                  </span>
                  <Input
                    type="date"
                    value={activeVendor.contractEnd ?? ''}
                    onChange={(e) => patchVendor(activeVendor.id, { contractEnd: e.target.value || undefined })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Notice Period
                  </span>
                  <Input
                    value={activeVendor.noticePeriod}
                    onChange={(e) => patchVendor(activeVendor.id, { noticePeriod: e.target.value })}
                    placeholder="e.g. 3 months prior to renewal"
                    className="h-8 bg-background text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                <Textarea
                  rows={4}
                  value={activeVendor.notes}
                  onChange={(e) => patchVendor(activeVendor.id, { notes: e.target.value })}
                  placeholder="Account ID, renewal instructions, terms…"
                  className="bg-background text-xs"
                />
              </label>
            </div>
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <Truck className="mb-2 size-5 opacity-60" aria-hidden="true" />
              Select a vendor to inspect and edit inline.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// ── 3. Engagements & Agreements Studio ───────────────────────────────────────

type ContractsTab = 'engagements' | 'agreements';

export function BusinessContractsView({ data: workspace, onOpenNote }: WorkspaceViewProps) {
  const [data, setData] = useBusinessAdminStore();
  const [tab, setTab] = useState<ContractsTab>('engagements');
  const [query, setQuery] = useState('');
  const [engagementStatusFilter, setEngagementStatusFilter] = useState<string>('all');
  const [agreementStatusFilter, setAgreementStatusFilter] = useState<string>('all');

  const [selectedEngagementId, setSelectedEngagementId] = useState<string | null>(
    () => data.engagements[0]?.id ?? null,
  );
  const [selectedAgreementId, setSelectedAgreementId] = useState<string | null>(
    () => data.agreements[0]?.id ?? null,
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Inline quick-add state
  const [newTitle, setNewTitle] = useState('');
  const [newClientId, setNewClientId] = useState('');
  const [newValueEur, setNewValueEur] = useState('');
  const [newAgreementType, setNewAgreementType] = useState<BusinessAgreement['type']>('Contract');

  const date = today();
  const soonCutoff = addDaysIso(date, 30);
  const needle = query.trim().toLowerCase();

  const notes = useMemo(
    () => workspace.notes.map((note) => ({ id: note.id, title: note.title })),
    [workspace.notes],
  );

  const clientMap = useMemo(
    () => new Map(data.clients.map((item) => [item.id, item.name])),
    [data.clients],
  );
  const engagementMap = useMemo(
    () => new Map(data.engagements.map((item) => [item.id, item.title])),
    [data.engagements],
  );

  const visibleEngagements = useMemo(
    () =>
      [...data.engagements]
        .filter(
          (item) =>
            (engagementStatusFilter === 'all' || item.status === engagementStatusFilter) &&
            matches(needle, item.title, item.nextAction, item.notes, clientMap.get(item.clientId)),
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [data.engagements, engagementStatusFilter, needle, clientMap],
  );

  const visibleAgreements = useMemo(
    () =>
      [...data.agreements]
        .filter(
          (item) =>
            (agreementStatusFilter === 'all' || item.status === agreementStatusFilter) &&
            matches(
              needle,
              item.title,
              item.type,
              item.notes,
              item.clientId ? clientMap.get(item.clientId) : undefined,
              item.engagementId ? engagementMap.get(item.engagementId) : undefined,
            ),
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [data.agreements, agreementStatusFilter, needle, clientMap, engagementMap],
  );

  const activeEngagement = useMemo(() => {
    if (selectedEngagementId) {
      const found = data.engagements.find((item) => item.id === selectedEngagementId);
      if (found) return found;
    }
    return visibleEngagements[0] ?? data.engagements[0] ?? null;
  }, [data.engagements, visibleEngagements, selectedEngagementId]);

  const activeAgreement = useMemo(() => {
    if (selectedAgreementId) {
      const found = data.agreements.find((item) => item.id === selectedAgreementId);
      if (found) return found;
    }
    return visibleAgreements[0] ?? data.agreements[0] ?? null;
  }, [data.agreements, visibleAgreements, selectedAgreementId]);

  // KPI totals
  const activeEngagements = data.engagements.filter((item) => item.status === 'Active');
  const activeEngagementValue = activeEngagements.reduce((sum, item) => sum + (item.valueEur ?? 0), 0);
  const signedAgreements = data.agreements.filter(
    (item) => item.status === 'Signed' || item.status === 'Accepted',
  );
  const totalContractValue = signedAgreements.reduce((sum, item) => sum + (item.valueEur ?? 0), 0);
  const missingNextActions = activeEngagements.filter((item) => !item.nextAction.trim()).length;
  const expiringAgreements = data.agreements.filter(
    (item) => item.expiresOn && item.expiresOn >= date && item.expiresOn <= soonCutoff,
  ).length;

  const addRecordInline = () => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const parsedVal = Number(newValueEur);
    const valueEur = newValueEur.trim() !== '' && Number.isFinite(parsedVal) && parsedVal >= 0 ? parsedVal : undefined;

    if (tab === 'engagements') {
      const next: BusinessEngagement = {
        id: newBusinessAdminId('engagement'),
        clientId: newClientId,
        title: trimmed,
        status: 'Active',
        valueEur,
        nextAction: '',
        notes: '',
      };
      setData((current) => ({ ...current, engagements: [next, ...current.engagements] }));
      setSelectedEngagementId(next.id);
    } else {
      const next: BusinessAgreement = {
        id: newBusinessAdminId('agreement'),
        clientId: newClientId || undefined,
        type: newAgreementType,
        title: trimmed,
        status: 'Draft',
        date,
        valueEur,
        notes: '',
      };
      setData((current) => ({ ...current, agreements: [next, ...current.agreements] }));
      setSelectedAgreementId(next.id);
    }

    setNewTitle('');
    setNewValueEur('');
    setConfirmDeleteId(null);
  };

  const patchEngagement = (id: string, patch: Partial<BusinessEngagement>) => {
    setData((current) => ({
      ...current,
      engagements: current.engagements.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const patchAgreement = (id: string, patch: Partial<BusinessAgreement>) => {
    setData((current) => ({
      ...current,
      agreements: current.agreements.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeEngagement = (id: string) => {
    setData((current) => ({
      ...current,
      engagements: current.engagements.filter((item) => item.id !== id),
    }));
    if (selectedEngagementId === id) {
      setSelectedEngagementId(data.engagements.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const removeAgreement = (id: string) => {
    setData((current) => ({
      ...current,
      agreements: current.agreements.filter((item) => item.id !== id),
    }));
    if (selectedAgreementId === id) {
      setSelectedAgreementId(data.agreements.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const engagementConsequence = (id: string) => {
    const agreed = data.agreements.filter((item) => item.engagementId === id).length;
    return agreed
      ? `${agreed} agreement${agreed === 1 ? '' : 's'} will lose the engagement link.`
      : undefined;
  };

  return (
    <div
      data-testid="business-contracts-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Top Studio Header */}
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileSignature className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">Engagements &amp; Agreements</h1>
        </div>

        {/* Segmented Engagements | Agreements Switcher */}
        <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
          {(
            [
              { id: 'engagements', label: `Engagements (${data.engagements.length})`, Icon: BriefcaseBusiness },
              { id: 'agreements', label: `Agreements (${data.agreements.length})`, Icon: ScrollText },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setConfirmDeleteId(null);
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors',
                tab === id ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </header>

      {/* KPI Summary Strip */}
      <section className="shrink-0 border-b border-border bg-surface/20 px-4 py-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Active Engagements</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-lg font-semibold tabular-nums text-foreground">
                {activeEngagements.length}
              </span>
              <span className="text-[11px] text-muted-foreground">of {data.engagements.length} tracked</span>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Active Engagement Value</div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              {formatEur(activeEngagementValue)}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Total Contract Value</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-lg font-semibold tabular-nums text-foreground">
                {formatEur(totalContractValue)}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {signedAgreements.length} signed/accepted
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Commercial Attention</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={cn(
                  'font-mono text-lg font-semibold tabular-nums',
                  missingNextActions + expiringAgreements > 0 ? 'text-warning' : 'text-success',
                )}
              >
                {missingNextActions + expiringAgreements}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {missingNextActions} missing action · {expiringAgreements} expiring
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Pane Split */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* LEFT CANVAS */}
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <div className="space-y-4">
            {/* Inline Quick-Add Bar */}
            <div className="rounded-xl border border-border bg-surface/35 p-3">
              <div
                className={cn(
                  'grid grid-cols-1 gap-2',
                  tab === 'agreements'
                    ? 'md:grid-cols-[minmax(0,1.5fr)_115px_150px_110px_auto]'
                    : 'md:grid-cols-[minmax(0,1.7fr)_170px_120px_auto]',
                )}
              >
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addRecordInline();
                    }
                  }}
                  placeholder={
                    tab === 'engagements'
                      ? 'New engagement title (e.g. Q2 Architecture Retainer)…'
                      : 'New agreement title (e.g. Master Services Agreement 2026)…'
                  }
                  aria-label={tab === 'engagements' ? 'New engagement title' : 'New agreement title'}
                  className="h-8 bg-background text-xs"
                />
                {tab === 'agreements' && (
                  <select
                    aria-label="New agreement type"
                    value={newAgreementType}
                    onChange={(e) => setNewAgreementType(e.target.value as BusinessAgreement['type'])}
                    className={SELECT_CLASS}
                  >
                    {AGREEMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Link client"
                  value={newClientId}
                  onChange={(e) => setNewClientId(e.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="">No client linked</option>
                  {data.clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.name}
                    </option>
                  ))}
                </select>
                <Input
                  type="number"
                  min={0}
                  value={newValueEur}
                  onChange={(e) => setNewValueEur(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addRecordInline();
                    }
                  }}
                  placeholder="Value €"
                  aria-label="Value in EUR"
                  className="h-8 bg-background font-mono text-xs"
                />
                <Button size="sm" className="h-8" disabled={!newTitle.trim()} onClick={addRecordInline}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add
                </Button>
              </div>
            </div>

            {/* Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/40 p-0.5">
                {tab === 'engagements'
                  ? (['all', ...ENGAGEMENT_STATUSES] as const).map((st) => {
                      const count =
                        st === 'all'
                          ? data.engagements.length
                          : data.engagements.filter((item) => item.status === st).length;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setEngagementStatusFilter(st)}
                          className={cn(
                            'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                            engagementStatusFilter === st
                              ? 'bg-background text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {st === 'all' ? 'All' : st}{' '}
                          <span className="font-mono text-[10px] opacity-70">{count}</span>
                        </button>
                      );
                    })
                  : (['all', ...AGREEMENT_STATUSES] as const).map((st) => {
                      const count =
                        st === 'all'
                          ? data.agreements.length
                          : data.agreements.filter((item) => item.status === st).length;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setAgreementStatusFilter(st)}
                          className={cn(
                            'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                            agreementStatusFilter === st
                              ? 'bg-background text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {st === 'all' ? 'All' : st}{' '}
                          <span className="font-mono text-[10px] opacity-70">{count}</span>
                        </button>
                      );
                    })}
              </div>

              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tab === 'engagements' ? 'Filter engagements…' : 'Filter agreements…'}
                  aria-label={tab === 'engagements' ? 'Filter engagements' : 'Filter agreements'}
                  className="h-8 bg-background pl-8 text-xs"
                />
              </div>
            </div>

            {/* List / Cards */}
            {tab === 'engagements' ? (
              visibleEngagements.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                  <BriefcaseBusiness className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                  <div className="text-sm font-medium text-foreground">
                    {data.engagements.length === 0 ? 'No engagements yet' : 'No engagements match'}
                  </div>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Track client workstreams, contract values, timelines, and concrete next actions above.
                  </p>
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {visibleEngagements.map((item) => {
                    const selected = activeEngagement?.id === item.id;
                    const needsAction = item.status === 'Active' && !item.nextAction.trim();
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedEngagementId(item.id);
                          setConfirmDeleteId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedEngagementId(item.id);
                          }
                        }}
                        className={cn(
                          'flex cursor-pointer flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-left transition-colors',
                          selected
                            ? 'border-primary/40 bg-primary/5 ring-1 ring-primary/20'
                            : 'border-border bg-surface/30 hover:bg-surface/60',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-foreground">{item.title}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span>{clientMap.get(item.clientId) ?? 'Unassigned client'}</span>
                              {item.valueEur !== undefined && (
                                <span className="font-mono font-medium text-foreground">
                                  · {formatEur(item.valueEur)}
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              patchEngagement(item.id, { status: cycleIn(ENGAGEMENT_STATUSES, item.status) });
                            }}
                            title="Click to cycle engagement status"
                            aria-label={`Cycle status for ${item.title} (currently ${item.status})`}
                            className={cn(
                              'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                              engagementStatusTone(item.status),
                            )}
                          >
                            {item.status}
                          </button>
                        </div>

                        <div className="text-xs">
                          {item.nextAction ? (
                            <span className="text-muted-foreground">Next: {item.nextAction}</span>
                          ) : needsAction ? (
                            <span className="inline-flex items-center gap-1 text-warning">
                              <AlertTriangle className="size-3" aria-hidden="true" />
                              No next action recorded
                            </span>
                          ) : (
                            <span className="text-muted-foreground/70">No next action</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : visibleAgreements.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                <ScrollText className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                <div className="text-sm font-medium text-foreground">
                  {data.agreements.length === 0 ? 'No agreements yet' : 'No agreements match'}
                </div>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Record proposals, quotes, contracts, SOWs, NDAs, and DPAs with linked notes and expiry dates.
                </p>
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {visibleAgreements.map((item) => {
                  const selected = activeAgreement?.id === item.id;
                  const expiringSoon =
                    Boolean(item.expiresOn) && item.expiresOn! >= date && item.expiresOn! <= soonCutoff;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedAgreementId(item.id);
                        setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedAgreementId(item.id);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-left transition-colors',
                        selected
                          ? 'border-primary/40 bg-primary/5 ring-1 ring-primary/20'
                          : 'border-border bg-surface/30 hover:bg-surface/60',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-foreground">{item.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-foreground">
                              {item.type}
                            </span>
                            <span>{item.clientId ? clientMap.get(item.clientId) ?? 'Client' : 'No client'}</span>
                            {item.valueEur !== undefined && (
                              <span className="font-mono font-medium text-foreground">
                                · {formatEur(item.valueEur)}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            patchAgreement(item.id, { status: cycleIn(AGREEMENT_STATUSES, item.status) });
                          }}
                          title="Click to cycle agreement status"
                          aria-label={`Cycle status for ${item.title} (currently ${item.status})`}
                          className={cn(
                            'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                            agreementStatusTone(item.status),
                          )}
                        >
                          {item.status}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="font-mono">
                          {item.date || 'Undated'}
                          {item.expiresOn ? (
                            <span className={cn(expiringSoon && 'font-semibold text-warning')}>
                              {' '}
                              · exp {item.expiresOn}
                            </span>
                          ) : null}
                        </span>
                        {item.noteId !== undefined && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenNote(item.noteId!);
                            }}
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                            Note
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT LIVE INSPECTOR */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-surface/25 p-4 lg:w-80 lg:border-t-0 lg:border-l xl:w-96">
          {tab === 'engagements' ? (
            activeEngagement ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Engagement Inspector
                  </span>
                  <InspectorDeleteControl
                    itemId={activeEngagement.id}
                    itemName={activeEngagement.title}
                    confirmId={confirmDeleteId}
                    setConfirmId={setConfirmDeleteId}
                    onDelete={() => removeEngagement(activeEngagement.id)}
                    consequence={engagementConsequence(activeEngagement.id)}
                  />
                </div>

                <input
                  aria-label="Engagement title"
                  value={activeEngagement.title}
                  onChange={(e) => patchEngagement(activeEngagement.id, { title: e.target.value })}
                  className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
                />

                {/* Status Pills */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                  <div className="flex flex-wrap gap-1">
                    {ENGAGEMENT_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => patchEngagement(activeEngagement.id, { status: st })}
                        className={cn(
                          'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                          activeEngagement.status === st
                            ? engagementStatusTone(st)
                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <label className="col-span-2 space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Client
                    </span>
                    <select
                      value={activeEngagement.clientId}
                      onChange={(e) => patchEngagement(activeEngagement.id, { clientId: e.target.value })}
                      className={cn(SELECT_CLASS, 'w-full')}
                    >
                      <option value="">Unassigned</option>
                      {data.clients.map((client) => (
                        <option key={client.id} value={client.id}>
                          {client.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="col-span-2 space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Value €
                    </span>
                    <Input
                      type="number"
                      min={0}
                      value={activeEngagement.valueEur ?? ''}
                      onChange={(e) =>
                        patchEngagement(activeEngagement.id, {
                          valueEur: e.target.value === '' ? undefined : Number(e.target.value) || 0,
                        })
                      }
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Start Date
                    </span>
                    <Input
                      type="date"
                      value={activeEngagement.startDate ?? ''}
                      onChange={(e) =>
                        patchEngagement(activeEngagement.id, { startDate: e.target.value || undefined })
                      }
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      End Date
                    </span>
                    <Input
                      type="date"
                      value={activeEngagement.endDate ?? ''}
                      onChange={(e) =>
                        patchEngagement(activeEngagement.id, { endDate: e.target.value || undefined })
                      }
                      className="h-8 bg-background font-mono text-xs"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Next Action
                  </span>
                  <Input
                    value={activeEngagement.nextAction}
                    onChange={(e) => patchEngagement(activeEngagement.id, { nextAction: e.target.value })}
                    placeholder="Concrete next commercial step…"
                    className="h-8 bg-background text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                  <Textarea
                    rows={4}
                    value={activeEngagement.notes}
                    onChange={(e) => patchEngagement(activeEngagement.id, { notes: e.target.value })}
                    placeholder="Scope, milestones, commercial context…"
                    className="bg-background text-xs"
                  />
                </label>
              </div>
            ) : (
              <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
                <BriefcaseBusiness className="mb-2 size-5 opacity-60" aria-hidden="true" />
                Select an engagement to inspect and edit inline.
              </div>
            )
          ) : activeAgreement ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Agreement Inspector
                </span>
                <InspectorDeleteControl
                  itemId={activeAgreement.id}
                  itemName={activeAgreement.title}
                  confirmId={confirmDeleteId}
                  setConfirmId={setConfirmDeleteId}
                  onDelete={() => removeAgreement(activeAgreement.id)}
                />
              </div>

              <input
                aria-label="Agreement title"
                value={activeAgreement.title}
                onChange={(e) => patchAgreement(activeAgreement.id, { title: e.target.value })}
                className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
              />

              {/* Status Pills */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                <div className="flex flex-wrap gap-1">
                  {AGREEMENT_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchAgreement(activeAgreement.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeAgreement.status === st
                          ? agreementStatusTone(st)
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Type</span>
                  <select
                    value={activeAgreement.type}
                    onChange={(e) =>
                      patchAgreement(activeAgreement.id, { type: e.target.value as BusinessAgreement['type'] })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    {AGREEMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Value €
                  </span>
                  <Input
                    type="number"
                    min={0}
                    value={activeAgreement.valueEur ?? ''}
                    onChange={(e) =>
                      patchAgreement(activeAgreement.id, {
                        valueEur: e.target.value === '' ? undefined : Number(e.target.value) || 0,
                      })
                    }
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Date</span>
                  <Input
                    type="date"
                    value={activeAgreement.date}
                    onChange={(e) => patchAgreement(activeAgreement.id, { date: e.target.value })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Expires On
                  </span>
                  <Input
                    type="date"
                    value={activeAgreement.expiresOn ?? ''}
                    onChange={(e) =>
                      patchAgreement(activeAgreement.id, { expiresOn: e.target.value || undefined })
                    }
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Client</span>
                  <select
                    value={activeAgreement.clientId ?? ''}
                    onChange={(e) =>
                      patchAgreement(activeAgreement.id, { clientId: e.target.value || undefined })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    <option value="">No client</option>
                    {data.clients.map((client) => (
                      <option key={client.id} value={client.id}>
                        {client.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Engagement
                  </span>
                  <select
                    value={activeAgreement.engagementId ?? ''}
                    onChange={(e) =>
                      patchAgreement(activeAgreement.id, { engagementId: e.target.value || undefined })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    <option value="">No engagement</option>
                    {data.engagements.map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        {eng.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Linked Source Note
                  </span>
                  <select
                    value={activeAgreement.noteId !== undefined ? String(activeAgreement.noteId) : ''}
                    onChange={(e) =>
                      patchAgreement(activeAgreement.id, {
                        noteId: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    <option value="">No linked note</option>
                    {notes.map((note) => (
                      <option key={note.id} value={String(note.id)}>
                        {note.title || `Note ${note.id}`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {activeAgreement.noteId !== undefined && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full text-xs"
                  onClick={() => onOpenNote(activeAgreement.noteId!)}
                >
                  <ScrollText className="size-3.5" aria-hidden="true" />
                  Open Source Note
                </Button>
              )}

              <label className="block space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                <Textarea
                  rows={4}
                  value={activeAgreement.notes}
                  onChange={(e) => patchAgreement(activeAgreement.id, { notes: e.target.value })}
                  placeholder="Key clauses, renewal terms, redlines…"
                  className="bg-background text-xs"
                />
              </label>
            </div>
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <ScrollText className="mb-2 size-5 opacity-60" aria-hidden="true" />
              Select an agreement to inspect and edit inline.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// ── 4. Billing & Reconciliation Studio ───────────────────────────────────────

export function BusinessReconciliationView({ data: workspace }: WorkspaceViewProps) {
  const [data, setData] = useBusinessAdminStore();
  const [books] = useEuerStore();
  const [timeEntries] = useTimeEntriesStore();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(() => data.reconciliation[0]?.id ?? null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Inline quick-add state
  const [newCounterparty, setNewCounterparty] = useState('');
  const [newRef, setNewRef] = useState('');
  const [newSourceType, setNewSourceType] = useState<ReconciliationItem['sourceType']>('Bank');
  const [newAmountEur, setNewAmountEur] = useState('');

  const allInvoices = useMemo(() => extractInvoices(workspace.notes), [workspace.notes]);
  const captured = useMemo(
    () => new Set(data.reconciliation.map((item) => `${item.sourceType}:${item.sourceRef}`)),
    [data.reconciliation],
  );
  const uncapturedExpenses = useMemo(
    () => books.expenses.filter((item) => !captured.has(`Expense:${item.id}`)),
    [books.expenses, captured],
  );
  const uncapturedInvoices = useMemo(
    () => allInvoices.filter((item) => !captured.has(`Invoice:${item.invoice.number}`)),
    [allInvoices, captured],
  );

  // Live financial summary from real stores
  const unpaidInvoices = allInvoices.filter((item) => item.invoice.status !== 'paid');
  const outstandingEur = unpaidInvoices.reduce((sum, item) => sum + computeTotals(item.invoice).gross, 0);
  const totalInvoicedEur = allInvoices.reduce((sum, item) => sum + computeTotals(item.invoice).gross, 0);
  const unbilledEntries = timeEntries.filter((entry) => entry.billable && !entry.billed);
  const unbilledEur = unbilledEntries.reduce((sum, entry) => sum + entryAmountEur(entry), 0);
  const totalExpensesEur = books.expenses.reduce((sum, item) => sum + expenseGross(item), 0);
  const unmatchedItems = data.reconciliation.filter((item) => item.status === 'Unmatched');
  const unmatchedEur = unmatchedItems.reduce((sum, item) => sum + item.amountEur, 0);
  const matchedOrReviewedCount = data.reconciliation.length - unmatchedItems.length;

  const needle = query.trim().toLowerCase();
  const visibleQueue = useMemo(
    () =>
      [...data.reconciliation]
        .filter(
          (item) =>
            (statusFilter === 'all' || item.status === statusFilter) &&
            matches(needle, item.counterparty, item.sourceRef, item.sourceType, item.evidence, item.notes),
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [data.reconciliation, statusFilter, needle],
  );

  const activeItem = useMemo(() => {
    if (selectedId) {
      const found = data.reconciliation.find((item) => item.id === selectedId);
      if (found) return found;
    }
    return visibleQueue[0] ?? data.reconciliation[0] ?? null;
  }, [data.reconciliation, visibleQueue, selectedId]);

  const queueItem = (item: ReconciliationItem) => {
    setData((current) => ({ ...current, reconciliation: [item, ...current.reconciliation] }));
    setSelectedId(item.id);
    setConfirmDeleteId(null);
  };

  const addQuickItem = () => {
    const counterparty = newCounterparty.trim();
    const ref = newRef.trim() || counterparty;
    if (!ref) return;
    const amountEur = Math.max(0, Number(newAmountEur) || 0);
    queueItem({
      id: newBusinessAdminId('reconciliation'),
      sourceType: newSourceType,
      sourceRef: ref,
      date: today(),
      counterparty: counterparty || ref,
      amountEur,
      status: 'Unmatched',
      evidence: '',
      notes: '',
    });
    setNewCounterparty('');
    setNewRef('');
    setNewAmountEur('');
  };

  const captureExpense = (item: ExpenseRecord) =>
    queueItem({
      id: newBusinessAdminId('reconciliation'),
      sourceType: 'Expense',
      sourceRef: item.id,
      date: item.date,
      counterparty: item.vendor,
      amountEur: expenseGross(item),
      status: 'Unmatched',
      evidence: '',
      notes: item.description,
    });

  const captureInvoice = (item: ReturnType<typeof extractInvoices>[number]) =>
    queueItem({
      id: newBusinessAdminId('reconciliation'),
      sourceType: 'Invoice',
      sourceRef: item.invoice.number,
      date: item.invoice.date,
      counterparty: item.invoice.clientName,
      amountEur: computeTotals(item.invoice).gross,
      status: 'Unmatched',
      evidence: `Note ${item.noteId}`,
      notes: '',
    });

  const patchItem = (id: string, patch: Partial<ReconciliationItem>) => {
    setData((current) => ({
      ...current,
      reconciliation: current.reconciliation.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeItem = (id: string) => {
    setData((current) => ({
      ...current,
      reconciliation: current.reconciliation.filter((item) => item.id !== id),
    }));
    if (selectedId === id) {
      setSelectedId(data.reconciliation.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  return (
    <div
      data-testid="business-reconciliation-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Top Studio Header */}
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              unmatchedItems.length > 0 ? 'bg-warning' : 'bg-success',
            )}
          />
          <Receipt className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">Billing &amp; Reconciliation</h1>
          <span className="hidden rounded-full bg-surface-2 px-2 py-px font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
            {unmatchedItems.length} unmatched · {matchedOrReviewedCount} reconciled
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {uncapturedExpenses.length + uncapturedInvoices.length} uncaptured source
          {uncapturedExpenses.length + uncapturedInvoices.length === 1 ? '' : 's'}
        </span>
      </header>

      {/* Live Financial Summary Strip */}
      <section className="shrink-0 border-b border-border bg-surface/20 px-4 py-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>Outstanding Invoices</span>
              <span className="font-mono text-[10px]">{unpaidInvoices.length} unpaid</span>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              {formatEur(outstandingEur)}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {formatEur(totalInvoicedEur)} total across {allInvoices.length} invoice
              {allInvoices.length === 1 ? '' : 's'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>Unbilled Time</span>
              <span className="font-mono text-[10px]">{unbilledEntries.length} entries</span>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              {formatEur(unbilledEur)}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {timeEntries.length} total logged time entr{timeEntries.length === 1 ? 'y' : 'ies'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>Books Expenses</span>
              <span className="font-mono text-[10px]">{books.expenses.length} records</span>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
              {formatEur(totalExpensesEur)}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {uncapturedExpenses.length} not yet queued
            </div>
          </div>

          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>Unmatched Queue</span>
              <span className="font-mono text-[10px]">
                {matchedOrReviewedCount}/{data.reconciliation.length} done
              </span>
            </div>
            <div
              className={cn(
                'mt-1 font-mono text-lg font-semibold tabular-nums',
                unmatchedItems.length > 0 ? 'text-warning' : 'text-success',
              )}
            >
              {formatEur(unmatchedEur)}
            </div>
            <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
              {data.reconciliation.length > 0 && (
                <div
                  className="bg-success transition-all"
                  style={{ width: `${(matchedOrReviewedCount / data.reconciliation.length) * 100}%` }}
                />
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Pane Split */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* LEFT CANVAS */}
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <div className="space-y-4">
            {/* Inline Quick-Add Reconciliation Item Bar */}
            <div className="rounded-xl border border-border bg-surface/35 p-3">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_110px_110px_auto]">
                <Input
                  value={newCounterparty}
                  onChange={(e) => setNewCounterparty(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addQuickItem();
                    }
                  }}
                  placeholder="Counterparty (e.g. Hetzner, Client GmbH)…"
                  aria-label="New reconciliation counterparty"
                  className="h-8 bg-background text-xs"
                />
                <Input
                  value={newRef}
                  onChange={(e) => setNewRef(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addQuickItem();
                    }
                  }}
                  placeholder="Reference (e.g. SEPA-0421)…"
                  aria-label="New reconciliation reference"
                  className="h-8 bg-background font-mono text-xs"
                />
                <select
                  aria-label="Reconciliation source type"
                  value={newSourceType}
                  onChange={(e) => setNewSourceType(e.target.value as ReconciliationItem['sourceType'])}
                  className={SELECT_CLASS}
                >
                  {(['Bank', 'Expense', 'Invoice', 'Other'] as const).map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={newAmountEur}
                  onChange={(e) => setNewAmountEur(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addQuickItem();
                    }
                  }}
                  placeholder="Amount €"
                  aria-label="Reconciliation amount in EUR"
                  className="h-8 bg-background font-mono text-xs"
                />
                <Button
                  size="sm"
                  className="h-8"
                  disabled={!newCounterparty.trim() && !newRef.trim()}
                  onClick={addQuickItem}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Queue
                </Button>
              </div>
            </div>

            {/* Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/40 p-0.5">
                {(['all', ...RECONCILIATION_STATUSES] as const).map((st) => {
                  const count =
                    st === 'all'
                      ? data.reconciliation.length
                      : data.reconciliation.filter((item) => item.status === st).length;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={cn(
                        'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                        statusFilter === st
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st === 'all' ? 'All' : st}{' '}
                      <span className="font-mono text-[10px] opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter reconciliation queue…"
                  aria-label="Filter reconciliation queue"
                  className="h-8 bg-background pl-8 text-xs"
                />
              </div>
            </div>

            {/* Queue List */}
            {visibleQueue.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                <Landmark className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                <div className="text-sm font-medium text-foreground">
                  {data.reconciliation.length === 0 ? 'Reconciliation queue is empty' : 'Nothing matches filter'}
                </div>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Add a bank line above or pull an uncaptured Books expense or invoice into the queue below.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/30">
                {visibleQueue.map((item) => {
                  const selected = activeItem?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedId(item.id);
                        setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedId(item.id);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors',
                        selected ? 'bg-primary/10' : 'hover:bg-surface/70',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="shrink-0 rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-foreground">
                            {item.sourceType}
                          </span>
                          <span className="truncate text-xs font-semibold text-foreground">
                            {item.counterparty || item.sourceRef}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="font-mono">{item.date}</span>
                          <span className="font-mono">{item.sourceRef}</span>
                          {item.evidence && <span className="truncate">· Receipt: {item.evidence}</span>}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                          {formatEur(item.amountEur)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            patchItem(item.id, { status: cycleIn(RECONCILIATION_STATUSES, item.status) });
                          }}
                          title="Click to cycle reconciliation status"
                          aria-label={`Cycle status for ${item.counterparty || item.sourceRef} (currently ${item.status})`}
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                            reconciliationStatusTone(item.status),
                          )}
                        >
                          {item.status}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Uncaptured Books Expenses & Note Invoices */}
            {(uncapturedExpenses.length > 0 || uncapturedInvoices.length > 0) && (
              <div className="overflow-hidden rounded-xl border border-border bg-surface/25">
                <div className="flex items-center justify-between border-b border-border px-3.5 py-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Uncaptured Accounting Sources
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {uncapturedExpenses.length} expenses · {uncapturedInvoices.length} invoices
                  </span>
                </div>
                <div className="divide-y divide-border/70">
                  {uncapturedExpenses.map((exp) => (
                    <div
                      key={exp.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">Expense · {exp.vendor}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {exp.date} · {formatEur(expenseGross(exp))}
                        </div>
                      </div>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => captureExpense(exp)}>
                        <Plus className="size-3.5" aria-hidden="true" />
                        Queue
                      </Button>
                    </div>
                  ))}
                  {uncapturedInvoices.map((inv) => (
                    <div
                      key={`${inv.noteId}-${inv.invoice.number}`}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">
                          Invoice {inv.invoice.number} · {inv.invoice.clientName}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {inv.invoice.date} · {formatEur(computeTotals(inv.invoice).gross)}
                        </div>
                      </div>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => captureInvoice(inv)}>
                        <Plus className="size-3.5" aria-hidden="true" />
                        Queue
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </main>

        {/* RIGHT LIVE INSPECTOR */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-surface/25 p-4 lg:w-80 lg:border-t-0 lg:border-l xl:w-96">
          {activeItem ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Reconciliation Inspector
                </span>
                <InspectorDeleteControl
                  itemId={activeItem.id}
                  itemName={activeItem.counterparty || activeItem.sourceRef}
                  confirmId={confirmDeleteId}
                  setConfirmId={setConfirmDeleteId}
                  onDelete={() => removeItem(activeItem.id)}
                  consequence="Source expense or invoice in Books remains untouched."
                />
              </div>

              <input
                aria-label="Counterparty"
                value={activeItem.counterparty}
                onChange={(e) => patchItem(activeItem.id, { counterparty: e.target.value })}
                placeholder="Counterparty name"
                className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
              />

              {/* Status Pills */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                <div className="flex flex-wrap gap-1">
                  {RECONCILIATION_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchItem(activeItem.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeItem.status === st
                          ? reconciliationStatusTone(st)
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Source</span>
                  <select
                    value={activeItem.sourceType}
                    onChange={(e) =>
                      patchItem(activeItem.id, {
                        sourceType: e.target.value as ReconciliationItem['sourceType'],
                      })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    {(['Bank', 'Expense', 'Invoice', 'Other'] as const).map((src) => (
                      <option key={src} value={src}>
                        {src}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Amount €
                  </span>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={activeItem.amountEur || ''}
                    onChange={(e) => patchItem(activeItem.id, { amountEur: Number(e.target.value) || 0 })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Date</span>
                  <Input
                    type="date"
                    value={activeItem.date}
                    onChange={(e) => patchItem(activeItem.id, { date: e.target.value })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Reference
                  </span>
                  <Input
                    value={activeItem.sourceRef}
                    onChange={(e) => patchItem(activeItem.id, { sourceRef: e.target.value })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Evidence / Receipt
                  </span>
                  <Input
                    value={activeItem.evidence}
                    onChange={(e) => patchItem(activeItem.id, { evidence: e.target.value })}
                    placeholder="Receipt ID, PDF path, note ref…"
                    className="h-8 bg-background text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                <Textarea
                  rows={4}
                  value={activeItem.notes}
                  onChange={(e) => patchItem(activeItem.id, { notes: e.target.value })}
                  placeholder="Reconciliation context, VAT notes, bank statement match…"
                  className="bg-background text-xs"
                />
              </label>
            </div>
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <Receipt className="mb-2 size-5 opacity-60" aria-hidden="true" />
              Select a reconciliation item to inspect and edit inline.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// ── 5. Tax & Legal Obligations Studio ────────────────────────────────────────

type UrgencyBucket = 'all' | 'overdue' | 'due-soon' | 'upcoming' | 'done';

export function BusinessObligationsView() {
  const [data, setData] = useBusinessAdminStore();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyBucket>('all');
  const [selectedId, setSelectedId] = useState<string | null>(() => data.obligations[0]?.id ?? null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Inline quick-add state
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<BusinessObligation['type']>('Tax filing');
  const [newDueDate, setNewDueDate] = useState(() => today());

  const date = today();
  const dueSoonCutoff = addDaysIso(date, 14);
  const needle = query.trim().toLowerCase();

  const bucketOf = (item: BusinessObligation): Exclude<UrgencyBucket, 'all'> => {
    if (['Submitted', 'Accepted', 'Not applicable'].includes(item.status)) return 'done';
    if (item.dueDate && item.dueDate < date) return 'overdue';
    if (item.dueDate && item.dueDate <= dueSoonCutoff) return 'due-soon';
    return 'upcoming';
  };

  const counts = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    let upcoming = 0;
    let done = 0;
    for (const item of data.obligations) {
      const b = bucketOf(item);
      if (b === 'overdue') overdue++;
      else if (b === 'due-soon') dueSoon++;
      else if (b === 'upcoming') upcoming++;
      else done++;
    }
    return { overdue, dueSoon, upcoming, done };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.obligations, date, dueSoonCutoff]);

  const visibleObligations = useMemo(
    () =>
      [...data.obligations]
        .filter((item) => {
          if (statusFilter !== 'all' && item.status !== statusFilter) return false;
          if (urgencyFilter !== 'all' && bucketOf(item) !== urgencyFilter) return false;
          return matches(needle, item.title, item.authority, item.type, item.reference, item.notes);
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.obligations, statusFilter, urgencyFilter, needle, date, dueSoonCutoff],
  );

  const activeObligation = useMemo(() => {
    if (selectedId) {
      const found = data.obligations.find((item) => item.id === selectedId);
      if (found) return found;
    }
    return visibleObligations[0] ?? data.obligations[0] ?? null;
  }, [data.obligations, visibleObligations, selectedId]);

  const addObligationInline = () => {
    const title = newTitle.trim();
    if (!title || !newDueDate) return;
    const next: BusinessObligation = {
      id: newBusinessAdminId('obligation'),
      type: newType,
      title,
      authority: '',
      dueDate: newDueDate,
      status: 'Open',
      reference: '',
      notes: '',
    };
    setData((current) => ({ ...current, obligations: [...current.obligations, next] }));
    setSelectedId(next.id);
    setNewTitle('');
    setConfirmDeleteId(null);
  };

  const patchObligation = (id: string, patch: Partial<BusinessObligation>) => {
    setData((current) => ({
      ...current,
      obligations: current.obligations.map((item) => {
        if (item.id !== id) return item;
        const nextStatus = patch.status ?? item.status;
        const autoSubmitted =
          (nextStatus === 'Submitted' || nextStatus === 'Accepted') &&
          !item.submittedOn &&
          patch.submittedOn === undefined
            ? date
            : undefined;
        return {
          ...item,
          ...patch,
          ...(autoSubmitted ? { submittedOn: autoSubmitted } : {}),
        };
      }),
    }));
  };

  const advanceObligationStatus = (item: BusinessObligation) => {
    const nextStatus = OBLIGATION_PROGRESSION.includes(item.status)
      ? cycleIn(OBLIGATION_PROGRESSION, item.status)
      : 'Open';
    patchObligation(item.id, { status: nextStatus });
  };

  const removeObligation = (id: string) => {
    setData((current) => ({
      ...current,
      obligations: current.obligations.filter((item) => item.id !== id),
    }));
    if (selectedId === id) {
      setSelectedId(data.obligations.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const toggleUrgency = (bucket: Exclude<UrgencyBucket, 'all'>) => {
    setUrgencyFilter((cur) => (cur === bucket ? 'all' : bucket));
  };

  return (
    <div
      data-testid="business-obligations-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Top Studio Header */}
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              counts.overdue > 0 ? 'bg-destructive' : counts.dueSoon > 0 ? 'bg-warning' : 'bg-success',
            )}
          />
          <Landmark className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">Tax &amp; Legal Obligations</h1>
          <span className="hidden rounded-full bg-surface-2 px-2 py-px font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
            {data.obligations.length} tracked · {counts.overdue} overdue
          </span>
        </div>
        {urgencyFilter !== 'all' && (
          <button
            type="button"
            onClick={() => setUrgencyFilter('all')}
            className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
          >
            Clear urgency filter
          </button>
        )}
      </header>

      {/* Urgency KPI Strip */}
      <section className="shrink-0 border-b border-border bg-surface/20 px-4 py-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(
            [
              {
                key: 'overdue',
                label: 'Overdue',
                value: counts.overdue,
                detail: 'Past due date',
                tone: counts.overdue > 0 ? 'text-destructive' : 'text-foreground',
                Icon: AlertTriangle,
              },
              {
                key: 'due-soon',
                label: 'Due Soon',
                value: counts.dueSoon,
                detail: 'Within 14 days',
                tone: counts.dueSoon > 0 ? 'text-warning' : 'text-foreground',
                Icon: Clock,
              },
              {
                key: 'upcoming',
                label: 'Upcoming',
                value: counts.upcoming,
                detail: 'Scheduled later',
                tone: 'text-primary',
                Icon: CalendarClock,
              },
              {
                key: 'done',
                label: 'Filed / Done',
                value: counts.done,
                detail: 'Submitted or accepted',
                tone: 'text-success',
                Icon: CheckCircle2,
              },
            ] as const
          ).map(({ key, label, value, detail, tone, Icon }) => {
            const active = urgencyFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleUrgency(key)}
                className={cn(
                  'rounded-xl border p-3 text-left transition-colors',
                  active
                    ? 'border-primary/40 bg-primary/10 ring-1 ring-primary/20'
                    : 'border-border bg-background/80 hover:bg-surface/60',
                )}
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>{label}</span>
                  <Icon className={cn('size-3.5', tone)} aria-hidden="true" />
                </div>
                <div className={cn('mt-1 font-mono text-lg font-semibold tabular-nums', tone)}>{value}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{detail}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main 2-Pane Split */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* LEFT CANVAS */}
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <div className="space-y-4">
            {/* Inline Quick-Add Bar */}
            <div className="rounded-xl border border-border bg-surface/35 p-3">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1.8fr)_140px_145px_auto]">
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addObligationInline();
                    }
                  }}
                  placeholder="Add filing or obligation (e.g. USt-Voranmeldung Q2, IHK renewal)…"
                  aria-label="New obligation title"
                  className="h-8 bg-background text-xs"
                />
                <select
                  aria-label="New obligation type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as BusinessObligation['type'])}
                  className={SELECT_CLASS}
                >
                  {OBLIGATION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <Input
                  type="date"
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  aria-label="New obligation due date"
                  className="h-8 bg-background font-mono text-xs"
                />
                <Button
                  size="sm"
                  className="h-8"
                  disabled={!newTitle.trim() || !newDueDate}
                  onClick={addObligationInline}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add
                </Button>
              </div>
            </div>

            {/* Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/40 p-0.5">
                {(['all', ...OBLIGATION_STATUSES] as const).map((st) => {
                  const count =
                    st === 'all'
                      ? data.obligations.length
                      : data.obligations.filter((item) => item.status === st).length;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={cn(
                        'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                        statusFilter === st
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st === 'all' ? 'All' : st}{' '}
                      <span className="font-mono text-[10px] opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter obligations…"
                  aria-label="Filter obligations"
                  className="h-8 bg-background pl-8 text-xs"
                />
              </div>
            </div>

            {/* Interactive Timeline List */}
            {visibleObligations.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                <Landmark className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                <div className="text-sm font-medium text-foreground">
                  {data.obligations.length === 0 ? 'No obligations tracked' : 'No obligations match'}
                </div>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Track tax filings, insurance renewals, registrations, and compliance deadlines above.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/30">
                {visibleObligations.map((item) => {
                  const selected = activeObligation?.id === item.id;
                  const bucket = bucketOf(item);
                  const stepIdx = OBLIGATION_PROGRESSION.indexOf(item.status);
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedId(item.id);
                        setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedId(item.id);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors',
                        selected ? 'bg-primary/10' : 'hover:bg-surface/70',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span
                          className={cn(
                            'mt-1.5 size-2 shrink-0 rounded-full',
                            bucket === 'overdue'
                              ? 'bg-destructive'
                              : bucket === 'due-soon'
                                ? 'bg-warning'
                                : bucket === 'done'
                                  ? 'bg-success'
                                  : 'bg-primary',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-foreground">{item.title}</span>
                            <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium text-foreground">
                              {item.type}
                            </span>
                            {bucket === 'overdue' && (
                              <span className="rounded border border-destructive/30 bg-destructive/15 px-1.5 py-px text-[10px] font-semibold text-destructive">
                                Overdue
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="font-mono">Due {item.dueDate}</span>
                            {item.authority && <span>· {item.authority}</span>}
                            {blockLabel(item.blockId) && <span>· {blockLabel(item.blockId)}</span>}
                            {item.reference && <span className="font-mono">· {item.reference}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        {/* Mini 4-step lifecycle indicator */}
                        <div className="hidden items-center gap-0.5 sm:flex" aria-hidden="true">
                          {OBLIGATION_PROGRESSION.map((step, idx) => (
                            <span
                              key={step}
                              className={cn(
                                'h-1.5 w-3 rounded-full',
                                stepIdx >= idx ? 'bg-primary' : 'bg-surface-2',
                              )}
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            advanceObligationStatus(item);
                          }}
                          title="Click to progress status (Open → Prepared → Submitted → Accepted)"
                          aria-label={`Progress status for ${item.title} (currently ${item.status})`}
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                            obligationStatusTone(item.status),
                          )}
                        >
                          {item.status}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT LIVE INSPECTOR */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-surface/25 p-4 lg:w-80 lg:border-t-0 lg:border-l xl:w-96">
          {activeObligation ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Obligation Inspector
                </span>
                <InspectorDeleteControl
                  itemId={activeObligation.id}
                  itemName={activeObligation.title}
                  confirmId={confirmDeleteId}
                  setConfirmId={setConfirmDeleteId}
                  onDelete={() => removeObligation(activeObligation.id)}
                  consequence="Any linked day-block deadline disappears from the planner."
                />
              </div>

              <input
                aria-label="Obligation title"
                value={activeObligation.title}
                onChange={(e) => patchObligation(activeObligation.id, { title: e.target.value })}
                className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
              />

              {/* Status Progression Pills */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Filing Lifecycle
                </div>
                <div className="flex flex-wrap gap-1">
                  {OBLIGATION_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchObligation(activeObligation.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeObligation.status === st
                          ? obligationStatusTone(st)
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Type</span>
                  <select
                    value={activeObligation.type}
                    onChange={(e) =>
                      patchObligation(activeObligation.id, {
                        type: e.target.value as BusinessObligation['type'],
                      })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    {OBLIGATION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Due Date
                  </span>
                  <Input
                    type="date"
                    value={activeObligation.dueDate}
                    onChange={(e) => patchObligation(activeObligation.id, { dueDate: e.target.value })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Authority / Counterparty
                  </span>
                  <Input
                    value={activeObligation.authority}
                    onChange={(e) => patchObligation(activeObligation.id, { authority: e.target.value })}
                    placeholder="Finanzamt, IHK, Insurer…"
                    className="h-8 bg-background text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Submitted On
                  </span>
                  <Input
                    type="date"
                    value={activeObligation.submittedOn ?? ''}
                    onChange={(e) =>
                      patchObligation(activeObligation.id, { submittedOn: e.target.value || undefined })
                    }
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Day Block
                  </span>
                  <select
                    value={activeObligation.blockId ?? ''}
                    onChange={(e) =>
                      patchObligation(activeObligation.id, {
                        blockId: (e.target.value || undefined) as BusinessObligation['blockId'],
                      })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    <option value="">Unblocked</option>
                    {DAY_BLOCKS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Reference / Transfer Ticket
                  </span>
                  <Input
                    value={activeObligation.reference}
                    onChange={(e) => patchObligation(activeObligation.id, { reference: e.target.value })}
                    placeholder="ELSTER Transferticket, policy #…"
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                <Textarea
                  rows={4}
                  value={activeObligation.notes}
                  onChange={(e) => patchObligation(activeObligation.id, { notes: e.target.value })}
                  placeholder="Checklist, Steuerberater instructions, evidence links…"
                  className="bg-background text-xs"
                />
              </label>
            </div>
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <Landmark className="mb-2 size-5 opacity-60" aria-hidden="true" />
              Select an obligation to inspect and edit inline.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// ── 6. Correspondence & Admin Ops Studio ─────────────────────────────────────

export function BusinessOperationsView() {
  const [data, setData] = useBusinessAdminStore();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'Inbound' | 'Outbound'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(() => data.correspondence[0]?.id ?? null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Inline quick-add correspondence state
  const [newSubject, setNewSubject] = useState('');
  const [newDirection, setNewDirection] = useState<BusinessCorrespondence['direction']>('Inbound');
  const [newPartyType, setNewPartyType] = useState<BusinessCorrespondence['counterpartyType']>('Authority');
  const [newDueDate, setNewDueDate] = useState('');

  const date = today();
  const needle = query.trim().toLowerCase();

  const counterpartyName = (item: BusinessCorrespondence) => {
    if (!item.counterpartyId) return item.counterpartyType;
    const match =
      data.clients.find((client) => client.id === item.counterpartyId) ??
      data.vendors.find((vendor) => vendor.id === item.counterpartyId);
    return match ? `${item.counterpartyType} · ${match.name}` : item.counterpartyType;
  };

  const visibleCorrespondence = useMemo(
    () =>
      [...data.correspondence]
        .filter((item) => {
          if (statusFilter !== 'all' && item.status !== statusFilter) return false;
          if (directionFilter !== 'all' && item.direction !== directionFilter) return false;
          return matches(needle, item.subject, item.direction, item.counterpartyType, item.notes);
        })
        .sort((a, b) => b.date.localeCompare(a.date)),
    [data.correspondence, statusFilter, directionFilter, needle],
  );

  const activeLetter = useMemo(() => {
    if (selectedId) {
      const found = data.correspondence.find((item) => item.id === selectedId);
      if (found) return found;
    }
    return visibleCorrespondence[0] ?? data.correspondence[0] ?? null;
  }, [data.correspondence, visibleCorrespondence, selectedId]);

  const openCount = data.correspondence.filter((item) => item.status === 'Open').length;
  const waitingCount = data.correspondence.filter((item) => item.status === 'Waiting').length;
  const overdueReplyCount = data.correspondence.filter(
    (item) => ['Open', 'Waiting'].includes(item.status) && item.dueDate && item.dueDate < date,
  ).length;
  const resolvedCount = data.correspondence.filter(
    (item) => item.status === 'Answered' || item.status === 'Filed',
  ).length;

  const addCorrespondenceInline = () => {
    const subject = newSubject.trim();
    if (!subject) return;
    const next: BusinessCorrespondence = {
      id: newBusinessAdminId('correspondence'),
      direction: newDirection,
      counterpartyType: newPartyType,
      subject,
      date,
      dueDate: newDueDate || undefined,
      status: 'Open',
      notes: '',
    };
    setData((current) => ({ ...current, correspondence: [next, ...current.correspondence] }));
    setSelectedId(next.id);
    setNewSubject('');
    setNewDueDate('');
    setConfirmDeleteId(null);
  };

  const patchLetter = (id: string, patch: Partial<BusinessCorrespondence>) => {
    setData((current) => ({
      ...current,
      correspondence: current.correspondence.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeLetter = (id: string) => {
    setData((current) => ({
      ...current,
      correspondence: current.correspondence.filter((item) => item.id !== id),
    }));
    if (selectedId === id) {
      setSelectedId(data.correspondence.find((item) => item.id !== id)?.id ?? null);
    }
    setConfirmDeleteId(null);
  };

  const linkedCounterparties = activeLetter
    ? activeLetter.counterpartyType === 'Client'
      ? data.clients.map((c) => ({ id: c.id, name: c.name }))
      : activeLetter.counterpartyType === 'Vendor'
        ? data.vendors.map((v) => ({ id: v.id, name: v.name }))
        : []
    : [];

  return (
    <div
      data-testid="business-operations-studio"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Top Studio Header */}
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              overdueReplyCount > 0 ? 'bg-destructive' : openCount + waitingCount > 0 ? 'bg-warning' : 'bg-success',
            )}
          />
          <Mail className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <h1 className="truncate text-sm font-semibold text-foreground">Correspondence &amp; Admin Ops</h1>
          <span className="hidden rounded-full bg-surface-2 px-2 py-px font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
            {openCount} open · {waitingCount} waiting · {resolvedCount} answered/filed
          </span>
        </div>

        {/* Direction Quick Filter */}
        <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
          {(['all', 'Inbound', 'Outbound'] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => setDirectionFilter(dir)}
              className={cn(
                'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                directionFilter === dir
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {dir === 'all' ? 'All mail' : dir}
            </button>
          ))}
        </div>
      </header>

      {/* Compact Ops KPI Strip */}
      <section className="shrink-0 border-b border-border bg-surface/20 px-4 py-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Open</div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-primary">{openCount}</div>
          </div>
          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Waiting on Reply</div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-warning">{waitingCount}</div>
          </div>
          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Overdue Response</div>
            <div
              className={cn(
                'mt-1 font-mono text-lg font-semibold tabular-nums',
                overdueReplyCount > 0 ? 'text-destructive' : 'text-foreground',
              )}
            >
              {overdueReplyCount}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-background/80 p-3">
            <div className="text-[11px] font-medium text-muted-foreground">Answered / Filed</div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-success">{resolvedCount}</div>
          </div>
        </div>
      </section>

      {/* Main 2-Pane Split */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* LEFT CANVAS */}
        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <div className="space-y-4">
            {/* Inline Quick-Add Correspondence Bar */}
            <div className="rounded-xl border border-border bg-surface/35 p-3">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1.8fr)_110px_120px_135px_auto]">
                <Input
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCorrespondenceInline();
                    }
                  }}
                  placeholder="Log letter, notice, or admin thread (e.g. Finanzamt VAT inquiry)…"
                  aria-label="New correspondence subject"
                  className="h-8 bg-background text-xs"
                />
                <select
                  aria-label="Correspondence direction"
                  value={newDirection}
                  onChange={(e) => setNewDirection(e.target.value as BusinessCorrespondence['direction'])}
                  className={SELECT_CLASS}
                >
                  <option value="Inbound">Inbound</option>
                  <option value="Outbound">Outbound</option>
                </select>
                <select
                  aria-label="Correspondence party type"
                  value={newPartyType}
                  onChange={(e) =>
                    setNewPartyType(e.target.value as BusinessCorrespondence['counterpartyType'])
                  }
                  className={SELECT_CLASS}
                >
                  {(['Authority', 'Client', 'Vendor', 'Other'] as const).map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </select>
                <Input
                  type="date"
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  aria-label="Response due date"
                  title="Optional response deadline"
                  className="h-8 bg-background font-mono text-xs"
                />
                <Button size="sm" className="h-8" disabled={!newSubject.trim()} onClick={addCorrespondenceInline}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Log
                </Button>
              </div>
            </div>

            {/* Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center rounded-md border border-border bg-surface/40 p-0.5">
                {(['all', ...CORRESPONDENCE_STATUSES] as const).map((st) => {
                  const count =
                    st === 'all'
                      ? data.correspondence.length
                      : data.correspondence.filter((item) => item.status === st).length;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={cn(
                        'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                        statusFilter === st
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st === 'all' ? 'All' : st}{' '}
                      <span className="font-mono text-[10px] opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter correspondence…"
                  aria-label="Filter correspondence"
                  className="h-8 bg-background pl-8 text-xs"
                />
              </div>
            </div>

            {/* Interactive List */}
            {visibleCorrespondence.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface/20 p-10 text-center">
                <Mail className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
                <div className="text-sm font-medium text-foreground">
                  {data.correspondence.length === 0 ? 'No correspondence logged' : 'No correspondence matches'}
                </div>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Log incoming authority notices, client letters, and vendor replies above with optional response deadlines.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/30">
                {visibleCorrespondence.map((item) => {
                  const selected = activeLetter?.id === item.id;
                  const overdue =
                    ['Open', 'Waiting'].includes(item.status) && Boolean(item.dueDate) && item.dueDate! < date;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedId(item.id);
                        setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedId(item.id);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors',
                        selected ? 'bg-primary/10' : 'hover:bg-surface/70',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span
                          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground"
                          title={item.direction}
                        >
                          {item.direction === 'Inbound' ? (
                            <ArrowDownLeft className="size-3.5 text-primary" aria-hidden="true" />
                          ) : (
                            <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-foreground">{item.subject}</span>
                            {overdue && (
                              <span className="rounded border border-destructive/30 bg-destructive/15 px-1.5 py-px text-[10px] font-semibold text-destructive">
                                Overdue
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span>{counterpartyName(item)}</span>
                            <span className="font-mono">· {item.date}</span>
                            {item.dueDate && (
                              <span className={cn('font-mono', overdue && 'font-semibold text-destructive')}>
                                · reply by {item.dueDate}
                              </span>
                            )}
                            {blockLabel(item.blockId) && <span>· {blockLabel(item.blockId)}</span>}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          patchLetter(item.id, { status: cycleIn(CORRESPONDENCE_STATUSES, item.status) });
                        }}
                        title="Click to cycle correspondence status"
                        aria-label={`Cycle status for ${item.subject} (currently ${item.status})`}
                        className={cn(
                          'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-80',
                          correspondenceStatusTone(item.status),
                        )}
                      >
                        {item.status}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT LIVE INSPECTOR */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-border bg-surface/25 p-4 lg:w-80 lg:border-t-0 lg:border-l xl:w-96">
          {activeLetter ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Correspondence Inspector
                </span>
                <InspectorDeleteControl
                  itemId={activeLetter.id}
                  itemName={activeLetter.subject}
                  confirmId={confirmDeleteId}
                  setConfirmId={setConfirmDeleteId}
                  onDelete={() => removeLetter(activeLetter.id)}
                  consequence="Its response deadline disappears from the planner and calendar."
                />
              </div>

              <input
                aria-label="Correspondence subject"
                value={activeLetter.subject}
                onChange={(e) => patchLetter(activeLetter.id, { subject: e.target.value })}
                className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
              />

              {/* Status Pills */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Status</div>
                <div className="flex flex-wrap gap-1">
                  {CORRESPONDENCE_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => patchLetter(activeLetter.id, { status: st })}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        activeLetter.status === st
                          ? correspondenceStatusTone(st)
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {/* Direction Toggle */}
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Direction
                </div>
                <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                  {(['Inbound', 'Outbound'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => patchLetter(activeLetter.id, { direction: dir })}
                      className={cn(
                        'rounded px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                        activeLetter.direction === dir
                          ? 'bg-primary/15 text-primary'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Party Type
                  </span>
                  <select
                    value={activeLetter.counterpartyType}
                    onChange={(e) =>
                      patchLetter(activeLetter.id, {
                        counterpartyType: e.target.value as BusinessCorrespondence['counterpartyType'],
                        counterpartyId: undefined,
                      })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    {(['Authority', 'Client', 'Vendor', 'Other'] as const).map((pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ))}
                  </select>
                </label>

                {linkedCounterparties.length > 0 && (
                  <label className="col-span-2 space-y-1">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Linked {activeLetter.counterpartyType}
                    </span>
                    <select
                      value={activeLetter.counterpartyId ?? ''}
                      onChange={(e) =>
                        patchLetter(activeLetter.id, { counterpartyId: e.target.value || undefined })
                      }
                      className={cn(SELECT_CLASS, 'w-full')}
                    >
                      <option value="">Not linked</option>
                      {linkedCounterparties.map((party) => (
                        <option key={party.id} value={party.id}>
                          {party.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Date</span>
                  <Input
                    type="date"
                    value={activeLetter.date}
                    onChange={(e) => patchLetter(activeLetter.id, { date: e.target.value })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Response Due
                  </span>
                  <Input
                    type="date"
                    value={activeLetter.dueDate ?? ''}
                    onChange={(e) => patchLetter(activeLetter.id, { dueDate: e.target.value || undefined })}
                    className="h-8 bg-background font-mono text-xs"
                  />
                </label>

                <label className="col-span-2 space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Day Block
                  </span>
                  <select
                    value={activeLetter.blockId ?? ''}
                    onChange={(e) =>
                      patchLetter(activeLetter.id, {
                        blockId: (e.target.value || undefined) as BusinessCorrespondence['blockId'],
                      })
                    }
                    className={cn(SELECT_CLASS, 'w-full')}
                  >
                    <option value="">Unblocked</option>
                    {DAY_BLOCKS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Notes</span>
                <Textarea
                  rows={4}
                  value={activeLetter.notes}
                  onChange={(e) => patchLetter(activeLetter.id, { notes: e.target.value })}
                  placeholder="Summary, reference numbers, next steps…"
                  className="bg-background text-xs"
                />
              </label>
            </div>
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center text-center text-xs text-muted-foreground">
              <Mail className="mb-2 size-5 opacity-60" aria-hidden="true" />
              Select a correspondence record to inspect and edit inline.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
