import {
  Activity,
  BarChart3,
  BookOpen,
  CalendarCheck,
  CircuitBoard,
  Cpu,
  FileText,
  Film,
  HeartPulse,
  Home,
  Inbox,
  Landmark,
  Mail,
  Scale,
  Server,
  ShieldAlert,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { LifeCalendarSource, LifeField, LifePluginConfig } from './lifeConfigs';
import rawRegistry from './plugins/generated/closed-world-registry-200.json';

export type ClosedWorldPackId =
  | 'notes'
  | 'knowledge'
  | 'execution'
  | 'inbox'
  | 'engineering'
  | 'security_intel'
  | 'workflows'
  | 'data_science'
  | 'finance'
  | 'legal_gov'
  | 'vitality'
  | 'comms'
  | 'media'
  | 'physical'
  | 'lab_bench'
  | 'core_ops';

export interface ClosedWorldRuntimeSpec {
  plugin_type: 'INTERNAL' | 'WASM_SANDBOX' | 'EXTERNAL';
  wasm_fuel_limit: number | null;
  external_nats_subject_prefix: string | null;
}

export interface ClosedWorldCustodySpec {
  role: string;
  default_tlp: string;
  allowed_enclaves: string[];
  forbidden_enclaves: string[];
  allow_cloud_llm: boolean;
  allow_outbound_network: boolean;
  requires_ed25519_signature: boolean;
  sql_write_permissions: string[];
  direct_imports: string[];
}

export interface ClosedWorldSurfacesSpec {
  declared: string[];
  views: string[];
  workflow_nodes: string[];
  mcp_tools: string[];
  widgets: string[];
}

export interface ClosedWorldTelemetrySpec {
  otlp_zero_content: boolean;
  span_prefix: string;
}

export interface ClosedWorldRegistryRecord {
  $schema: string;
  plugin_number: number;
  id: string;
  pack: ClosedWorldPackId;
  version: string;
  scope: string;
  runtime: ClosedWorldRuntimeSpec;
  custody: ClosedWorldCustodySpec;
  surfaces: ClosedWorldSurfacesSpec;
  legacy_aliases: string[];
  telemetry: ClosedWorldTelemetrySpec;
}

export interface ClosedWorldPluginDefinition {
  id: string;
  pluginNumber: number;
  pack: ClosedWorldPackId;
  packLabel: string;
  name: string;
  shortLabel: string;
  description: string;
  version: string;
  category: string;
  subcategory: string;
  mode: string;
  section: string;
  parentViewId: string;
  order: number;
  icon: LucideIcon;
  runtime: ClosedWorldRuntimeSpec;
  custody: ClosedWorldCustodySpec;
  surfaces: ClosedWorldSurfacesSpec;
  legacyAliases: string[];
  telemetry: ClosedWorldTelemetrySpec;
  companionViewId?: string;
  config: LifePluginConfig;
}

interface PackProfile {
  label: string;
  description: string;
  icon: LucideIcon;
  category: string;
  mode: string;
  section: string;
  singular: string;
  statuses: string[];
  completedStatuses: string[];
  categories: string[];
  calendarSource: LifeCalendarSource;
  dateLabel: string;
  checklistLabel: string;
  logLabel: string;
  securityMetadataOnly?: boolean;
  fields: LifeField[];
}

const PACK_PROFILES: Record<ClosedWorldPackId, PackProfile> = {
  notes: {
    label: 'Notes & Authoring',
    description: 'Markdown authoring, daily journaling, outliners, canvases, databases, templates, and encrypted publishing (#001–#014).',
    icon: FileText,
    category: 'knowledge',
    mode: 'knowledge-tools',
    section: 'Notes & Tools',
    singular: 'document',
    statuses: ['Draft', 'Active', 'Reviewed', 'Published', 'Archived'],
    completedStatuses: ['Published', 'Archived'],
    categories: ['Note', 'Journal', 'Outline', 'Canvas', 'Manuscript', 'Template'],
    calendarSource: 'Writing',
    dateLabel: 'Review date',
    checklistLabel: 'Editorial checklist',
    logLabel: 'Revision log',
    fields: [
      { key: 'slug', label: 'Canonical slug / wikilink', type: 'text' },
      { key: 'format', label: 'Format', type: 'select', options: ['Markdown', 'Typst', 'LaTeX', 'Canvas', 'Table'] },
      { key: 'sourceRef', label: 'Source / parent ref', type: 'text' },
      { key: 'summary', label: 'Summary / excerpt', type: 'textarea' },
    ],
  },
  knowledge: {
    label: 'Knowledge & Epistemic Graph',
    description: 'Chora CSR graph exploration, Noesis epistemic synthesis, bitemporal beliefs, citations, PDF annotation, and spaced repetition (#015–#028).',
    icon: BookOpen,
    category: 'knowledge',
    mode: 'evidence',
    section: 'Deep Research',
    singular: 'knowledge artifact',
    statuses: ['Captured', 'Synthesizing', 'Verified', 'Disputed', 'Archived'],
    completedStatuses: ['Verified', 'Archived'],
    categories: ['Graph Slice', 'Claim', 'Citation', 'Annotation', 'Deck', 'Dossier'],
    calendarSource: 'Evidence',
    dateLabel: 'Next review',
    checklistLabel: 'Verification steps',
    logLabel: 'Epistemic provenance log',
    fields: [
      { key: 'claimRef', label: 'Claim / node ID', type: 'text' },
      { key: 'confidence', label: 'Confidence (0–100)', type: 'number' },
      { key: 'sourceUrl', label: 'Primary source URL', type: 'url' },
      { key: 'evidence', label: 'Evidence & citations', type: 'textarea' },
    ],
  },
  execution: {
    label: 'Execution & Temporal Planning',
    description: 'Canonical task ledger, Clingo cycle planner, calendars, OKRs, Pomodoro focus, habits, and decision reviews (#029–#042).',
    icon: CalendarCheck,
    category: 'productivity',
    mode: 'para',
    section: 'Tasks & Projects',
    singular: 'execution item',
    statuses: ['Backlog', 'Planned', 'In Progress', 'Blocked', 'Done'],
    completedStatuses: ['Done'],
    categories: ['Task', 'Cycle', 'Milestone', 'Habit', 'Timeblock', 'Retrospective'],
    calendarSource: 'Follow-up',
    dateLabel: 'Due / scheduled',
    checklistLabel: 'Subtasks',
    logLabel: 'Execution log',
    fields: [
      { key: 'priority', label: 'Priority', type: 'select', options: ['P0', 'P1', 'P2', 'P3'] },
      { key: 'energy', label: 'Energy', type: 'select', options: ['Deep', 'Medium', 'Low'] },
      { key: 'durationMin', label: 'Duration (min)', type: 'number' },
      { key: 'outcome', label: 'Expected outcome', type: 'textarea' },
    ],
  },
  inbox: {
    label: 'Inbox & Governance Gates',
    description: 'Unified triage queue, Ed25519 signer gates, Basanos/MEV/Morphe/Noesis/Oikos approval cards, and audit decision ledgers (#043–#054).',
    icon: Inbox,
    category: 'productivity',
    mode: 'gates',
    section: 'Decisions',
    singular: 'triage / gate item',
    statuses: ['Pending', 'Under Review', 'Signed', 'Rejected', 'Deferred'],
    completedStatuses: ['Signed', 'Rejected'],
    categories: ['Approval Gate', 'Triage Card', 'Receipt', 'Escalation', 'Audit Ledger'],
    calendarSource: 'Security',
    dateLabel: 'SLA deadline',
    checklistLabel: 'Gate invariants',
    logLabel: 'Decision & signature log',
    fields: [
      { key: 'artifactRef', label: 'Artifact / capsule SHA', type: 'text' },
      { key: 'decision', label: 'Decision', type: 'select', options: ['Pending', 'APPROVE', 'REJECT', 'DEFER'] },
      { key: 'signerKey', label: 'Ed25519 key fingerprint', type: 'text' },
      { key: 'rationale', label: 'Rationale & witness', type: 'textarea' },
    ],
  },
  engineering: {
    label: 'Engineering & Aristoteles Engines',
    description: 'Chora sweeps, Logos proofs, Laplace replay, Morphe EDA, Praxis worktrees, Techne sessions, and Oikos telemetry lenses (#055–#070).',
    icon: Cpu,
    category: 'audit',
    mode: 'hobby-tech',
    section: 'Tech & Making',
    singular: 'engineering artifact',
    statuses: ['Queued', 'Running', 'Verified', 'Failed', 'Archived'],
    completedStatuses: ['Verified', 'Archived'],
    categories: ['Sweep', 'Proof', 'Replay', 'RTL/EDA', 'Worktree', 'Telemetry'],
    calendarSource: 'Evidence',
    dateLabel: 'Run timestamp',
    checklistLabel: 'Verification gates',
    logLabel: 'Solver & build log',
    fields: [
      { key: 'repoRef', label: 'Repository / commit SHA', type: 'text' },
      { key: 'enclave', label: 'Custody enclave', type: 'select', options: ['internal_eng', 'engagement_airgap', 'pdk_nda_airgap'] },
      { key: 'artifactHash', label: 'Digest / witness SHA-256', type: 'text' },
      { key: 'notes', label: 'Findings & metrics', type: 'textarea' },
    ],
  },
  security_intel: {
    label: 'Security & Threat Intelligence',
    description: 'Basanos findings, STIX/TAXII CTI, vulnerability KB, incident response, attack-surface monitors, and zero-secret posture (#071–#082).',
    icon: ShieldAlert,
    category: 'security',
    mode: 'cti',
    section: 'Threat Intelligence',
    singular: 'security record',
    statuses: ['New', 'Triaged', 'Confirmed', 'Mitigated', 'Closed'],
    completedStatuses: ['Mitigated', 'Closed'],
    categories: ['Finding', 'Indicator', 'Threat Actor', 'Incident', 'Control', 'Disclosure'],
    calendarSource: 'Security',
    dateLabel: 'Disclosure / review date',
    checklistLabel: 'Remediation steps',
    logLabel: 'Timeline & evidence log',
    securityMetadataOnly: true,
    fields: [
      { key: 'severity', label: 'Severity', type: 'select', options: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'] },
      { key: 'targetAsset', label: 'Target contract / asset', type: 'text' },
      { key: 'cveOrRule', label: 'CVE / rule / STIX ID', type: 'text' },
      { key: 'remediation', label: 'Remediation (metadata only, no secrets)', type: 'textarea' },
    ],
  },
  workflows: {
    label: 'Workflows & Agent Orchestration',
    description: 'Visual blueprint editor, event triggers, cron schedules, NATS bridges, Techne playbooks, and dead-letter recovery (#083–#096).',
    icon: Workflow,
    category: 'productivity',
    mode: 'automation',
    section: 'Runs',
    singular: 'workflow run',
    statuses: ['Draft', 'Active', 'Running', 'Succeeded', 'Failed'],
    completedStatuses: ['Succeeded'],
    categories: ['Blueprint', 'Trigger', 'Playbook', 'Schedule', 'Bridge', 'Guardrail'],
    calendarSource: 'Follow-up',
    dateLabel: 'Next trigger',
    checklistLabel: 'Pipeline stages',
    logLabel: 'Run execution log',
    fields: [
      { key: 'triggerExpr', label: 'Trigger / cron / NATS subject', type: 'text' },
      { key: 'playbook', label: 'Techne playbook', type: 'text' },
      { key: 'timeoutSec', label: 'Timeout (sec)', type: 'number' },
      { key: 'spec', label: 'Workflow parameters', type: 'textarea' },
    ],
  },
  data_science: {
    label: 'Data Science & Quantitative Analysis',
    description: 'DuckDB SQL notebooks, Parquet explorers, statistical tests, Monte Carlo envelopes, backtests, and reproducibility packs (#097–#108).',
    icon: BarChart3,
    category: 'knowledge',
    mode: 'evidence',
    section: 'Deep Research',
    singular: 'experiment',
    statuses: ['Hypothesized', 'Running', 'Validated', 'Refuted', 'Archived'],
    completedStatuses: ['Validated', 'Archived'],
    categories: ['Query', 'Dataset', 'Model', 'Backtest', 'Benchmark', 'Chart'],
    calendarSource: 'Evidence',
    dateLabel: 'Experiment date',
    checklistLabel: 'Reproducibility checklist',
    logLabel: 'Metric & seed log',
    fields: [
      { key: 'datasetUri', label: 'Parquet / DuckDB source', type: 'text' },
      { key: 'seed', label: 'Deterministic seed', type: 'number' },
      { key: 'metricSummary', label: 'Key metric summary', type: 'text' },
      { key: 'methodology', label: 'Query / methodology', type: 'textarea' },
    ],
  },
  finance: {
    label: 'Finance & Sovereign Accounting',
    description: 'Double-entry ledger, multi-currency accounts, GoBD/EÜR tax filings, invoicing, cashflow forecasting, and portfolio risk (#109–#122).',
    icon: Landmark,
    category: 'finance',
    mode: 'wealth',
    section: 'Finance & Wealth',
    singular: 'financial entry',
    statuses: ['Draft', 'Posted', 'Reconciled', 'Filed', 'Archived'],
    completedStatuses: ['Reconciled', 'Filed', 'Archived'],
    categories: ['Ledger Entry', 'Invoice', 'Tax Filing', 'Budget', 'Position', 'Receipt'],
    calendarSource: 'Wealth',
    dateLabel: 'Booking / due date',
    checklistLabel: 'Reconciliation checks',
    logLabel: 'Audit trail',
    fields: [
      { key: 'account', label: 'Ledger account', type: 'text' },
      { key: 'currency', label: 'Currency', type: 'text', placeholder: 'EUR' },
      { key: 'counterparty', label: 'Counterparty / vendor', type: 'text' },
      { key: 'memo', label: 'Posting memo / tax note', type: 'textarea' },
    ],
  },
  legal_gov: {
    label: 'Legal, Contracts & Governance',
    description: 'Contract lifecycle, NDA/IP boundary tracking, compliance obligations, corporate filings, and evidence custody chains (#123–#132).',
    icon: Scale,
    category: 'business',
    mode: 'business',
    section: 'Business Admin',
    singular: 'legal record',
    statuses: ['Draft', 'Review', 'Executed', 'Expiring', 'Archived'],
    completedStatuses: ['Executed', 'Archived'],
    categories: ['Contract', 'NDA', 'Filing', 'Obligation', 'Policy', 'IP License'],
    calendarSource: 'Career',
    dateLabel: 'Renewal / deadline',
    checklistLabel: 'Compliance clauses',
    logLabel: 'Governance log',
    fields: [
      { key: 'counterparty', label: 'Counterparty / authority', type: 'text' },
      { key: 'jurisdiction', label: 'Jurisdiction', type: 'text', placeholder: 'DE / EU' },
      { key: 'effectiveDate', label: 'Effective date', type: 'date' },
      { key: 'obligations', label: 'Key obligations & restrictions', type: 'textarea' },
    ],
  },
  vitality: {
    label: 'Vitality, Health & Training',
    description: 'Biometrics, training periodization, nutrition & meal prep, sleep hygiene, lab biomarkers, medications, and recovery (#133–#146).',
    icon: HeartPulse,
    category: 'life',
    mode: 'health',
    section: 'Health',
    singular: 'vitality record',
    statuses: ['Planned', 'Active', 'Logged', 'Reviewed', 'Archived'],
    completedStatuses: ['Logged', 'Reviewed', 'Archived'],
    categories: ['Training', 'Nutrition', 'Sleep', 'Biomarker', 'Medication', 'Recovery'],
    calendarSource: 'Health',
    dateLabel: 'Log / session date',
    checklistLabel: 'Protocol steps',
    logLabel: 'Vitality log',
    fields: [
      { key: 'metricValue', label: 'Primary value', type: 'number' },
      { key: 'unit', label: 'Unit', type: 'text' },
      { key: 'protocol', label: 'Protocol / plan', type: 'text' },
      { key: 'observations', label: 'Observations', type: 'textarea' },
    ],
  },
  comms: {
    label: 'Communications & Personal CRM',
    description: 'JMAP/IMAP mail bridge, Matrix/Signal feeds, RSS/Atom triage, newsletters, personal CRM, and relationship cadence (#147–#160).',
    icon: Mail,
    category: 'life',
    mode: 'life-personal',
    section: 'People & Places',
    singular: 'contact / message',
    statuses: ['Unread', 'Needs Reply', 'Waiting', 'Active', 'Archived'],
    completedStatuses: ['Archived'],
    categories: ['Contact', 'Thread', 'Newsletter', 'Feed', 'Follow-up', 'Introduction'],
    calendarSource: 'Follow-up',
    dateLabel: 'Follow-up date',
    checklistLabel: 'Action items',
    logLabel: 'Interaction history',
    fields: [
      { key: 'handle', label: 'Email / Matrix / handle', type: 'text' },
      { key: 'channel', label: 'Channel', type: 'select', options: ['Email', 'Matrix', 'RSS', 'In-Person', 'Phone'] },
      { key: 'cadenceDays', label: 'Cadence (days)', type: 'number' },
      { key: 'context', label: 'Conversation context', type: 'textarea' },
    ],
  },
  media: {
    label: 'Media & Leisure Culture',
    description: 'Local DAM, books, cinema, music library, games, podcasts, ratings, and leisure feeds strictly isolated from knowledge base (#161–#172).',
    icon: Film,
    category: 'media',
    mode: 'media-library',
    section: 'All media',
    singular: 'media item',
    statuses: ['Backlog', 'In Progress', 'Completed', 'Revisit', 'Dropped'],
    completedStatuses: ['Completed', 'Dropped'],
    categories: ['Film', 'Series', 'Album', 'Book', 'Game', 'Photo/Asset'],
    calendarSource: 'Reflection',
    dateLabel: 'Consumed on',
    checklistLabel: 'Chapters / episodes',
    logLabel: 'Media diary',
    fields: [
      { key: 'creator', label: 'Creator / artist / director', type: 'text' },
      { key: 'year', label: 'Release year', type: 'number' },
      { key: 'rating', label: 'Rating (1–10)', type: 'number' },
      { key: 'notes', label: 'Impressions & review', type: 'textarea' },
    ],
  },
  physical: {
    label: 'Physical World & Home Ops',
    description: 'Matter/Zigbee/energy bridge, home inventory, appliance maintenance, vehicles & mobility, travel logistics, and emergency binder (#173–#180).',
    icon: Home,
    category: 'life',
    mode: 'life-home',
    section: 'Home',
    singular: 'physical asset',
    statuses: ['Operational', 'Due Service', 'In Maintenance', 'Standby', 'Retired'],
    completedStatuses: ['Operational', 'Retired'],
    categories: ['IoT / Energy', 'Asset', 'Maintenance', 'Vehicle', 'Travel', 'Resilience'],
    calendarSource: 'Home',
    dateLabel: 'Next inspection',
    checklistLabel: 'Maintenance checklist',
    logLabel: 'Service & telemetry log',
    fields: [
      { key: 'location', label: 'Room / location', type: 'text' },
      { key: 'serialOrNode', label: 'Serial / MQTT topic / plate', type: 'text' },
      { key: 'warrantyUntil', label: 'Warranty / expiry', type: 'date' },
      { key: 'specs', label: 'Specifications & notes', type: 'textarea' },
    ],
  },
  lab_bench: {
    label: 'Hardware Lab & Electronics Bench',
    description: 'SMD parts & BOM/fab tracker, SCPI instrument console, serial/JTAG flasher, logic capture, power profiler, and 3D/CNC spooler (#181–#186).',
    icon: CircuitBoard,
    category: 'hobby',
    mode: 'hobby-tech',
    section: 'Tech & Making',
    singular: 'bench record',
    statuses: ['Queued', 'On Bench', 'Measured', 'Passed', 'Archived'],
    completedStatuses: ['Passed', 'Archived'],
    categories: ['BOM / Part', 'Instrument', 'Firmware', 'Capture', 'Power Trace', 'Fab Job'],
    calendarSource: 'Inventory',
    dateLabel: 'Calibration / fab date',
    checklistLabel: 'Bring-up checklist',
    logLabel: 'Lab notebook',
    fields: [
      { key: 'partOrBoard', label: 'Board / part / MPN', type: 'text' },
      { key: 'instrument', label: 'Instrument / interface', type: 'text' },
      { key: 'quantity', label: 'Qty / rail (mV/mA)', type: 'number' },
      { key: 'measurements', label: 'Measurements & notes', type: 'textarea' },
    ],
  },
  core_ops: {
    label: 'Core Ops & Sovereign Longevity',
    description: 'TLP custody firewall, Oikos slice monitor, CRDT mesh sync, Restic DR drills, exit-hatch archival tarball, and host governance (#187–#200).',
    icon: Server,
    category: 'settings',
    mode: 'workspace-admin',
    section: 'Workspace',
    singular: 'ops control',
    statuses: ['Nominal', 'Degraded', 'Action Required', 'Verified', 'Archived'],
    completedStatuses: ['Nominal', 'Verified', 'Archived'],
    categories: ['Custody Policy', 'Sync', 'Backup Drill', 'Slice Budget', 'Key Rotation', 'Archive'],
    calendarSource: 'Security',
    dateLabel: 'Next audit / drill',
    checklistLabel: 'Runbook verification steps',
    logLabel: 'Operator audit log',
    fields: [
      { key: 'targetHost', label: 'Target host / slice', type: 'text', placeholder: 'aristoteles-netcup' },
      { key: 'checksum', label: 'Verification digest / snapshot', type: 'text' },
      { key: 'enclaveScope', label: 'Enclave scope', type: 'select', options: ['personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap'] },
      { key: 'report', label: 'Runbook output & notes', type: 'textarea' },
    ],
  },
};

const PACK_PARENT_VIEWS: Record<ClosedWorldPackId, string> = {
  notes: 'notes',
  knowledge: 'dossiers',
  execution: 'para-tasks',
  inbox: 'universal-inbox',
  engineering: 'simulations',
  security_intel: 'audit-core-findings',
  workflows: 'praxis-tasks',
  data_science: 'dossiers',
  finance: 'wealth-balance-sheet',
  legal_gov: 'business-contracts',
  vitality: 'health-tracker',
  comms: 'personal-crm',
  media: 'media-library',
  physical: 'home-inventory',
  lab_bench: 'simulations',
  core_ops: 'workspace-health',
};

const COMPANION_VIEW_MAP: Readonly<Record<string, string>> = Object.freeze({
  'notes.markdown_editor': 'notes',
  'notes.daily_journal': 'journal-reflection',
  'notes.block_outliner': 'outline',
  'notes.canvas_whiteboard': 'canvas',
  'notes.structured_databases': 'database',
  'knowledge.chora_graph_explorer': 'chora',
  'knowledge.spaced_repetition': 'flashcards-spaced-repetition',
  'execution.task_ledger': 'para-tasks',
  'execution.clingo_cycle_planner': 'planner',
  'inbox.unified_triage_queue': 'universal-inbox',
  'inbox.ed25519_signer_gate': 'governance-cockpit',
  'inbox.basanos_severity_judge': 'audit-core-findings',
  'inbox.mev_alpha_promoter': 'governance-cockpit',
  'inbox.morphe_layout_reviewer': 'governance-cockpit',
  'inbox.oikos_rollout_gate': 'governance-cockpit',
  'inbox.epistemic_publish_gate': 'governance-cockpit',
  'inbox.audit_decision_ledger': 'governance-cockpit',
  'engineering.chora_sweep_dashboard': 'chora',
  'engineering.laplace_replay_workbench': 'governance-cockpit',
  'engineering.praxis_worktree_monitor': 'governance-cockpit',
  'engineering.techne_session_inspector': 'governance-cockpit',
  'engineering.morphe_eda_viewport': 'governance-cockpit',
  'security_intel.basanos_finding_triage': 'audit-core-findings',
  'finance.double_entry_ledger': 'wealth-balance',
  'media.music_synthesis_rack': 'music-track-lab',
  'core_ops.mobile_offline_crdt_sync': 'governance-cockpit',
  'core_ops.universal_export_archiver': 'governance-cockpit',
});

const ACRONYMS = new Set([
  'ai', 'api', 'asic', 'bom', 'cad', 'cli', 'clip', 'cnc', 'cpu', 'crdt', 'crm', 'csr', 'cti',
  'cve', 'dag', 'dam', 'db', 'dfm', 'dns', 'dr', 'eda', 'ed25519', 'euer', 'exif', 'fpga', 'gdsii',
  'git', 'gobd', 'gpu', 'http', 'imap', 'iot', 'ip', 'jmap', 'jtag', 'kb', 'llm', 'lsp', 'mcp',
  'mev', 'nats', 'nda', 'ocr', 'oidc', 'okr', 'otlp', 'para', 'pcb', 'pdf', 'pdk', 'pdu', 'pg',
  'pitr', 'pki', 'pv', 'qr', 'raw', 'rls', 'rpc', 'rss', 'rtl', 'scpi', 'smd', 'sop', 'sql',
  'ssh', 'stix', 'taxii', 'tlp', 'tls', 'ttrpg', 'ui', 'ups', 'url', 'usb', 'vm', 'wasm', 'zk',
]);

function humanizePluginSlug(id: string): string {
  const slug = id.includes('.') ? id.slice(id.indexOf('.') + 1) : id;
  return slug
    .split('_')
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      if (lower === 'ed25519') return 'Ed25519';
      if (lower === '3d') return '3D';
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

const REGISTRY_ENTRIES = (rawRegistry as { plugins: ClosedWorldRegistryRecord[] }).plugins;

const PLUGIN_PLACEMENT_OVERRIDES: Readonly<Record<string, { mode: string; section: string; parentViewId: string }>> = Object.freeze({
  'media.music_synthesis_rack': { mode: 'creative', section: 'Creative', parentViewId: 'music-track-lab' },
});

export const CLOSED_WORLD_200_DEFINITIONS: readonly ClosedWorldPluginDefinition[] = REGISTRY_ENTRIES.map((entry) => {
  const profile = PACK_PROFILES[entry.pack];
  const placement = PLUGIN_PLACEMENT_OVERRIDES[entry.id];
  const shortLabel = humanizePluginSlug(entry.id);
  const name = `#${pad3(entry.plugin_number)} ${shortLabel}`;
  const config: LifePluginConfig = {
    id: entry.id,
    title: name,
    singular: profile.singular,
    description: entry.scope,
    icon: profile.icon,
    statuses: [...profile.statuses],
    completedStatuses: [...profile.completedStatuses],
    categories: [...profile.categories],
    fields: [...profile.fields],
    schedule: true,
    dateLabel: profile.dateLabel,
    checklistLabel: profile.checklistLabel,
    logLabel: profile.logLabel,
    calendarSource: profile.calendarSource,
    securityMetadataOnly: profile.securityMetadataOnly,
  };

  return {
    id: entry.id,
    pluginNumber: entry.plugin_number,
    pack: entry.pack,
    packLabel: profile.label,
    name,
    shortLabel,
    description: entry.scope,
    version: entry.version,
    category: profile.category,
    subcategory: profile.label,
    mode: placement?.mode ?? profile.mode,
    section: placement?.section ?? profile.section,
    parentViewId: placement?.parentViewId ?? PACK_PARENT_VIEWS[entry.pack],
    order: 500 + entry.plugin_number,
    icon: profile.icon,
    runtime: entry.runtime,
    custody: entry.custody,
    surfaces: entry.surfaces,
    legacyAliases: entry.legacy_aliases ?? [],
    telemetry: entry.telemetry,
    companionViewId: COMPANION_VIEW_MAP[entry.id],
    config,
  };
});

export const CLOSED_WORLD_200_BY_ID: ReadonlyMap<string, ClosedWorldPluginDefinition> = new Map(
  CLOSED_WORLD_200_DEFINITIONS.map((def) => [def.id, def]),
);

export const CLOSED_WORLD_200_IDS: readonly string[] = CLOSED_WORLD_200_DEFINITIONS.map((def) => def.id);

export function closedWorldPluginDefinition(pluginId: string): ClosedWorldPluginDefinition | undefined {
  return CLOSED_WORLD_200_BY_ID.get(pluginId);
}

export interface ClosedWorldPackBundle {
  id: string;
  pack: ClosedWorldPackId;
  name: string;
  description: string;
  icon: LucideIcon;
  category: string;
  pluginIds: string[];
}

export const CLOSED_WORLD_PACK_ORDER: readonly ClosedWorldPackId[] = [
  'notes',
  'knowledge',
  'execution',
  'inbox',
  'engineering',
  'security_intel',
  'workflows',
  'data_science',
  'finance',
  'legal_gov',
  'vitality',
  'comms',
  'media',
  'physical',
  'lab_bench',
  'core_ops',
];

export const CLOSED_WORLD_16_PACKS: readonly ClosedWorldPackBundle[] = CLOSED_WORLD_PACK_ORDER.map((pack) => {
  const profile = PACK_PROFILES[pack];
  const pluginIds = CLOSED_WORLD_200_DEFINITIONS.filter((d) => d.pack === pack).map((d) => d.id);
  return {
    id: `pack-cw-${pack.replace(/_/g, '-')}`,
    pack,
    name: `ADR-0020: ${profile.label}`,
    description: profile.description,
    icon: profile.icon,
    category: profile.category,
    pluginIds,
  };
});

export const SOVEREIGN_OPS_LIFE_CANONICAL_PLUGIN_IDS: readonly string[] = [
  'inbox.unified_triage_queue',
  'execution.clingo_cycle_planner',
  'notes.daily_journal',
  'finance.double_entry_ledger',
  'knowledge.spaced_repetition',
  'knowledge.chora_graph_explorer',
];

export const CLOSED_WORLD_PACK_ICON_FALLBACK: LucideIcon = Activity;
