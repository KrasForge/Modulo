import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Clock,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  Radio,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Badge, Button, Input, Textarea, cn } from '@/ui';
import {
  enclaveMetaFor,
  newInboxId,
  type CommsMessageItem,
  type CrmContact,
  type CustodyEnclave,
  type TlpLevel,
} from './inboxHubModel';

export type CommsChannelMode = 'mail_letters' | 'matrix_drops' | 'posse_briefings';

export interface StageOutboundPayload {
  title: string;
  recipient: string;
  body: string;
  tlp: TlpLevel;
  channel: CommsMessageItem['channel'];
  missionRef?: string;
  contactId?: string;
  pgpFingerprint?: string;
  sourceMessageId?: string;
}

export interface CreateWaitingClockInput {
  title: string;
  summaryPreview: string;
  sourcePluginId: string;
  slaDueAt: string;
  contactId?: string;
  missionId?: string;
  gatePayload?: Record<string, unknown>;
}

export interface CommsChannelViewProps {
  mode: CommsChannelMode;
  activeEnclave: CustodyEnclave;
  messages: CommsMessageItem[];
  contacts: CrmContact[];
  onAddMessage: (message: CommsMessageItem) => void;
  onUpdateMessage: (id: string, patch: Partial<CommsMessageItem>) => void;
  onArchiveMessage: (id: string) => void;
  onStageOutbound: (payload: StageOutboundPayload) => void | Promise<void>;
  onCreateWaitingClock: (input: CreateWaitingClockInput) => void | Promise<void>;
  onUpsertContact: (contact: CrmContact) => void;
  onOpenPeopleCrm?: (contactId?: string) => void;
}

interface ModeConfig {
  title: string;
  subtitle: string;
  pluginTags: string;
  icon: typeof Mail;
  channels: readonly CommsMessageItem['channel'][];
}

const CHANNEL_LABELS: Record<CommsMessageItem['channel'], string> = {
  mail: 'Email (#147)',
  letter: 'Letter (#158)',
  matrix: 'Matrix (#149)',
  signal: 'Signal (#150)',
  telegram: 'Telegram (#150)',
  encrypted_drop: 'Encrypted Drop (#156)',
  survey: 'Intake Form (#160)',
  posse: 'POSSE (#152)',
  digest: 'Briefing (#155)',
};

const MODE_CONFIGS: Record<CommsChannelMode, ModeConfig> = {
  mail_letters: {
    title: 'Mail & Letters',
    subtitle: 'JMAP/IMAP correspondence & statutory mail archive. Outbound drafts quarantine in #052.',
    pluginTags: '#147 · #158',
    icon: Mail,
    channels: ['mail', 'letter'],
  },
  matrix_drops: {
    title: 'Matrix & Intake Drops',
    subtitle: 'Encrypted Matrix rooms, Signal/Telegram ingests, client drop portals, and scoping forms.',
    pluginTags: '#149 · #150 · #156 · #160',
    icon: MessageSquare,
    channels: ['matrix', 'signal', 'telegram', 'encrypted_drop', 'survey'],
  },
  posse_briefings: {
    title: 'POSSE & Briefings',
    subtitle: 'Syndicated POSSE posts and compiled newsletter digests staged through #052 OPSEC Airlock.',
    pluginTags: '#152 · #155',
    icon: Radio,
    channels: ['posse', 'digest'],
  },
};

const TLP_OPTIONS: readonly TlpLevel[] = ['TLP:CLEAR', 'TLP:AMBER', 'TLP:RED'];

function normalizeHandle(value?: string): string {
  return (value ?? '').trim().toLowerCase();
}

function normalizePgp(value?: string): string {
  return (value ?? '').replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
}

function defaultWaitingDueDate(): string {
  const d = new Date(Date.now() + 3 * 24 * 60 * 60_000);
  return d.toISOString().slice(0, 10);
}

function formatShortTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function tlpBadgeClass(tlp: TlpLevel): string {
  if (tlp === 'TLP:RED') return 'border-destructive/40 bg-destructive/10 text-destructive';
  if (tlp === 'TLP:AMBER') return 'border-warning/40 bg-warning/10 text-warning';
  return 'border-border bg-surface-2 text-muted-foreground';
}

