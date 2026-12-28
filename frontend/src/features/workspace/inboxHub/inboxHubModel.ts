/**
 * Canonical TypeScript model & deterministic local helpers for Modulo Inbox Hub
 * & Boundary Command Specification (v1.0 — Hub #2).
 *
 * Strictly adheres to:
 * - INBOX-INV-01: Zero new plugins (composes ADR-0020 #001-#200 only)
 * - INBOX-INV-02: Enclave isolation & opaque foreign-enclave urgency counters
 * - INBOX-INV-03: Mandatory 3-stage OPSEC pre-flight airlock before outbound release
 * - INBOX-INV-04: Pull-only Signal Radar (zero push toasts, zero badge inflation)
 * - INBOX-INV-05: Focus / Off-Hours Quiet Digest buffering
 * - INBOX-INV-06: Tamper-evident Merkle receipt chain + 409 ArtifactDrift guard
 */

export type CustodyEnclave =
  | 'personal_vault'
  | 'internal_eng'
  | 'engagement_airgap'
  | 'pdk_nda_airgap';

export type TlpLevel = 'TLP:RED' | 'TLP:AMBER' | 'TLP:CLEAR';

export type BoundaryStreamKind =
  | 'reviewer_gate'
  | 'outbound_quarantine'
  | 'raw_capture'
  | 'comms_message'
  | 'waiting_clock';

export type BoundaryItemStatus =
  | 'triage'
  | 'snoozed'
  | 'buffered_quiet'
  | 'waiting_external'
  | 'signed_released'
  | 'routed'
  | 'archived';

export type GateVerdict =
  | 'approved_signed'
  | 'waived_signed'
  | 'changes_requested'
  | 'quarantine_aborted'
  | 'enclave_purged';

export type CaptureRouteTarget = 'task' | 'note' | 'mission' | 'voucher' | 'fsrs';

export type InboxSectionId =
  | 'unified_triage'
  | 'captures_drops'
  | 'approvals_outbound'
  | 'waiting_clocks'
  | 'mail_letters'
  | 'matrix_drops'
  | 'people_crm'
  | 'posse_briefings'
  | 'feeds_forums'
  | 'bounty_cves'
  | 'decision_ledger'
  | 'routing_rules';

export type TriageFilterChip = 'all' | 'gates' | 'outbound' | 'captures';

export interface EnclaveMeta {
  id: CustodyEnclave;
  label: string;
  shortLabel: string;
  defaultTlp: TlpLevel;
  description: string;
}

export const ENCLAVE_LIST: readonly EnclaveMeta[] = [
  {
    id: 'personal_vault',
    label: 'Personal Vault',
    shortLabel: 'Personal',
    defaultTlp: 'TLP:CLEAR',
    description: 'Personal captures, mail, finances, and vault notes.',
  },
  {
    id: 'internal_eng',
    label: 'Internal Engineering',
    shortLabel: 'Eng',
    defaultTlp: 'TLP:AMBER',
    description: 'Internal software, Oikos infra, Morphe CAD/silicon, and R&D.',
  },
  {
    id: 'engagement_airgap',
    label: 'Engagement Airgap',
    shortLabel: 'Airgap',
    defaultTlp: 'TLP:RED',
    description: 'Client security audits, CVD advisories, and air-gapped scope drops.',
  },
  {
    id: 'pdk_nda_airgap',
    label: 'PDK / NDA Airgap',
    shortLabel: 'PDK/NDA',
    defaultTlp: 'TLP:RED',
    description: 'Strict NDA silicon/PDK artifacts and hardware sign-offs.',
  },
] as const;

export function enclaveMetaFor(enclave: CustodyEnclave): EnclaveMeta {
  return ENCLAVE_LIST.find((e) => e.id === enclave) ?? ENCLAVE_LIST[1];
}

export interface OpsecPreflight {
  tlpCeilingPass: boolean;
  tlpCeilingDetail: string;
  bloomClean: boolean;
  bloomHitCount: number;
  metadataScrubbed: boolean;
  metadataIssues: string[];
  recipientVerified?: boolean;
  recipientDomain?: string;
  pgpFingerprint?: string;
  checkedAt?: string;
}

export interface ExtractedEntities {
  wikilinks: string[];
  isoDates: string[];
  durationMinutes?: number;
  amounts: string[];
  ibans: string[];
  suggestedMission?: string;
  captureKind?: 'text' | 'voice' | 'receipt' | 'encrypted_drop' | 'survey' | 'clip';
  audioDurationLabel?: string;
}

