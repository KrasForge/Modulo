import { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Scale,
  Send,
} from 'lucide-react';
import { Button, Progress, cn } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';

type BusinessTabId = 'clients' | 'contracts' | 'time_deliverables' | 'billing_handoff';

function initialTabFromView(currentView?: string): BusinessTabId {
  if (currentView === 'business-contracts' || currentView === 'business-obligations') {
    return 'contracts';
  }
  if (currentView === 'time' || currentView === 'business-operations') {
    return 'time_deliverables';
  }
  if (currentView === 'business-reconciliation') return 'billing_handoff';
  return 'clients';
}

const TABS: ReadonlyArray<{ id: BusinessTabId; label: string }> = [
  { id: 'clients', label: 'Clients & Engagements' },
  { id: 'contracts', label: 'Contracts & Obligations' },
  { id: 'time_deliverables', label: 'Time & Deliverables' },
  { id: 'billing_handoff', label: 'Billing & Finance Handoff' },
];

interface UnbilledLine {
  id: string;
  client: string;
  missionId: string;
  deliverable: string;
  hours: number;
  rateEur: number;
  billable: boolean;
  approved: boolean;
}

const INITIAL_UNBILLED: readonly UnbilledLine[] = [
  {
    id: 'ub-1',
    client: 'Helios Protocol AG',
    missionId: 'M-14',
    deliverable: 'p0–p4 CPG & Blind Lane Security Assurance',
    hours: 18.5,
    rateEur: 220,
    billable: true,
    approved: true,
  },
  {
    id: 'ub-2',
    client: 'Vektor Silicon GmbH',
    missionId: 'M-16',
    deliverable: 'SKY130 DMA CDC & SVA Verification Milestone',
    hours: 12.0,
    rateEur: 240,
    billable: true,
    approved: true,
  },
  {
    id: 'ub-3',
    client: 'Internal R&D',
    missionId: 'M-17',
    deliverable: 'Oikos Netcup Soak Instrumentation',
    hours: 6.5,
    rateEur: 0,
    billable: false,
    approved: false,
  },
];

export interface ZugferdHandoffDraft {
  invoiceNumber: string;
  client: string;
  netEur: number;
  vatEur: number;
  grossEur: number;
  beancountPosting: string;
  zugferdProfile: 'EN-16931 / XRechnung';
  gatePluginId: 'inbox.financial_commitment_gate';
  gateSigned: boolean;
}

/**
 * Generates a balanced double-entry Beancount posting + EN-16931 ZUGFeRD draft
 * from approved unbilled Mission hours, gated by `#053` `inbox.financial_commitment_gate` (`PR #169`).
 */
export function buildZugferdFinanceDraft(
  lines: readonly UnbilledLine[],
  invoiceNumber = 'INV-2026-0412',
): ZugferdHandoffDraft {
  const approved = lines.filter((l) => l.billable && l.approved);
  const netEur = Number(
    approved.reduce((sum, l) => sum + l.hours * l.rateEur, 0).toFixed(2),
  );
  const vatEur = Number((netEur * 0.19).toFixed(2));
  const grossEur = Number((netEur + vatEur).toFixed(2));
  const client = approved[0]?.client ?? 'Client';
  const today = new Date().toISOString().slice(0, 10);

  const beancountPosting = [
    `${today} * "${client}" "Invoice ${invoiceNumber} (ZUGFeRD EN-16931)"`,
    `  Assets:Receivables:Clients        ${grossEur.toFixed(2)} EUR`,
    `  Income:Consulting:Assurance      -${netEur.toFixed(2)} EUR`,
    `  Liabilities:Tax:VAT-Output       -${vatEur.toFixed(2)} EUR`,
  ].join('\n');

  return {
    invoiceNumber,
    client,
    netEur,
    vatEur,
    grossEur,
    beancountPosting,
    zugferdProfile: 'EN-16931 / XRechnung',
    gatePluginId: 'inbox.financial_commitment_gate',
    gateSigned: false,
  };
}

/**
 * 4-Tab Client & Business Ops Workbench (`PR #169`, §5.3).
 */