function PgpBadge({ status, compact }: { status: CommsMessageItem['pgpStatus']; compact?: boolean }) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-primary/35 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary">
        <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
        {compact ? 'PGP OK' : 'PGP / S-MIME Verified'}
      </span>
    );
  }
  if (status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-warning">
        <ShieldAlert className="size-3 shrink-0" aria-hidden="true" />
        {compact ? 'Unverified' : 'Signature Unverified'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
      <Shield className="size-3 shrink-0" aria-hidden="true" />
      Unsigned
    </span>
  );
}

function findMatchingContact(message: CommsMessageItem, contacts: CrmContact[]): CrmContact | undefined {
  if (message.contactId) {
    const direct = contacts.find((c) => c.id === message.contactId);
    if (direct) return direct;
  }
  const handle = normalizeHandle(message.senderHandle);
  const pgp = normalizePgp(message.pgpFingerprint);
  return contacts.find((c) => {
    if (pgp && normalizePgp(c.pgpFingerprint) === pgp) return true;
    if (handle) {
      if (normalizeHandle(c.email) === handle) return true;
      if (normalizeHandle(c.matrixId) === handle) return true;
      if (normalizeHandle(c.github) === handle.replace(/^@/, '')) return true;
      if (normalizeHandle(c.ens) === handle) return true;
    }
    return false;
  });
}

function daysSinceIso(iso?: string): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
}