export interface BoundaryItem {
  itemId: string;
  custodyTier: CustodyEnclave;
  tlp: TlpLevel;
  streamKind: BoundaryStreamKind;
  sourcePluginId: string;
  status: BoundaryItemStatus;
  title: string;
  summaryPreview: string;
  artifactSha256?: string;
  praxisBlockerCount: number;
  clingoPriorityRank: number;
  contactId?: string;
  missionId?: string;
  opsecPreflight: OpsecPreflight;
  extractedEntities: ExtractedEntities;
  gatePayload: Record<string, unknown>;
  slaDueAt?: string;
  snoozedUntil?: string;
  createdAt: string;
  updatedAt: string;
  /** Optional local bridge marker when mirrored from legacy useCaptures(). */
  localCaptureId?: string;
}

export interface OpaqueForeignInboxCount {
  custodyTier: CustodyEnclave;
  pendingGatesCount: number;
  urgentSlaCount: number;
}

export interface LedgerEntry {
  seqNo: number;
  receiptId: string;
  custodyTier: CustodyEnclave;
  gatePluginId: string;
  boundaryItemId?: string;
  verdict: GateVerdict;
  artifactSha256: string;
  canonicalPayload: Record<string, unknown>;
  signerKeyId: string;
  ed25519Signature: string;
  prevMerkleRoot: string;
  entryMerkleRoot: string;
  signedAt: string;
}

export interface LedgerVerifyResult {
  valid: boolean;
  status: 'VERIFIED' | 'MERKLE_CHAIN_BROKEN' | 'EMPTY';
  totalEntries: number;
  verifiedCount: number;
  todayReceiptsCount: number;
  latestMerkleRoot: string;
  brokenSeqNo?: number;
  brokenReason?: string;
  entries: LedgerEntry[];
}

export interface InboxHubBootstrap {
  activeEnclave: CustodyEnclave;
  quietMode: boolean;
  items: BoundaryItem[];
  quietBufferedCount: number;
  quietBufferedItems: BoundaryItem[];
  expiringClocks: BoundaryItem[];
  opaqueForeignCounts: OpaqueForeignInboxCount[];
  todaySignedReceiptsCount: number;
  ledgerStatus: 'VERIFIED' | 'MERKLE_CHAIN_BROKEN' | 'EMPTY';
  latestMerkleRoot: string;
}

export interface GatePluginDescriptor {
  pluginNumber: string;
  pluginId: string;
  title: string;
  shortLabel: string;
  domain: string;
}

export const GATE_PLUGINS: readonly GatePluginDescriptor[] = [
  { pluginNumber: '#045', pluginId: 'inbox.basanos_severity_judge', title: 'Basanos Severity Judge', shortLabel: 'Severity Judge', domain: 'Security Audit' },
  { pluginNumber: '#046', pluginId: 'inbox.mev_alpha_promoter', title: 'MEV Alpha Promoter', shortLabel: 'Alpha Promoter', domain: 'MEV / Quant' },
  { pluginNumber: '#047', pluginId: 'inbox.change_capsule_approver', title: 'Change Capsule Approver', shortLabel: 'Change Capsule', domain: 'Software Eng' },
  { pluginNumber: '#048', pluginId: 'inbox.code_diff_arbitrator', title: 'Code Diff Arbitrator', shortLabel: 'Diff Arbitrator', domain: 'Software Eng' },
  { pluginNumber: '#049', pluginId: 'inbox.epistemic_publish_gate', title: 'Epistemic Publish Gate', shortLabel: 'Epistemic Gate', domain: 'Knowledge' },
  { pluginNumber: '#050', pluginId: 'inbox.morphe_layout_reviewer', title: 'Morphe Layout Reviewer', shortLabel: 'Layout Review', domain: 'Hardware / EDA' },
  { pluginNumber: '#051', pluginId: 'inbox.oikos_rollout_gate', title: 'Oikos Rollout Gate', shortLabel: 'Oikos Rollout', domain: 'Infrastructure' },
  { pluginNumber: '#052', pluginId: 'inbox.outbound_comms_gate', title: 'Outbound Comms Airlock', shortLabel: 'Outbound Airlock', domain: 'Boundary Comms' },
  { pluginNumber: '#053', pluginId: 'inbox.financial_commitment_gate', title: 'Financial Commitment Gate', shortLabel: 'Finance Gate', domain: 'Finance' },
] as const;