export function ClientBusinessOpsWorkbench({ currentView, navigateView }: WorkspaceViewProps) {
  const [activeTab, setActiveTab] = useState<BusinessTabId>(() => initialTabFromView(currentView));
  const [portalLink, setPortalLink] = useState<string | null>(null);
  const [draft, setDraft] = useState<ZugferdHandoffDraft | null>(null);
  const [handoffStatus, setHandoffStatus] = useState<string | null>(null);

  const approvedTotal = useMemo(
    () =>
      INITIAL_UNBILLED.filter((u) => u.billable && u.approved).reduce(
        (sum, u) => sum + u.hours * u.rateEur,
        0,
      ),
    [],
  );

  return (
    <div
      data-testid="client-business-ops-workbench"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
        <div
          role="tablist"
          aria-label="Client & Business Ops tabs"
          className="inline-flex items-center overflow-x-auto rounded-lg border border-border/80 bg-surface/60 p-0.5"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              data-testid={`biz-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'h-7 shrink-0 rounded-md px-2.5 text-xs font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <span className="hidden text-xs text-muted-foreground sm:inline">
          Approved unbilled: <strong className="text-foreground">€{approvedTotal.toFixed(0)}</strong>
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <main className="flex min-w-0 flex-col gap-5 text-xs">
            {/* TAB 1: Clients & Engagements (#148, #156, #160) */}
            {activeTab === 'clients' && (
              <section data-testid="biz-panel-clients" className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold tracking-tight text-foreground">
                    Clients &amp; Active Engagements
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setPortalLink(
                        `https://drop.modulo.local/intake/${Math.random().toString(36).slice(2, 10)}#key=age1q...`,
                      )
                    }
                    className="h-7 gap-1 text-xxs"
                  >
                    <Link2 className="size-3" />
                    <span>Generate Encrypted Drop Portal</span>
                  </Button>
                </div>

                {portalLink && (
                  <div className="rounded-xl border border-primary/40 bg-primary/5 p-3 font-mono text-xxs text-foreground">
                    One-time encrypted intake link: {portalLink}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    {
                      name: 'Helios Protocol AG',
                      scope: 'Multi-substrate Vault v3 Security Audit',
                      enclave: 'engagement_airgap',
                      burnPct: 68,
                      contact: 'Dr. L. Weber (CTO)',
                    },
                    {
                      name: 'Vektor Silicon GmbH',
                      scope: 'SKY130 DMA RTL Formal & CDC Review',
                      enclave: 'pdk_nda_airgap',
                      burnPct: 44,
                      contact: 'M. Lindner (Principal Silicon)',
                    },
                  ].map((c) => (
                    <div
                      key={c.name}
                      className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-foreground">{c.name}</div>
                          <div className="text-xxs text-muted-foreground">{c.scope}</div>
                        </div>
                        <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {c.enclave}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-xxs">
                          <span className="text-muted-foreground">Retainer burn</span>
                          <span className="tabular-nums font-medium">{c.burnPct}%</span>
                        </div>
                        <Progress value={c.burnPct} className="h-1.5" />
                      </div>
                      <div className="text-xxs text-muted-foreground">Contact: {c.contact}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 2: Contracts & Obligations (#123, #124) */}
            {activeTab === 'contracts' && (
              <section data-testid="biz-panel-contracts" className="space-y-4">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  Contracts, MNDA/SOW Lifecycle &amp; Semantic Redlines
                </h2>
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                  {[
                    {
                      doc: 'MSA + SOW-2026-09 (Helios Protocol AG)',
                      law: 'DE / Munich',
                      cap: '1x Fees Paid',
                      notice: '14d notice · No auto-renew',
                      redline: '§7.2 IP clause: background tooling carve-out verified',
                    },
                    {
                      doc: 'Mutual NDA-2026-14 (Vektor Silicon GmbH)',
                      law: 'DE / Frankfurt',
                      cap: 'PDK Confidentiality',
                      notice: 'Auto-renews in 28d (Alert)',
                      redline: '§4.1 Air-gap storage matches pdk_nda_airgap policy',
                    },
                  ].map((c) => (
                    <div key={c.doc} className="space-y-1.5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{c.doc}</span>
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xxs text-muted-foreground">
                          {c.law} · Cap: {c.cap}
                        </span>
                      </div>
                      <div className="text-xxs text-warning">{c.notice}</div>
                      <div className="rounded bg-background px-2.5 py-1.5 font-mono text-xxs text-muted-foreground">
                        Redline check (#124): {c.redline}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 3: Time & Deliverables */}
            {activeTab === 'time_deliverables' && (
              <section data-testid="biz-panel-time_deliverables" className="space-y-4">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  Focus &amp; Mission Hours Rollup
                </h2>
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                  {INITIAL_UNBILLED.map((line) => (
                    <div key={line.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xxs text-primary">{line.missionId}</span>
                          <span className="truncate font-medium text-foreground">
                            {line.deliverable}
                          </span>
                        </div>
                        <div className="text-xxs text-muted-foreground">{line.client}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 tabular-nums">
                        <span className="font-medium text-foreground">{line.hours.toFixed(1)}h</span>
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xxs font-medium',
                            line.billable
                              ? 'bg-success/15 text-success'
                              : 'bg-surface-2 text-muted-foreground',
                          )}
                        >
                          {line.billable ? `€${(line.hours * line.rateEur).toFixed(0)}` : 'Non-billable'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 4: Billing & Finance Handoff (#116 -> #053 -> Life -> Finance #109) */}
            {activeTab === 'billing_handoff' && (
              <section data-testid="biz-panel-billing_handoff" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold tracking-tight text-foreground">
                      ZUGFeRD / Beancount Finance Handoff
                    </h2>
                    <p className="text-muted-foreground">
                      Generates balanced EN-16931 e-invoice &amp; Beancount posting gated by #053 into Life → Finance.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    data-testid="generate-zugferd-draft-btn"
                    onClick={() => {
                      setDraft(buildZugferdFinanceDraft(INITIAL_UNBILLED));
                      setHandoffStatus(null);
                    }}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <FileSpreadsheet className="size-3.5" />
                    <span>Generate ZUGFeRD + Beancount Draft</span>
                  </Button>
                </div>

                {draft && (
                  <div
                    data-testid="zugferd-draft-card"
                    className="space-y-3 rounded-xl border border-border bg-surface/50 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-foreground">
                          {draft.invoiceNumber} · {draft.zugferdProfile}
                        </div>
                        <div className="text-xxs text-muted-foreground">
                          Net €{draft.netEur.toFixed(2)} + 19% VAT €{draft.vatEur.toFixed(2)} ={' '}
                          <strong className="text-foreground">Gross €{draft.grossEur.toFixed(2)}</strong>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-xxs font-medium',
                          draft.gateSigned
                            ? 'bg-success/15 text-success'
                            : 'bg-warning/15 text-warning',
                        )}
                      >
                        {draft.gateSigned
                          ? 'Signed #053 · Routed to Life → Finance'
                          : 'Awaiting #053 Financial Commitment Gate'}
                      </span>
                    </div>

                    <pre
                      data-testid="beancount-posting-preview"
                      className="overflow-x-auto rounded-lg border border-border bg-background p-3 font-mono text-xs text-foreground"
                    >
                      {draft.beancountPosting}
                    </pre>

                    <div className="flex flex-wrap items-center gap-2">
                      {!draft.gateSigned ? (
                        <Button
                          size="sm"
                          data-testid="approve-financial-gate-053-btn"
                          onClick={() => {
                            setDraft({ ...draft, gateSigned: true });
                            setHandoffStatus(
                              `Signed #053 (${draft.gatePluginId}) and queued ${draft.invoiceNumber} into Life → Finance (#109 Beancount ledger).`,
                            );
                          }}
                          className="h-8 gap-1.5 text-xs"
                        >
                          <KeyRound className="size-3.5" />
                          <span>Sign #053 Gate &amp; Handoff to Finance</span>
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigateView('books')}
                          className="h-8 gap-1.5 text-xs"
                        >
                          <Send className="size-3.5" />
                          <span>Open Life → Finance Books</span>
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {handoffStatus && (
                  <div
                    role="status"
                    data-testid="finance-handoff-status"
                    className="flex items-center gap-2 rounded-xl border border-success/40 bg-success/10 px-4 py-2.5 text-xs text-success"
                  >
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>{handoffStatus}</span>
                  </div>
                )}
              </section>
            )}
          </main>

          <aside className="flex min-w-0 flex-col gap-4 text-xs">
            <div className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Building2 className="size-4 text-primary" />
                <span>Practice Summary</span>
              </div>
              <dl className="space-y-1.5">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Active Clients</dt>
                  <dd className="font-medium">2</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Billable Hours</dt>
                  <dd className="tabular-nums font-medium">30.5h</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Unbilled Value</dt>
                  <dd className="tabular-nums font-semibold text-foreground">
                    €{approvedTotal.toFixed(0)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 rounded-xl border border-border bg-surface/50 p-4">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Scale className="size-3.5 text-primary" />
                <span>Sovereign Finance Boundary</span>
              </div>
              <p className="text-muted-foreground">
                Bookkeeping, GoBD Vault, and double-entry reconciliation live in{' '}
                <strong>Life → Finance</strong>. Billing handoffs always pass through{' '}
                <code>#053 inbox.financial_commitment_gate</code>.
              </p>
              <div className="flex items-center gap-1.5 text-xxs text-muted-foreground">
                <Clock className="size-3" />
                <span>Synced from Work &amp; Missions Focus Timer</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
