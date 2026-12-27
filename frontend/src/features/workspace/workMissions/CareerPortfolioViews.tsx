import { useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  FileText,
  GraduationCap,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Button, Checkbox, Progress, cn } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';
import type { TlpMarking } from './workMissionsModel';

type CareerTabId = 'proof_matrix' | 'advisories' | 'competency_dag' | 'cv_studio';

function initialTabFromView(currentView?: string): CareerTabId {
  if (currentView === 'career-projects') return 'proof_matrix';
  if (currentView === 'career-opportunities') return 'advisories';
  if (currentView === 'career-profiles') return 'competency_dag';
  return 'cv_studio';
}

const TABS: ReadonlyArray<{ id: CareerTabId; label: string }> = [
  { id: 'proof_matrix', label: 'Shipped Proof Matrix' },
  { id: 'advisories', label: 'Advisories & Publications' },
  { id: 'competency_dag', label: 'Competency & Study DAG' },
  { id: 'cv_studio', label: 'CV & Case-Study Studio' },
];

export interface ProofLedgerEntry {
  id: string;
  title: string;
  category: 'Mission' | 'ADR' | 'Benchmark' | 'Hardware';
  tlp: TlpMarking;
  receiptSha256: string;
  impact: string;
  date: string;
}

export const SHIPPED_PROOF_LEDGER: readonly ProofLedgerEntry[] = [
  {
    id: 'PR-160',
    title: 'Modulo Work & Missions Closed-World Perspective Architecture',
    category: 'Mission',
    tlp: 'TLP:CLEAR',
    receiptSha256: 'sha256:9b2d4e18c3a4f701',
    impact: '200-plugin closed-world taxonomy, PostgreSQL RLS opacity, 0 boundary lint warnings',
    date: '2026-12-27',
  },
  {
    id: 'ADR-0021',
    title: 'Logos Deductive Coprocessor & AOT Soufflé Custody Verification',
    category: 'ADR',
    tlp: 'TLP:CLEAR',
    receiptSha256: 'sha256:4e71a9c280b3d5f6',
    impact: 'Sub-20ms Datalog custody proof checking with non-vacuity Lean4 gate',
    date: '2026-12-21',
  },
  {
    id: 'HW-SKY130',
    title: 'SKY130 DMA Tile Deterministic Verilator Co-Sim & OpenSTA Sign-Off',
    category: 'Hardware',
    tlp: 'TLP:AMBER',
    receiptSha256: 'sha256:3c90e2b144a89d01',
    impact: 'Zero-divergence Laplace replay + < 2.1% PDN IR drop under NDA PDK',
    date: '2026-12-18',
  },
  {
    id: 'AUD-ENG19',
    title: 'Helios Protocol Vault v3 Cross-Tenant Isolation Audit',
    category: 'Mission',
    tlp: 'TLP:RED',
    receiptSha256: 'sha256:7f11c8a920d3e442',
    impact: 'Identified & patched critical cross-tenant attachment export bypass (embargoed)',
    date: '2026-12-15',
  },
];

export type CvExportOutcome =
  | { ok: true; typstSource: string; includedCount: number }
  | { ok: false; code: 'CustodyFirewallViolation'; blockedIds: string[]; message: string };

/**
 * Hermetic Typst PDF/A CV Compiler with fail-closed `TLP:CLEAR`-only custody firewall (`PR #169`).
 * Strictly refuses any `TLP:RED` or `TLP:AMBER` entry (parity with `PublicGardenCustodyTest`).
 */
export function compileTypstCvPortfolio(
  roleLens: string,
  selectedEntries: readonly ProofLedgerEntry[],
): CvExportOutcome {
  const blocked = selectedEntries.filter((e) => e.tlp !== 'TLP:CLEAR');
  if (blocked.length > 0) {
    return {
      ok: false,
      code: 'CustodyFirewallViolation',
      blockedIds: blocked.map((b) => b.id),
      message: `Typst CV export refused: ${blocked
        .map((b) => `${b.id} (${b.tlp})`)
        .join(', ')} violate TLP:CLEAR public export custody rules.`,
    };
  }
  const typstSource = [
    `#set document(title: "Curriculum Vitae — ${roleLens}")`,
    `= ${roleLens}`,
    '',
    '== Verified Shipped Proof Entries (TLP:CLEAR)',
    ...selectedEntries.map(
      (e) => `- *${e.title}* (${e.date}) — ${e.impact} \`[${e.receiptSha256}]\``,
    ),
  ].join('\n');
  return { ok: true, typstSource, includedCount: selectedEntries.length };
}

const ROLE_LENSES = [
  'Formal Verification & Systems Security',
  'RTL / Hardware Assurance',
  'Principal Distributed Systems',
];

/**
 * 4-Tab Career & Portfolio Workbench (`PR #169`, §5.4).
 */