export function gateDescriptorFor(pluginId: string): GatePluginDescriptor {
  return (
    GATE_PLUGINS.find((g) => g.pluginId === pluginId || g.pluginNumber === pluginId) ?? {
      pluginNumber: '#044',
      pluginId,
      title: pluginId,
      shortLabel: 'Reviewer Gate',
      domain: 'Governance',
    }
  );
}

// --- Persistent Channel, CRM, Signal Radar, and Routing Rule Models ---

export interface CommsMessageItem {
  id: string;
  channel: 'mail' | 'letter' | 'matrix' | 'signal' | 'telegram' | 'encrypted_drop' | 'survey' | 'posse' | 'digest';
  custodyTier: CustodyEnclave;
  tlp: TlpLevel;
  direction: 'inbound' | 'outbound_draft';
  senderName: string;
  senderHandle: string;
  subject: string;
  body: string;
  receivedAt: string;
  pgpStatus: 'verified' | 'unverified' | 'unsigned';
  pgpFingerprint?: string;
  contactId?: string;
  missionRef?: string;
  waitingDueAt?: string;
  archived?: boolean;
}

export interface CrmContact {
  id: string;
  name: string;
  org?: string;
  role?: string;
  email?: string;
  matrixId?: string;
  github?: string;
  pgpFingerprint?: string;
  ens?: string;
  iban?: string;
  reconnectCadenceDays?: number;
  lastTouchAt?: string;
  sharedMissions: string[];
  touchpoints: Array<{ date: string; summary: string }>;
  notes?: string;
}

export interface AvailabilityLink {
  id: string;
  slug: string;
  title: string;
  durationMin: number;
  windowLabel: string;
  active: boolean;
}

export interface RadarSignalItem {
  id: string;
  feedKind: 'rss_arxiv' | 'forum_mailing' | 'bounty_scope' | 'cve_exploit';
  source: string;
  title: string;
  summary: string;
  url?: string;
  score: number;
  severity?: 'critical' | 'high' | 'medium' | 'info';
  publishedAt: string;
  tags: string[];
  clippedToNoesis?: boolean;
  spawnedBasanos?: boolean;
  archived?: boolean;
}

export interface RoutingQuietRule {
  id: string;
  category: 'nats_router' | 'webhook_ingress' | 'quiet_digest' | 'bloom_token';
  name: string;
  pattern: string;
  action: string;
  enabled: boolean;
  enclave: CustodyEnclave;
}

export interface InboxWorkspaceData {
  version: 1;
  messages: CommsMessageItem[];
  contacts: CrmContact[];
  availabilityLinks: AvailabilityLink[];
  radarItems: RadarSignalItem[];
  rules: RoutingQuietRule[];
}

export function emptyInboxWorkspaceData(): InboxWorkspaceData {
  return {
    version: 1,
    messages: [],
    contacts: [],
    availabilityLinks: [],
    radarItems: [],
    rules: [],
  };
}

export function parseInboxWorkspaceData(raw: unknown): InboxWorkspaceData {
  if (!raw || typeof raw !== 'object') return emptyInboxWorkspaceData();
  const obj = raw as Partial<InboxWorkspaceData>;
  return {
    version: 1,
    messages: Array.isArray(obj.messages) ? obj.messages : [],
    contacts: Array.isArray(obj.contacts) ? obj.contacts : [],
    availabilityLinks: Array.isArray(obj.availabilityLinks) ? obj.availabilityLinks : [],
    radarItems: Array.isArray(obj.radarItems) ? obj.radarItems : [],
    rules: Array.isArray(obj.rules) ? obj.rules : [],
  };
}

// --- Deterministic Local Extractors & Pre-Flight Helpers ---

export function extractLocalEntities(text: string): ExtractedEntities {
  const wikilinks = [...new Set([...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].trim()))];
  const isoDates = [...new Set([...text.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((m) => m[1]))];
  const durMatch = text.match(/~(\d{1,3})\s*(m|min|h|hr)\b/i);
  let durationMinutes: number | undefined;
  if (durMatch) {
    const n = Number(durMatch[1]);
    durationMinutes = durMatch[2].toLowerCase().startsWith('h') ? n * 60 : n;
  }
  const amounts = [
    ...new Set(
      [...text.matchAll(/(?:€|\$|EUR|USD)\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|EUR|USD)/gi)].map((m) =>
        m[0].trim(),
      ),
    ),
  ];
  const ibans = [
    ...new Set(
      [...text.matchAll(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g)].map((m) => m[0].trim()),
    ),
  ];
  return { wikilinks, isoDates, durationMinutes, amounts, ibans };
}