export function CommsChannelView({
  mode,
  activeEnclave,
  messages,
  contacts,
  onAddMessage,
  onUpdateMessage,
  onArchiveMessage,
  onStageOutbound,
  onCreateWaitingClock,
  onUpsertContact,
  onOpenPeopleCrm,
}: CommsChannelViewProps) {
  const config = MODE_CONFIGS[mode];
  const enclaveMeta = enclaveMetaFor(activeEnclave);
  const ModeIcon = config.icon;

  const [channelFilter, setChannelFilter] = useState<'all' | CommsMessageItem['channel']>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [composerMode, setComposerMode] = useState<'none' | 'inbound' | 'outbound'>('none');

  // Inline Inbound / Outbound composer state
  const [draftChannel, setDraftChannel] = useState<CommsMessageItem['channel']>(config.channels[0]);
  const [draftPartyName, setDraftPartyName] = useState('');
  const [draftPartyHandle, setDraftPartyHandle] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftTlp, setDraftTlp] = useState<TlpLevel>(enclaveMeta.defaultTlp);
  const [draftPgpStatus, setDraftPgpStatus] = useState<CommsMessageItem['pgpStatus']>('unsigned');
  const [draftPgpFp, setDraftPgpFp] = useState('');
  const [draftMissionRef, setDraftMissionRef] = useState('');
  const [composerNotice, setComposerNotice] = useState<string | null>(null);

  // Thread reply composer state
  const [replyBody, setReplyBody] = useState('');
  const [waitingDueDate, setWaitingDueDate] = useState(defaultWaitingDueDate);
  const [replyNotice, setReplyNotice] = useState<string | null>(null);
  const [quickTouchNote, setQuickTouchNote] = useState('');

  // Reset mode-specific filters/defaults when switching mode or enclave
  useEffect(() => {
    setChannelFilter('all');
    setDraftChannel(config.channels[0]);
    setDraftTlp(enclaveMeta.defaultTlp);
    setComposerMode('none');
    setComposerNotice(null);
    setReplyNotice(null);
  }, [mode, activeEnclave, config.channels, enclaveMeta.defaultTlp]);

  const modeMessages = useMemo(() => {
    return messages
      .filter(
        (m) =>
          !m.archived &&
          m.custodyTier === activeEnclave &&
          config.channels.includes(m.channel),
      )
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }, [messages, activeEnclave, config.channels]);

  const channelCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const ch of config.channels) counts[ch] = 0;
    for (const m of modeMessages) {
      counts[m.channel] = (counts[m.channel] ?? 0) + 1;
    }
    return counts;
  }, [modeMessages, config.channels]);

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return modeMessages.filter((m) => {
      if (channelFilter !== 'all' && m.channel !== channelFilter) return false;
      if (!q) return true;
      return (
        m.subject.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q) ||
        m.senderHandle.toLowerCase().includes(q) ||
        m.body.toLowerCase().includes(q) ||
        (m.missionRef ?? '').toLowerCase().includes(q)
      );
    });
  }, [modeMessages, channelFilter, searchQuery]);

  const selectedMessage = useMemo(() => {
    if (filteredMessages.length === 0) return null;
    if (selectedId) {
      const found = filteredMessages.find((m) => m.id === selectedId);
      if (found) return found;
    }
    return filteredMessages[0];
  }, [filteredMessages, selectedId]);

  const matchedContact = useMemo(() => {
    if (!selectedMessage) return undefined;
    return findMatchingContact(selectedMessage, contacts);
  }, [selectedMessage, contacts]);

  const resetComposerFields = () => {
    setDraftPartyName('');
    setDraftPartyHandle('');
    setDraftSubject('');
    setDraftBody('');
    setDraftPgpStatus('unsigned');
    setDraftPgpFp('');
    setDraftMissionRef('');
    setDraftTlp(enclaveMeta.defaultTlp);
  };

  const handleLogInbound = () => {
    if (!draftSubject.trim() || !draftPartyHandle.trim()) return;
    const msg: CommsMessageItem = {
      id: newInboxId('msg'),
      channel: draftChannel,
      custodyTier: activeEnclave,
      tlp: draftTlp,
      direction: 'inbound',
      senderName: draftPartyName.trim() || draftPartyHandle.trim(),
      senderHandle: draftPartyHandle.trim(),
      subject: draftSubject.trim(),
      body: draftBody.trim(),
      receivedAt: new Date().toISOString(),
      pgpStatus: draftPgpStatus,
      pgpFingerprint: draftPgpFp.trim() || undefined,
      missionRef: draftMissionRef.trim() || undefined,
    };
    const linked = findMatchingContact(msg, contacts);
    if (linked) msg.contactId = linked.id;
    onAddMessage(msg);
    setSelectedId(msg.id);
    resetComposerFields();
    setComposerMode('none');
    setComposerNotice(`Logged inbound ${CHANNEL_LABELS[msg.channel]} thread.`);
  };

  const handleStageOutboundCompose = async () => {
    if (!draftSubject.trim() || !draftPartyHandle.trim() || !draftBody.trim()) return;
    const matched = contacts.find(
      (c) =>
        normalizeHandle(c.email) === normalizeHandle(draftPartyHandle) ||
        normalizeHandle(c.matrixId) === normalizeHandle(draftPartyHandle),
    );
    const draftMsg: CommsMessageItem = {
      id: newInboxId('draft'),
      channel: draftChannel,
      custodyTier: activeEnclave,
      tlp: draftTlp,
      direction: 'outbound_draft',
      senderName: draftPartyName.trim() || matched?.name || draftPartyHandle.trim(),
      senderHandle: draftPartyHandle.trim(),
      subject: draftSubject.trim(),
      body: draftBody.trim(),
      receivedAt: new Date().toISOString(),
      pgpStatus: matched?.pgpFingerprint ? 'verified' : 'unsigned',
      pgpFingerprint: matched?.pgpFingerprint,
      contactId: matched?.id,
      missionRef: draftMissionRef.trim() || undefined,
    };
    await onStageOutbound({
      title: draftMsg.subject,
      recipient: draftMsg.senderHandle,
      body: draftMsg.body,
      tlp: draftMsg.tlp,
      channel: draftMsg.channel,
      missionRef: draftMsg.missionRef,
      contactId: matched?.id,
      pgpFingerprint: matched?.pgpFingerprint,
      sourceMessageId: draftMsg.id,
    });
    onAddMessage(draftMsg);
    setSelectedId(draftMsg.id);
    resetComposerFields();
    setComposerMode('none');
    setComposerNotice(
      'Quarantined in #052 Outbound Comms Airlock for OPSEC / TLP / Bloom pre-flight & Ed25519 sign-off. Not transmitted.',
    );
  };

  const handleStageReply = async (alsoLogWaiting: boolean) => {
    if (!selectedMessage) return;
    const trimmedReply = replyBody.trim();
    if (!trimmedReply && !alsoLogWaiting) return;

    const replySubject = selectedMessage.subject.startsWith('Re:')
      ? selectedMessage.subject
      : `Re: ${selectedMessage.subject}`;

    if (trimmedReply) {
      await onStageOutbound({
        title: replySubject,
        recipient: selectedMessage.senderHandle,
        body: trimmedReply,
        tlp: selectedMessage.tlp,
        channel: selectedMessage.channel,
        missionRef: selectedMessage.missionRef,
        contactId: matchedContact?.id ?? selectedMessage.contactId,
        pgpFingerprint: matchedContact?.pgpFingerprint ?? selectedMessage.pgpFingerprint,
        sourceMessageId: selectedMessage.id,
      });
    }

    if (alsoLogWaiting) {
      const dueIso = waitingDueDate
        ? new Date(`${waitingDueDate}T17:00:00Z`).toISOString()
        : new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString();
      await onCreateWaitingClock({
        title: `Waiting on ${selectedMessage.senderName}: ${selectedMessage.subject}`,
        summaryPreview: trimmedReply
          ? `Reply staged in #052 Airlock · awaiting response from ${selectedMessage.senderHandle}`
          : `Awaiting response from ${selectedMessage.senderHandle} (${CHANNEL_LABELS[selectedMessage.channel]})`,
        sourcePluginId: 'tasks.delegation_waiting_for',
        slaDueAt: dueIso,
        contactId: matchedContact?.id ?? selectedMessage.contactId,
        missionId: selectedMessage.missionRef,
        gatePayload: {
          clockKind: 'waiting_for',
          threadId: selectedMessage.id,
          channel: selectedMessage.channel,
          counterparty: selectedMessage.senderName,
          senderHandle: selectedMessage.senderHandle,
          pgpFingerprint: selectedMessage.pgpFingerprint ?? matchedContact?.pgpFingerprint,
        },
      });
      onUpdateMessage(selectedMessage.id, { waitingDueAt: dueIso });
      setReplyNotice(
        trimmedReply
          ? 'Reply staged in #052 Airlock (not transmitted) & Waiting-On clock (#042) logged.'
          : 'Waiting-On clock (#042) logged for this thread.',
      );
    } else {
      setReplyNotice(
        'Reply staged in #052 Outbound Comms Airlock for pre-flight & Ed25519 sign-off. Not transmitted.',
      );
    }

    setReplyBody('');
  };

  // Keyboard chord `w` when viewing a thread outside inputs -> Reply & Log Waiting-On (#042)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'w' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!selectedMessage) return;
      event.preventDefault();
      void handleStageReply(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleSaveSenderToCrm = () => {
    if (!selectedMessage) return;
    const isMatrix = selectedMessage.channel === 'matrix' || selectedMessage.senderHandle.startsWith('@');
    const isEmail = selectedMessage.senderHandle.includes('@') && !selectedMessage.senderHandle.startsWith('@');
    const nowIso = new Date().toISOString();
    const newContact: CrmContact = {
      id: newInboxId('crm'),
      name: selectedMessage.senderName || selectedMessage.senderHandle,
      email: isEmail ? selectedMessage.senderHandle : undefined,
      matrixId: isMatrix ? selectedMessage.senderHandle : undefined,
      pgpFingerprint: selectedMessage.pgpFingerprint,
      reconnectCadenceDays: 30,
      lastTouchAt: nowIso,
      sharedMissions: selectedMessage.missionRef ? [selectedMessage.missionRef] : [],
      touchpoints: [
        {
          date: nowIso.slice(0, 10),
          summary: `${CHANNEL_LABELS[selectedMessage.channel]}: ${selectedMessage.subject}`,
        },
      ],
    };
    onUpsertContact(newContact);
    onUpdateMessage(selectedMessage.id, { contactId: newContact.id });
  };

  const handleQuickLogTouchpoint = () => {
    if (!matchedContact || !quickTouchNote.trim()) return;
    const nowIso = new Date().toISOString();
    const updated: CrmContact = {
      ...matchedContact,
      lastTouchAt: nowIso,
      touchpoints: [
        { date: nowIso.slice(0, 10), summary: quickTouchNote.trim() },
        ...matchedContact.touchpoints,
      ],
    };
    onUpsertContact(updated);
    setQuickTouchNote('');
  };

  const contactDaysSince = daysSinceIso(matchedContact?.lastTouchAt);
  const contactOverdue =
    Boolean(matchedContact?.reconnectCadenceDays) &&
    contactDaysSince !== null &&
    contactDaysSince >= (matchedContact?.reconnectCadenceDays ?? 0);

  return (
    <div
      data-testid={`inbox-comms-${mode}`}
      className="grid h-full min-h-0 flex-1 grid-cols-1 overflow-hidden bg-background xl:grid-cols-[minmax(0,1fr)_22rem]"
    >
      {/* LEFT PANE: Inline Intake/Outbound Bar, Filters, and Thread List */}
      <div className="flex min-h-0 flex-col overflow-hidden">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ModeIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <h2 className="truncate text-sm font-semibold text-foreground">{config.title}</h2>
              <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {config.pluginTags}
              </span>
              <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-subtle-foreground">
                {enclaveMeta.shortLabel}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{config.subtitle}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant={composerMode === 'inbound' ? 'primary' : 'outline'}
              className="h-7 gap-1 px-2.5 text-xs"
              onClick={() => {
                setComposerMode((prev) => (prev === 'inbound' ? 'none' : 'inbound'));
                setComposerNotice(null);
              }}
            >
              <Plus className="size-3.5" />
              Log Inbound
            </Button>
            <Button
              size="sm"
              variant={composerMode === 'outbound' ? 'primary' : 'secondary'}
              className="h-7 gap-1 px-2.5 text-xs"
              onClick={() => {
                setComposerMode((prev) => (prev === 'outbound' ? 'none' : 'outbound'));
                setComposerNotice(null);
              }}
            >
              <Lock className="size-3.5" />
              Compose Outbound
            </Button>
          </div>
        </div>

        {/* Inline Composer Bar (Zero Modals) */}
        {composerMode !== 'none' && (
          <div className="border-b border-border bg-surface/60 px-4 py-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                {composerMode === 'inbound' ? (
                  <>
                    <Plus className="size-3.5 text-primary" />
                    Log Inbound Thread
                  </>
                ) : (
                  <>
                    <Lock className="size-3.5 text-warning" />
                    Compose Outbound — Stages Strictly in #052 Airlock
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setComposerMode('none')}
                className="rounded p-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                aria-label="Close inline composer"
              >
                <X className="size-3.5" />
              </button>
            </div>

            {composerMode === 'outbound' && (
              <div className="mb-2.5 flex items-center gap-2 rounded-md border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                <ShieldAlert className="size-3.5 shrink-0" />
                <span>
                  INBOX-INV-03 enforced: submitting stages this draft in{' '}
                  <strong className="font-mono">#052 outbound_comms_gate</strong> for TLP, Bloom, and EXIF
                  pre-flight. Nothing transmits directly.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={draftChannel}
                onChange={(e) => setDraftChannel(e.target.value as CommsMessageItem['channel'])}
                aria-label="Channel"
                className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                {config.channels.map((ch) => (
                  <option key={ch} value={ch}>
                    {CHANNEL_LABELS[ch]}
                  </option>
                ))}
              </select>
              <Input
                value={draftPartyName}
                onChange={(e) => setDraftPartyName(e.target.value)}
                placeholder={composerMode === 'inbound' ? 'Sender name' : 'Recipient name'}
                className="h-8 bg-background text-xs"
              />
              <Input
                value={draftPartyHandle}
                onChange={(e) => setDraftPartyHandle(e.target.value)}
                placeholder={
                  composerMode === 'inbound'
                    ? 'Sender address / @matrix:id'
                    : 'Recipient address / @matrix:id'
                }
                className="h-8 bg-background font-mono text-xs"
              />
              <select
                value={draftTlp}
                onChange={(e) => setDraftTlp(e.target.value as TlpLevel)}
                aria-label="TLP classification"
                className="h-8 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
              >
                {TLP_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                value={draftSubject}
                onChange={(e) => setDraftSubject(e.target.value)}
                placeholder="Subject / thread title"
                className="h-8 bg-background text-xs sm:col-span-2"
              />
              <Input
                value={draftMissionRef}
                onChange={(e) => setDraftMissionRef(e.target.value)}
                placeholder="Mission ref (optional)"
                className="h-8 bg-background font-mono text-xs"
              />
            </div>

            {composerMode === 'inbound' && (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={draftPgpStatus}
                  onChange={(e) => setDraftPgpStatus(e.target.value as CommsMessageItem['pgpStatus'])}
                  aria-label="PGP or S-MIME verification status"
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                >
                  <option value="verified">PGP / S-MIME Verified</option>
                  <option value="unverified">Signature Unverified</option>
                  <option value="unsigned">Unsigned</option>
                </select>
                <Input
                  value={draftPgpFp}
                  onChange={(e) => setDraftPgpFp(e.target.value)}
                  placeholder="PGP fingerprint (e.g. 0x9F4A...88C1)"
                  className="h-8 bg-background font-mono text-xs"
                />
              </div>
            )}

            <Textarea
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder={
                composerMode === 'inbound'
                  ? 'Paste inbound message, drop payload, or letter summary…'
                  : 'Write outbound message body to stage into #052 OPSEC Airlock…'
              }
              rows={3}
              className="mt-2 min-h-[72px] bg-background text-xs"
            />

            <div className="mt-2 flex items-center justify-end gap-2">
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setComposerMode('none')}>
                Cancel
              </Button>
              {composerMode === 'inbound' ? (
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  disabled={!draftSubject.trim() || !draftPartyHandle.trim()}
                  onClick={handleLogInbound}
                >
                  Save Inbound Thread
                </Button>
              ) : (
                <Button
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  disabled={!draftSubject.trim() || !draftPartyHandle.trim() || !draftBody.trim()}
                  onClick={() => void handleStageOutboundCompose()}
                >
                  <Lock className="size-3" />
                  Stage in #052 Airlock
                </Button>
              )}
            </div>
          </div>
        )}

        {composerNotice && (
          <div className="flex items-center justify-between gap-2 border-b border-primary/25 bg-primary/10 px-4 py-1.5 text-xs text-primary">
            <span>{composerNotice}</span>
            <button
              type="button"
              onClick={() => setComposerNotice(null)}
              className="text-primary/80 hover:text-primary"
              aria-label="Dismiss status notice"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* Sub-filter Pills & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface/20 px-4 py-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              className={cn(
                'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                channelFilter === 'all'
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              All ({modeMessages.length})
            </button>
            {config.channels.map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                  channelFilter === ch
                    ? 'bg-primary/15 text-primary'
                    : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                )}
              >
                {CHANNEL_LABELS[ch]} ({channelCounts[ch] ?? 0})
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1.5 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search threads, senders…"
              aria-label="Search threads"
              className="h-7 bg-background pl-8 text-xs"
            />
          </div>
        </div>

        {/* Thread List */}
        <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border/70">
          {filteredMessages.length === 0 ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 py-12 text-center">
              <ModeIcon className="mb-2 size-6 text-muted-foreground/60" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">
                No {config.title.toLowerCase()} in {enclaveMeta.label}
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Use <span className="font-medium text-foreground">+ Log Inbound</span> to record incoming
                correspondence or <span className="font-medium text-foreground">+ Compose Outbound</span> to stage
                an airlocked draft in #052.
              </p>
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const isSelected = selectedMessage?.id === msg.id;
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(msg.id);
                    setReplyNotice(null);
                  }}
                  className={cn(
                    'flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors',
                    isSelected
                      ? 'bg-primary/10 ring-1 ring-inset ring-primary/30'
                      : 'hover:bg-surface/60',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">{msg.senderName}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        {msg.senderHandle}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                      {formatShortTimestamp(msg.receivedAt)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">{msg.subject}</span>
                    <PgpBadge status={msg.pgpStatus} compact />
                  </div>

                  <p className="line-clamp-2 text-xs text-muted-foreground">{msg.body || 'No preview text.'}</p>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-subtle-foreground">
                      {CHANNEL_LABELS[msg.channel]}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                        tlpBadgeClass(msg.tlp),
                      )}
                    >
                      {msg.tlp}
                    </span>
                    {msg.direction === 'outbound_draft' && (
                      <span className="inline-flex items-center gap-1 rounded border border-warning/35 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] text-warning">
                        <Lock className="size-2.5" />
                        Staged #052
                      </span>
                    )}
                    {msg.missionRef && (
                      <span className="rounded bg-info/10 px-1.5 py-0.5 font-mono text-[10px] text-info">
                        {msg.missionRef}
                      </span>
                    )}
                    {msg.waitingDueAt && (
                      <span className="inline-flex items-center gap-1 rounded border border-info/30 bg-info/10 px-1.5 py-0.5 font-mono text-[10px] text-info">
                        <Clock className="size-2.5" />
                        Waiting #042
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT PANE (22rem on xl): Thread Reader + Reply Composer + Persistent Sender CRM Dossier (#148) */}
      <aside className="flex min-h-0 flex-col border-t border-border bg-surface/35 xl:border-t-0 xl:border-l">
        {/* Top: Selected Thread Reader & Reply Composer */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3.5">
          {!selectedMessage ? (
            <div className="flex flex-1 flex-col items-center justify-center py-8 text-center text-xs text-muted-foreground">
              Select a thread to inspect verification metadata, compose an airlocked reply, or view the sender CRM
              dossier.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-border pb-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                        tlpBadgeClass(selectedMessage.tlp),
                      )}
                    >
                      {selectedMessage.tlp}
                    </span>
                    <PgpBadge status={selectedMessage.pgpStatus} />
                  </div>
                  <h3 className="mt-1.5 text-sm font-semibold leading-snug text-foreground">
                    {selectedMessage.subject}
                  </h3>
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {selectedMessage.direction === 'outbound_draft' ? 'To: ' : 'From: '}
                    {selectedMessage.senderName} &lt;{selectedMessage.senderHandle}&gt;
                  </p>
                  {selectedMessage.pgpFingerprint && (
                    <p className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-subtle-foreground">
                      <KeyRound className="size-3 shrink-0 text-primary" />
                      <span className="truncate">{selectedMessage.pgpFingerprint}</span>
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => onArchiveMessage(selectedMessage.id)}
                  title="Archive thread"
                  aria-label="Archive thread"
                >
                  <Archive className="size-3.5" />
                </Button>
              </div>

              {/* Message Body */}
              <div className="my-3 rounded-lg border border-border/80 bg-background/80 p-3 text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                {selectedMessage.body || 'Empty message payload.'}
              </div>

              {/* Inline Reply Composer */}
              <div className="mt-auto space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Airlocked Reply Composer
                  </span>
                  <span className="font-mono text-[10px] text-warning">Stages in #052</span>
                </div>

                <Textarea
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder={`Draft reply to ${selectedMessage.senderHandle} (never transmits directly)…`}
                  rows={3}
                  className="min-h-[68px] bg-background text-xs"
                />

                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <label htmlFor="waiting-due-date" className="shrink-0">
                    Waiting-On SLA (#042) due:
                  </label>
                  <Input
                    id="waiting-due-date"
                    type="date"
                    value={waitingDueDate}
                    onChange={(e) => setWaitingDueDate(e.target.value)}
                    className="h-7 w-36 bg-background font-mono text-[11px]"
                  />
                </div>

                {replyNotice && (
                  <div className="rounded border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-[11px] text-primary">
                    {replyNotice}
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <Button
                    size="sm"
                    className="h-8 w-full justify-center gap-1.5 text-xs"
                    disabled={!replyBody.trim()}
                    onClick={() => void handleStageReply(false)}
                  >
                    <Send className="size-3.5" />
                    Stage Reply in Airlock (#052)
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-full justify-center gap-1.5 text-xs"
                    onClick={() => void handleStageReply(true)}
                  >
                    <Clock className="size-3.5" />
                    [w] Reply &amp; Log Waiting-On (#042)
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Persistent Lower-Right: Sender CRM Dossier (#148) */}
        <div
          data-testid="sender-crm-dossier"
          className="shrink-0 border-t border-border bg-surface/70 p-3.5"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Users className="size-3.5 text-primary" aria-hidden="true" />
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Sender CRM Dossier (#148)
              </span>
            </div>
            {matchedContact && onOpenPeopleCrm && (
              <button
                type="button"
                onClick={() => onOpenPeopleCrm(matchedContact.id)}
                className="text-[11px] font-medium text-primary hover:underline"
              >
                Open Rolodex
              </button>
            )}
          </div>

          {!selectedMessage ? (
            <p className="text-xs text-muted-foreground">No active sender selected.</p>
          ) : !matchedContact ? (
            <div className="space-y-2 rounded-lg border border-dashed border-border bg-background/60 p-2.5">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-foreground">{selectedMessage.senderName}</p>
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  {selectedMessage.senderHandle}
                </p>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Sender not yet recorded in Personal CRM (#148).
              </p>
              <Button
                size="sm"
                variant="outline"
                className="h-7 w-full gap-1.5 text-xs"
                onClick={handleSaveSenderToCrm}
              >
                <UserPlus className="size-3.5" />
                + Save sender to CRM
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">{matchedContact.name}</p>
                  {(matchedContact.role || matchedContact.org) && (
                    <p className="truncate text-[11px] text-muted-foreground">
                      {[matchedContact.role, matchedContact.org].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                {matchedContact.reconnectCadenceDays ? (
                  <Badge
                    variant="outline"
                    className={cn(
                      'shrink-0 font-mono text-[10px]',
                      contactOverdue
                        ? 'border-warning/40 bg-warning/10 text-warning'
                        : 'border-border text-muted-foreground',
                    )}
                  >
                    {contactOverdue
                      ? `Overdue (${contactDaysSince}d/${matchedContact.reconnectCadenceDays}d)`
                      : `Every ${matchedContact.reconnectCadenceDays}d`}
                  </Badge>
                ) : null}
              </div>

              {matchedContact.pgpFingerprint && (
                <div className="flex items-center gap-1.5 rounded bg-surface-2 px-2 py-1 font-mono text-[10px] text-subtle-foreground">
                  <KeyRound className="size-3 shrink-0 text-primary" />
                  <span className="truncate">{matchedContact.pgpFingerprint}</span>
                </div>
              )}

              {matchedContact.sharedMissions.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {matchedContact.sharedMissions.map((m) => (
                    <span
                      key={m}
                      className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-1">
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Last 3 Touchpoints
                </p>
                {matchedContact.touchpoints.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No touchpoints logged yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {matchedContact.touchpoints.slice(0, 3).map((tp, idx) => (
                      <li
                        key={`${tp.date}-${idx}`}
                        className="flex items-baseline gap-1.5 text-[11px] text-foreground/90"
                      >
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {tp.date}
                        </span>
                        <span className="truncate">{tp.summary}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <Input
                  value={quickTouchNote}
                  onChange={(e) => setQuickTouchNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQuickLogTouchpoint();
                    }
                  }}
                  placeholder="Quick touchpoint note…"
                  className="h-7 bg-background text-[11px]"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 shrink-0 px-2 text-[11px]"
                  disabled={!quickTouchNote.trim()}
                  onClick={handleQuickLogTouchpoint}
                >
                  Log
                </Button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