export function CareerPortfolioWorkbench({ currentView }: WorkspaceViewProps) {
  const [activeTab, setActiveTab] = useState<CareerTabId>(() => initialTabFromView(currentView));
  const [roleLens, setRoleLens] = useState(ROLE_LENSES[0]);
  const [selectedIds, setSelectedIds] = useState<string[]>(['PR-160', 'ADR-0021']);
  const [exportOutcome, setExportOutcome] = useState<CvExportOutcome | null>(null);

  const selectedEntries = useMemo(
    () => SHIPPED_PROOF_LEDGER.filter((e) => selectedIds.includes(e.id)),
    [selectedIds],
  );

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
    setExportOutcome(null);
  };

  return (
    <div
      data-testid="career-portfolio-workbench"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
        <div
          role="tablist"
          aria-label="Career & Portfolio tabs"
          className="inline-flex items-center overflow-x-auto rounded-lg border border-border/80 bg-surface/60 p-0.5"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              data-testid={`career-tab-${tab.id}`}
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

        <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
          <ShieldCheck className="size-3.5 text-success" />
          <span>Public exports strictly TLP:CLEAR</span>
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <main className="flex min-w-0 flex-col gap-5 text-xs">
            {/* TAB 1: Shipped Proof Matrix */}
            {activeTab === 'proof_matrix' && (
              <section data-testid="career-panel-proof_matrix" className="space-y-3">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  Shipped Proof Matrix
                </h2>
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                  {SHIPPED_PROOF_LEDGER.map((item) => (
                    <div key={item.id} className="space-y-1 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-primary">{item.id}</span>
                          <span className="font-medium text-foreground">{item.title}</span>
                        </div>
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 font-mono text-xxs font-medium',
                            item.tlp === 'TLP:CLEAR'
                              ? 'bg-success/15 text-success'
                              : item.tlp === 'TLP:AMBER'
                                ? 'bg-warning/15 text-warning'
                                : 'bg-destructive/15 text-destructive',
                          )}
                        >
                          {item.tlp}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{item.impact}</p>
                      <div className="font-mono text-xxs text-muted-foreground">
                        {item.category} · {item.date} · {item.receiptSha256}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 2: Advisories & Publications (#078, #006, #049) */}
            {activeTab === 'advisories' && (
              <section data-testid="career-panel-advisories" className="space-y-4">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  CVD Embargo Tracker &amp; Manuscript Pipeline
                </h2>
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                  {[
                    {
                      ref: 'CVD-2026-019',
                      title: 'Cross-tenant attachment bundle authorization bypass',
                      status: '90d Embargo — Day 14 of 90 (TLP:RED)',
                      gate: '#049 Blocked until TLP:CLEAR',
                    },
                    {
                      ref: 'PAPER-2027-01',
                      title: 'Closed-World Capability Custody via AOT Soufflé Datalog',
                      status: 'Camera-Ready Draft (TLP:CLEAR)',
                      gate: '#049 Cleared for publication',
                    },
                  ].map((adv) => (
                    <div key={adv.ref} className="flex flex-wrap items-center justify-between gap-2 p-4">
                      <div>
                        <div className="font-semibold text-foreground">
                          <span className="mr-1.5 font-mono text-primary">{adv.ref}</span>
                          {adv.title}
                        </div>
                        <div className="mt-0.5 text-xxs text-muted-foreground">{adv.status}</div>
                      </div>
                      <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xxs text-muted-foreground">
                        {adv.gate}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 3: Competency & Study DAG (#024, #018, #022) */}
            {activeTab === 'competency_dag' && (
              <section data-testid="career-panel-competency_dag" className="space-y-4">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  Competency &amp; Prerequisite Study DAG
                </h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { skill: 'Formal Verification (Lean 4 / TLA+ / Soufflé)', mastery: 88, fsrs: '96% FSRS-6 retention', prereq: 'Logic & Abstract Interpretation' },
                    { skill: 'Multi-Substrate Security Auditing (CPG / Fuzz)', mastery: 92, fsrs: '94% FSRS-6 retention', prereq: 'Compilers & Static Analysis' },
                    { skill: 'RTL / SystemVerilog & SymbiYosys SVA', mastery: 79, fsrs: '91% FSRS-6 retention', prereq: 'Digital Design & Timing' },
                    { skill: 'Deterministic Systems & Kernel Sandboxing', mastery: 86, fsrs: '93% FSRS-6 retention', prereq: 'Linux cgroups v2 & eBPF' },
                  ].map((s) => (
                    <div
                      key={s.skill}
                      className="space-y-2 rounded-xl border border-border bg-surface/50 p-4"
                    >
                      <div className="font-semibold text-foreground">{s.skill}</div>
                      <div className="text-xxs text-muted-foreground">Prereq: {s.prereq}</div>
                      <Progress value={s.mastery} className="h-1.5" />
                      <div className="flex justify-between text-xxs text-muted-foreground">
                        <span>Proficiency {s.mastery}%</span>
                        <span className="text-success">{s.fsrs}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 4: CV & Case-Study Studio (#012 — Strictly TLP:CLEAR Typst Export) */}
            {activeTab === 'cv_studio' && (
              <section data-testid="career-panel-cv_studio" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold tracking-tight text-foreground">
                    CV &amp; Case-Study Studio (Hermetic Typst PDF/A)
                  </h2>
                  <Button
                    size="sm"
                    data-testid="compile-typst-cv-btn"
                    onClick={() =>
                      setExportOutcome(compileTypstCvPortfolio(roleLens, selectedEntries))
                    }
                    className="h-8 gap-1.5 text-xs"
                  >
                    <FileText className="size-3.5" />
                    <span>Compile Typst PDF/A</span>
                  </Button>
                </div>

                {/* Role Lens Selector */}
                <div className="flex flex-wrap gap-1.5">
                  {ROLE_LENSES.map((lens) => (
                    <button
                      key={lens}
                      type="button"
                      onClick={() => setRoleLens(lens)}
                      className={cn(
                        'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                        roleLens === lens
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-surface/40 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {lens}
                    </button>
                  ))}
                </div>

                {/* Proof Entry Selection with Custody Badges */}
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50">
                  {SHIPPED_PROOF_LEDGER.map((entry) => {
                    const checked = selectedIds.includes(entry.id);
                    return (
                      <label
                        key={entry.id}
                        className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-surface"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Checkbox
                            checked={checked}
                            data-testid={`cv-select-${entry.id}`}
                            onCheckedChange={() => toggleId(entry.id)}
                          />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-foreground">
                              {entry.title}
                            </div>
                            <div className="font-mono text-xxs text-muted-foreground">
                              {entry.id} · {entry.receiptSha256}
                            </div>
                          </div>
                        </div>
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-xxs font-medium',
                            entry.tlp === 'TLP:CLEAR'
                              ? 'bg-success/15 text-success'
                              : 'bg-destructive/15 text-destructive',
                          )}
                        >
                          {entry.tlp !== 'TLP:CLEAR' && <Lock className="size-2.5" />}
                          <span>{entry.tlp}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>

                {exportOutcome && !exportOutcome.ok && (
                  <Alert variant="destructive" data-testid="cv-custody-refusal-alert">
                    <ShieldAlert className="size-4" />
                    <AlertTitle className="text-xs">{exportOutcome.code}</AlertTitle>
                    <AlertDescription className="text-xs">{exportOutcome.message}</AlertDescription>
                  </Alert>
                )}

                {exportOutcome && exportOutcome.ok && (
                  <div
                    data-testid="cv-typst-output"
                    className="space-y-2 rounded-xl border border-success/40 bg-success/5 p-4"
                  >
                    <div className="flex items-center gap-1.5 font-medium text-success">
                      <CheckCircle2 className="size-4" />
                      <span>
                        Compiled TLP:CLEAR Typst PDF/A ({exportOutcome.includedCount} proof entries)
                      </span>
                    </div>
                    <pre className="overflow-x-auto rounded-lg border border-border bg-background p-3 font-mono text-xxs text-foreground">
                      {exportOutcome.typstSource}
                    </pre>
                  </div>
                )}
              </section>
            )}
          </main>

          <aside className="flex min-w-0 flex-col gap-4 text-xs">
            <div className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Award className="size-4 text-primary" />
                <span>Evidence Ledger</span>
              </div>
              <dl className="space-y-1.5">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Total Shipped Proofs</dt>
                  <dd className="font-medium">{SHIPPED_PROOF_LEDGER.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">TLP:CLEAR Exportable</dt>
                  <dd className="font-medium text-success">
                    {SHIPPED_PROOF_LEDGER.filter((e) => e.tlp === 'TLP:CLEAR').length}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Redacted / Embargoed</dt>
                  <dd className="font-medium text-destructive">
                    {SHIPPED_PROOF_LEDGER.filter((e) => e.tlp !== 'TLP:CLEAR').length}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 rounded-xl border border-border bg-surface/50 p-4">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <GraduationCap className="size-3.5 text-primary" />
                <span>Public Custody Firewall</span>
              </div>
              <p className="text-muted-foreground">
                Hermetic Typst CV exports refuse any <code>TLP:RED</code> or <code>TLP:AMBER</code>{' '}
                mission entry to guarantee zero client or NDA leakage.
              </p>
              <div className="flex items-center gap-1 text-xxs text-muted-foreground">
                <BookOpen className="size-3" />
                <span>Synced with Knowledge → Study &amp; FSRS-6</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