export function isOpsecAirlockGreen(preflight?: OpsecPreflight): boolean {
  if (!preflight) return false;
  return (
    preflight.tlpCeilingPass === true &&
    preflight.bloomClean === true &&
    preflight.metadataScrubbed === true
  );
}

export function evaluateLocalOpsecPreflight(params: {
  tlp: TlpLevel;
  custodyTier: CustodyEnclave;
  body: string;
  recipient?: string;
  bloomTokens: string[];
}): OpsecPreflight {
  const { tlp, custodyTier, body, recipient, bloomTokens } = params;
  const lower = `${body}\n${recipient ?? ''}`.toLowerCase();

  // #187 TLP ceiling: TLP:RED cannot leave airgap enclaves to external targets
  const tlpCeilingPass =
    !(
      tlp === 'TLP:RED' &&
      (custodyTier === 'engagement_airgap' || custodyTier === 'pdk_nda_airgap') &&
      Boolean(recipient && recipient.trim().length > 0)
    );
  const tlpCeilingDetail = tlpCeilingPass
    ? `TLP ceiling verified (${tlp})`
    : `Blocked: ${tlp} cannot transmit externally from ${custodyTier}`;

  // #073 Airgap Bloom token check
  let bloomHitCount = 0;
  for (const tok of bloomTokens) {
    const clean = tok.trim().toLowerCase();
    if (clean.length >= 4 && lower.includes(clean)) {
      bloomHitCount += 1;
    }
  }
  const bloomClean = bloomHitCount === 0;

  // #082 EXIF / local filesystem path / metadata check
  const metadataIssues: string[] = [];
  if (/exif|gpslatitude|gpslongitude|gps\s*tag/i.test(body)) {
    metadataIssues.push('Unstripped EXIF / GPS tag detected');
  }
  if (/\/home\/[a-z0-9._-]+\/|\/users\/[a-z0-9._-]+\/|c:\\users\\/i.test(body)) {
    metadataIssues.push('Local host filesystem path leak detected');
  }
  if (/\/author\s*\(|xmp:creatortool/i.test(body)) {
    metadataIssues.push('Raw PDF/XMP author metadata detected');
  }

  return {
    tlpCeilingPass,
    tlpCeilingDetail,
    bloomClean,
    bloomHitCount,
    metadataScrubbed: metadataIssues.length === 0,
    metadataIssues,
    recipientVerified: Boolean(recipient && recipient.includes('@')),
    recipientDomain: recipient?.includes('@') ? recipient.split('@')[1] : undefined,
    checkedAt: new Date().toISOString(),
  };
}

export function scrubOpsecPayload(body: string): string {
  return body
    .replace(/EXIF[^\n]*|GPSLatitude[^\n]*|GPSLongitude[^\n]*/gi, '[SCRUBBED_METADATA]')
    .replace(/\/home\/[a-z0-9._-]+\/[^\s"']*/gi, '[SCRUBBED_PATH]')
    .replace(/\/Users\/[a-z0-9._-]+\/[^\s"']*/g, '[SCRUBBED_PATH]')
    .replace(/C:\\Users\\[^\s"']*/gi, '[SCRUBBED_PATH]');
}

export function newInboxId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function computeSnoozeIso(preset: 'after_focus' | 'tomorrow_0900' | 'next_monday'): string {
  const now = new Date();
  if (preset === 'after_focus') {
    return new Date(now.getTime() + 90 * 60_000).toISOString();
  }
  if (preset === 'tomorrow_0900') {
    const next = new Date(now);
    next.setDate(next.getDate() + 1);
    next.setHours(9, 0, 0, 0);
    return next.toISOString();
  }
  const monday = new Date(now);
  const daysUntilMon = ((8 - monday.getDay()) % 7) || 7;
  monday.setDate(monday.getDate() + daysUntilMon);
  monday.setHours(9, 0, 0, 0);
  return monday.toISOString();
}
