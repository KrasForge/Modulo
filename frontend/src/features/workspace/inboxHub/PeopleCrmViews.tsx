import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  Copy,
  GitMerge,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Badge, Button, Input, Switch, Textarea, cn } from '@/ui';
import { newInboxId, type AvailabilityLink, type CrmContact } from './inboxHubModel';

export interface PeopleCrmViewProps {
  contacts: CrmContact[];
  availabilityLinks: AvailabilityLink[];
  initialSelectedContactId?: string;
  onAddContact: (contact: CrmContact) => void;
  onUpdateContact: (id: string, patch: Partial<CrmContact>) => void;
  onDeleteContact: (id: string) => void;
  onMergeContacts: (primaryId: string, duplicateIds: string[], merged: CrmContact) => void;
  onAddAvailabilityLink: (link: AvailabilityLink) => void;
  onUpdateAvailabilityLink: (id: string, patch: Partial<AvailabilityLink>) => void;
  onDeleteAvailabilityLink: (id: string) => void;
}

type CrmTab = 'contacts' | 'reconnect' | 'dedup' | 'availability';

interface DedupCluster {
  key: string;
  matchedSignals: string[];
  members: CrmContact[];
}

function normalizeEmail(v?: string): string {
  return (v ?? '').trim().toLowerCase();
}

function normalizeMatrix(v?: string): string {
  return (v ?? '').trim().toLowerCase();
}

function normalizeGithub(v?: string): string {
  return (v ?? '').trim().replace(/^@/, '').toLowerCase();
}

function normalizePgp(v?: string): string {
  return (v ?? '').replace(/^0x/i, '').replace(/\s+/g, '').toUpperCase();
}

function normalizeEns(v?: string): string {
  return (v ?? '').trim().toLowerCase();
}

function daysSince(iso?: string): number | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return null;
  return Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Deterministic multi-channel identity deduplication (#157):
 * Clusters contacts sharing email, Matrix ID, GitHub handle, PGP fingerprint, or ENS.
 */
function detectDuplicateClusters(contacts: CrmContact[]): DedupCluster[] {
  if (contacts.length < 2) return [];
  const parent = contacts.map((_, i) => i);
  const find = (x: number): number => {
    let curr = x;
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]];
      curr = parent[curr];
    }
    return curr;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const identityBuckets = new Map<string, number[]>();
  const addKey = (label: string, value: string, idx: number) => {
    if (!value) return;
    const composite = `${label}:${value}`;
    const list = identityBuckets.get(composite);
    if (list) {
      list.push(idx);
    } else {
      identityBuckets.set(composite, [idx]);
    }
  };

  contacts.forEach((c, idx) => {
    addKey('email', normalizeEmail(c.email), idx);
    addKey('matrix', normalizeMatrix(c.matrixId), idx);
    addKey('github', normalizeGithub(c.github), idx);
    addKey('pgp', normalizePgp(c.pgpFingerprint), idx);
    addKey('ens', normalizeEns(c.ens), idx);
  });

  const signalsByRoot = new Map<number, Set<string>>();
  identityBuckets.forEach((indices, signal) => {
    if (indices.length < 2) return;
    for (let i = 1; i < indices.length; i++) {
      union(indices[0], indices[i]);
    }
    const root = find(indices[0]);
    const set = signalsByRoot.get(root) ?? new Set<string>();
    set.add(signal);
    signalsByRoot.set(root, set);
  });

  const groups = new Map<number, CrmContact[]>();
  contacts.forEach((c, idx) => {
    const root = find(idx);
    const list = groups.get(root) ?? [];
    list.push(c);
    groups.set(root, list);
  });

  const clusters: DedupCluster[] = [];
  groups.forEach((members, root) => {
    if (members.length < 2) return;
    const signals = new Set<string>();
    signalsByRoot.forEach((set, sigRoot) => {
      if (find(sigRoot) === root) {
        set.forEach((s) => signals.add(s));
      }
    });
    clusters.push({
      key: members.map((m) => m.id).sort().join('|'),
      matchedSignals: [...signals],
      members,
    });
  });

  return clusters;
}

function buildMergedContact(primary: CrmContact, others: CrmContact[]): CrmContact {
  const all = [primary, ...others];
  const firstNonEmpty = (pick: (c: CrmContact) => string | undefined): string | undefined => {
    for (const c of all) {
      const val = pick(c)?.trim();
      if (val) return val;
    }
    return undefined;
  };

  const missions = [...new Set(all.flatMap((c) => c.sharedMissions).map((m) => m.trim()).filter(Boolean))];

  const touchMap = new Map<string, { date: string; summary: string }>();
  for (const c of all) {
    for (const tp of c.touchpoints) {
      const key = `${tp.date}|${tp.summary.trim().toLowerCase()}`;
      if (!touchMap.has(key)) touchMap.set(key, tp);
    }
  }
  const touchpoints = [...touchMap.values()].sort((a, b) => b.date.localeCompare(a.date));

  const lastTouchCandidates = all
    .map((c) => c.lastTouchAt)
    .filter((v): v is string => Boolean(v))
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime());

  const cadence = all
    .map((c) => c.reconnectCadenceDays)
    .filter((n): n is number => typeof n === 'number' && n > 0);

  const notesJoined = all
    .map((c) => c.notes?.trim())
    .filter((n): n is string => Boolean(n))
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .join('\n\n');

  return {
    id: primary.id,
    name: firstNonEmpty((c) => c.name) ?? primary.name,
    org: firstNonEmpty((c) => c.org),
    role: firstNonEmpty((c) => c.role),
    email: firstNonEmpty((c) => c.email),
    matrixId: firstNonEmpty((c) => c.matrixId),
    github: firstNonEmpty((c) => c.github),
    pgpFingerprint: firstNonEmpty((c) => c.pgpFingerprint),
    ens: firstNonEmpty((c) => c.ens),
    iban: firstNonEmpty((c) => c.iban),
    reconnectCadenceDays: cadence.length > 0 ? Math.min(...cadence) : undefined,
    lastTouchAt: lastTouchCandidates[0],
    sharedMissions: missions,
    touchpoints,
    notes: notesJoined || undefined,
  };
}

export function PeopleCrmView({
  contacts,
  availabilityLinks,
  initialSelectedContactId,
  onAddContact,
  onUpdateContact,
  onDeleteContact,
  onMergeContacts,
  onAddAvailabilityLink,
  onUpdateAvailabilityLink,
  onDeleteAvailabilityLink,
}: PeopleCrmViewProps) {
  const [activeTab, setActiveTab] = useState<CrmTab>('contacts');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedContactId ?? null);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline + Add contact bar
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newOrg, setNewOrg] = useState('');

  // Inline editor helpers for selected contact
  const [newMissionTag, setNewMissionTag] = useState('');
  const [newTouchSummary, setNewTouchSummary] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Reconnect queue quick touchpoint drafts
  const [reconnectDrafts, setReconnectDrafts] = useState<Record<string, string>>({});

  // Dedup primary choice per cluster
  const [primaryByCluster, setPrimaryByCluster] = useState<Record<string, string>>({});

  // Availability link inline creator & copy indicator
  const [linkTitle, setLinkTitle] = useState('');
  const [linkSlug, setLinkSlug] = useState('');
  const [linkDuration, setLinkDuration] = useState('30');
  const [linkWindow, setLinkWindow] = useState('Tue–Thu 14:00–17:00 UTC');
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedContactId) {
      setSelectedId(initialSelectedContactId);
      setActiveTab('contacts');
    }
  }, [initialSelectedContactId]);

  const overdueContacts = useMemo(() => {
    return contacts
      .map((contact) => {
        const cadence = contact.reconnectCadenceDays;
        if (!cadence || cadence <= 0) return null;
        const elapsed = daysSince(contact.lastTouchAt);
        const overdueDays = elapsed === null ? cadence : elapsed - cadence;
        if (elapsed !== null && elapsed < cadence) return null;
        return { contact, elapsed, overdueDays };
      })
      .filter((entry): entry is { contact: CrmContact; elapsed: number | null; overdueDays: number } =>
        Boolean(entry),
      )
      .sort((a, b) => b.overdueDays - a.overdueDays);
  }, [contacts]);

  const duplicateClusters = useMemo(() => detectDuplicateClusters(contacts), [contacts]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          (c.org ?? '').toLowerCase().includes(q) ||
          (c.role ?? '').toLowerCase().includes(q) ||
          (c.email ?? '').toLowerCase().includes(q) ||
          (c.matrixId ?? '').toLowerCase().includes(q) ||
          (c.github ?? '').toLowerCase().includes(q) ||
          (c.pgpFingerprint ?? '').toLowerCase().includes(q) ||
          (c.ens ?? '').toLowerCase().includes(q) ||
          c.sharedMissions.some((m) => m.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [contacts, searchQuery]);

  const selectedContact = useMemo(() => {
    if (filteredContacts.length === 0) return null;
    if (selectedId) {
      const found = filteredContacts.find((c) => c.id === selectedId);
      if (found) return found;
    }
    return filteredContacts[0];
  }, [filteredContacts, selectedId]);

  const handleAddContact = () => {
    if (!newName.trim()) return;
    const created: CrmContact = {
      id: newInboxId('crm'),
      name: newName.trim(),
      email: newEmail.trim() || undefined,
      org: newOrg.trim() || undefined,
      reconnectCadenceDays: 30,
      sharedMissions: [],
      touchpoints: [],
    };
    onAddContact(created);
    setSelectedId(created.id);
    setNewName('');
    setNewEmail('');
    setNewOrg('');
  };

  const handleAddMissionTag = () => {
    if (!selectedContact || !newMissionTag.trim()) return;
    const tag = newMissionTag.trim();
    if (!selectedContact.sharedMissions.includes(tag)) {
      onUpdateContact(selectedContact.id, {
        sharedMissions: [...selectedContact.sharedMissions, tag],
      });
    }
    setNewMissionTag('');
  };

  const handleRemoveMissionTag = (tag: string) => {
    if (!selectedContact) return;
    onUpdateContact(selectedContact.id, {
      sharedMissions: selectedContact.sharedMissions.filter((m) => m !== tag),
    });
  };

  const handleLogTouchpoint = (contact: CrmContact, summary: string) => {
    const clean = summary.trim();
    if (!clean) return;
    const nowIso = new Date().toISOString();
    onUpdateContact(contact.id, {
      lastTouchAt: nowIso,
      touchpoints: [{ date: nowIso.slice(0, 10), summary: clean }, ...contact.touchpoints],
    });
  };

  const handleAddAvailabilityLink = () => {
    if (!linkTitle.trim()) return;
    const slug = slugify(linkSlug || linkTitle) || newInboxId('slot');
    const durationMin = Math.max(5, Math.min(240, Number(linkDuration) || 30));
    onAddAvailabilityLink({
      id: newInboxId('avail'),
      slug,
      title: linkTitle.trim(),
      durationMin,
      windowLabel: linkWindow.trim() || 'Weekdays 14:00–17:00 UTC',
      active: true,
    });
    setLinkTitle('');
    setLinkSlug('');
  };

  const handleCopyBookingUrl = (link: AvailabilityLink) => {
    const url = `${window.location.origin}/book/${link.slug}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedLinkId(link.id);
    window.setTimeout(() => {
      setCopiedLinkId((prev) => (prev === link.id ? null : prev));
    }, 1800);
  };

  return (
    <div data-testid="inbox-people-crm" className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Top Header & Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Users className="size-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">People &amp; CRM</h2>
          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            #148 · #157 · #153
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'contacts', label: 'Contacts', count: contacts.length },
              { id: 'reconnect', label: 'Reconnect Queue', count: overdueContacts.length },
              { id: 'dedup', label: 'Dedup (#157)', count: duplicateClusters.length },
              { id: 'availability', label: 'Availability Links (#153)', count: availabilityLinks.length },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
            >
              <span>{tab.label}</span>
              <span
                className={cn(
                  'rounded-full px-1.5 py-px font-mono text-[10px] tabular-nums',
                  activeTab === tab.id
                    ? 'bg-primary/20 text-primary'
                    : tab.count > 0 && (tab.id === 'reconnect' || tab.id === 'dedup')
                      ? 'bg-warning/15 text-warning'
                      : 'bg-surface-2 text-muted-foreground',
                )}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: CONTACTS DIRECTORY (SPLIT PANE) */}
      {activeTab === 'contacts' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[20rem_minmax(0,1fr)]">
          {/* Left Directory List + Inline + Add Contact Bar */}
          <aside className="flex min-h-0 flex-col border-b border-border bg-surface/25 lg:border-r lg:border-b-0">
            <div className="space-y-2 border-b border-border p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                <UserPlus className="size-3.5 text-primary" />
                Add contact
              </div>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddContact();
                  }
                }}
                placeholder="Full name…"
                aria-label="New contact name"
                className="h-7 bg-background text-xs"
              />
              <div className="flex items-center gap-1.5">
                <Input
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="Email (optional)"
                  className="h-7 bg-background font-mono text-xs"
                />
                <Input
                  value={newOrg}
                  onChange={(e) => setNewOrg(e.target.value)}
                  placeholder="Org"
                  className="h-7 w-24 bg-background text-xs"
                />
                <Button
                  size="sm"
                  className="h-7 shrink-0 px-2"
                  disabled={!newName.trim()}
                  onClick={handleAddContact}
                  aria-label="Create contact"
                >
                  <Plus className="size-3.5" />
                </Button>
              </div>

              <div className="relative pt-1">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, PGP, Matrix, ENS…"
                  aria-label="Search contacts"
                  className="h-7 bg-background pl-8 text-xs"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {filteredContacts.length === 0 ? (
                <div className="px-3 py-10 text-center text-xs text-muted-foreground">
                  {contacts.length === 0
                    ? 'No contacts yet. Add your first contact above.'
                    : 'No contacts match your filter.'}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {filteredContacts.map((c) => {
                    const isSelected = selectedContact?.id === c.id;
                    const elapsed = daysSince(c.lastTouchAt);
                    const isOverdue =
                      Boolean(c.reconnectCadenceDays) &&
                      (elapsed === null || elapsed >= (c.reconnectCadenceDays ?? 0));
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(c.id);
                          setConfirmDeleteId(null);
                        }}
                        className={cn(
                          'flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors',
                          isSelected
                            ? 'bg-primary/10 text-foreground ring-1 ring-primary/30'
                            : 'hover:bg-surface',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-foreground">{c.name}</span>
                          {isOverdue && (
                            <span
                              className="size-2 shrink-0 rounded-full bg-warning"
                              title="Reconnect overdue"
                            />
                          )}
                        </div>
                        {(c.role || c.org) && (
                          <span className="truncate text-[11px] text-muted-foreground">
                            {[c.role, c.org].filter(Boolean).join(' · ')}
                          </span>
                        )}
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {c.email && (
                            <span className="truncate rounded bg-surface-2 px-1 py-px font-mono text-[10px] text-muted-foreground">
                              {c.email}
                            </span>
                          )}
                          {c.pgpFingerprint && (
                            <span className="rounded bg-primary/10 px-1 py-px font-mono text-[10px] text-primary">
                              PGP
                            </span>
                          )}
                          {c.matrixId && (
                            <span className="rounded bg-info/10 px-1 py-px font-mono text-[10px] text-info">
                              Matrix
                            </span>
                          )}
                          {c.ens && (
                            <span className="rounded bg-surface-2 px-1 py-px font-mono text-[10px] text-subtle-foreground">
                              ENS
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Right Pane: Borderless Inline Contact Canvas */}
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {!selectedContact ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-xs text-muted-foreground">
                Select or add a contact to edit multi-channel identities, shared missions, and touchpoint history.
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-6">
                {/* Borderless Identity Header */}
                <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <input
                      value={selectedContact.name}
                      onChange={(e) => onUpdateContact(selectedContact.id, { name: e.target.value })}
                      aria-label="Contact name"
                      className="w-full bg-transparent text-lg font-semibold text-foreground outline-none placeholder:text-muted-foreground focus:ring-0"
                      placeholder="Contact name"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={selectedContact.role ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { role: e.target.value || undefined })
                        }
                        aria-label="Role"
                        placeholder="Role / title"
                        className="w-44 bg-transparent text-xs text-subtle-foreground outline-none placeholder:text-muted-foreground/70"
                      />
                      <span className="text-xs text-muted-foreground">·</span>
                      <input
                        value={selectedContact.org ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { org: e.target.value || undefined })
                        }
                        aria-label="Organization"
                        placeholder="Organization"
                        className="w-48 bg-transparent text-xs text-subtle-foreground outline-none placeholder:text-muted-foreground/70"
                      />
                    </div>
                  </div>

                  {confirmDeleteId === selectedContact.id ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-7 text-xs"
                        onClick={() => {
                          onDeleteContact(selectedContact.id);
                          setConfirmDeleteId(null);
                          setSelectedId(null);
                        }}
                      >
                        Confirm delete
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-muted-foreground hover:text-destructive"
                      onClick={() => setConfirmDeleteId(selectedContact.id)}
                      aria-label="Delete contact"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>

                {/* Multi-Channel Identity Grid (Borderless Inline Inputs) */}
                <div>
                  <h3 className="mb-2.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Multi-Channel Identities &amp; Custody Verification (#148 / #157)
                  </h3>
                  <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-lg border border-border/80 bg-surface/35 p-3.5 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Email</span>
                      <input
                        value={selectedContact.email ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { email: e.target.value || undefined })
                        }
                        placeholder="name@domain.org"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Matrix ID</span>
                      <input
                        value={selectedContact.matrixId ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { matrixId: e.target.value || undefined })
                        }
                        placeholder="@handle:matrix.org"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">GitHub</span>
                      <input
                        value={selectedContact.github ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { github: e.target.value || undefined })
                        }
                        placeholder="octocat"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">PGP Fingerprint</span>
                      <input
                        value={selectedContact.pgpFingerprint ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, {
                            pgpFingerprint: e.target.value || undefined,
                          })
                        }
                        placeholder="0x9F4A...88C1"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">ENS</span>
                      <input
                        value={selectedContact.ens ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { ens: e.target.value || undefined })
                        }
                        placeholder="researcher.eth"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">IBAN (Verified for #053)</span>
                      <input
                        value={selectedContact.iban ?? ''}
                        onChange={(e) =>
                          onUpdateContact(selectedContact.id, { iban: e.target.value || undefined })
                        }
                        placeholder="DE89 3704 0044 0532 0130 00"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Reconnect Cadence (days)</span>
                      <input
                        type="number"
                        min={0}
                        max={365}
                        value={selectedContact.reconnectCadenceDays ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          onUpdateContact(selectedContact.id, {
                            reconnectCadenceDays: raw ? Math.max(0, Number(raw)) : undefined,
                          });
                        }}
                        placeholder="30"
                        className="w-full border-b border-border/60 bg-transparent pb-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                      />
                    </label>
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Last Touchpoint</span>
                      <p className="pb-1 font-mono text-xs text-subtle-foreground">
                        {selectedContact.lastTouchAt
                          ? `${selectedContact.lastTouchAt.slice(0, 10)} (${daysSince(selectedContact.lastTouchAt)}d ago)`
                          : 'Never logged'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Shared Missions Tags */}
                <div>
                  <h3 className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Shared Missions
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedContact.sharedMissions.map((mission) => (
                      <span
                        key={mission}
                        className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-xs text-primary"
                      >
                        {mission}
                        <button
                          type="button"
                          onClick={() => handleRemoveMissionTag(mission)}
                          className="text-primary/70 hover:text-primary"
                          aria-label={`Remove mission ${mission}`}
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                    <div className="flex items-center gap-1">
                      <Input
                        value={newMissionTag}
                        onChange={(e) => setNewMissionTag(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddMissionTag();
                          }
                        }}
                        placeholder="+ Add mission tag…"
                        className="h-7 w-40 bg-background font-mono text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={!newMissionTag.trim()}
                        onClick={handleAddMissionTag}
                      >
                        Add
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Notes */}
                <div>
                  <h3 className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Dossier Notes
                  </h3>
                  <Textarea
                    value={selectedContact.notes ?? ''}
                    onChange={(e) =>
                      onUpdateContact(selectedContact.id, { notes: e.target.value || undefined })
                    }
                    placeholder="Context, security boundaries, preferred communication channels…"
                    rows={3}
                    className="bg-surface/35 text-xs"
                  />
                </div>

                {/* Inline + Log Touchpoint Journal */}
                <div className="space-y-2.5 border-t border-border pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Touchpoint Journal ({selectedContact.touchpoints.length})
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <Input
                      value={newTouchSummary}
                      onChange={(e) => setNewTouchSummary(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLogTouchpoint(selectedContact, newTouchSummary);
                          setNewTouchSummary('');
                        }
                      }}
                      placeholder="Log call, PGP key verification, advisory sync, or coffee…"
                      className="h-8 bg-background text-xs"
                    />
                    <Button
                      size="sm"
                      className="h-8 shrink-0 gap-1 text-xs"
                      disabled={!newTouchSummary.trim()}
                      onClick={() => {
                        handleLogTouchpoint(selectedContact, newTouchSummary);
                        setNewTouchSummary('');
                      }}
                    >
                      <Plus className="size-3.5" />
                      Log touchpoint
                    </Button>
                  </div>

                  {selectedContact.touchpoints.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No touchpoints recorded yet.</p>
                  ) : (
                    <ul className="divide-y divide-border/60 rounded-lg border border-border/80 bg-surface/30">
                      {selectedContact.touchpoints.map((tp, idx) => (
                        <li key={`${tp.date}-${idx}`} className="flex items-baseline gap-3 px-3 py-2 text-xs">
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {tp.date}
                          </span>
                          <span className="text-foreground">{tp.summary}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: RECONNECT QUEUE */}
      {activeTab === 'reconnect' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Overdue Reconnect Queue</h3>
                <p className="text-xs text-muted-foreground">
                  Contacts whose elapsed days since last touchpoint meet or exceed their configured reconnect cadence.
                </p>
              </div>
            </div>

            {overdueContacts.length === 0 ? (
              <div className="rounded-lg border border-border bg-surface/40 px-6 py-10 text-center">
                <RefreshCw className="mx-auto mb-2 size-5 text-primary" />
                <p className="text-sm font-medium text-foreground">All reconnect cadences are current</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Set a reconnect cadence (in days) on any contact in the Contacts tab to track follow-ups here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {overdueContacts.map(({ contact, elapsed, overdueDays }) => (
                  <div
                    key={contact.id}
                    className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface/40 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(contact.id);
                            setActiveTab('contacts');
                          }}
                          className="text-sm font-semibold text-foreground hover:text-primary hover:underline"
                        >
                          {contact.name}
                        </button>
                        <Badge
                          variant="outline"
                          className="border-warning/40 bg-warning/10 font-mono text-[10px] text-warning"
                        >
                          {elapsed === null
                            ? `Never touched · cadence ${contact.reconnectCadenceDays}d`
                            : `${elapsed}d elapsed (+${overdueDays}d over ${contact.reconnectCadenceDays}d)`}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {[contact.role, contact.org, contact.email, contact.matrixId].filter(Boolean).join(' · ')}
                      </p>
                      {contact.touchpoints[0] && (
                        <p className="text-[11px] text-subtle-foreground">
                          Last ({contact.touchpoints[0].date}): {contact.touchpoints[0].summary}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 sm:w-80">
                      <Input
                        value={reconnectDrafts[contact.id] ?? ''}
                        onChange={(e) =>
                          setReconnectDrafts((prev) => ({ ...prev, [contact.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleLogTouchpoint(
                              contact,
                              reconnectDrafts[contact.id] || 'Checked in / reconnected',
                            );
                            setReconnectDrafts((prev) => ({ ...prev, [contact.id]: '' }));
                          }
                        }}
                        placeholder="Quick check-in note…"
                        className="h-8 bg-background text-xs"
                      />
                      <Button
                        size="sm"
                        className="h-8 shrink-0 text-xs"
                        onClick={() => {
                          handleLogTouchpoint(
                            contact,
                            reconnectDrafts[contact.id] || 'Checked in / reconnected',
                          );
                          setReconnectDrafts((prev) => ({ ...prev, [contact.id]: '' }));
                        }}
                      >
                        Log touch
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: DETERMINISTIC MULTI-CHANNEL DEDUPLICATION (#157) */}
      {activeTab === 'dedup' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="mx-auto max-w-4xl space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Multi-Channel Identity Deduplication (#157)
              </h3>
              <p className="text-xs text-muted-foreground">
                Deterministically clusters contacts sharing normalized Email, Matrix ID, GitHub handle, PGP
                fingerprint, or ENS and merges them in 1 click without losing touchpoints or missions.
              </p>
            </div>

            {duplicateClusters.length === 0 ? (
              <div className="rounded-lg border border-border bg-surface/40 px-6 py-10 text-center">
                <GitMerge className="mx-auto mb-2 size-5 text-primary" />
                <p className="text-sm font-medium text-foreground">Zero duplicate identity clusters detected</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Every contact has distinct email, Matrix ID, GitHub, PGP fingerprint, and ENS values.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {duplicateClusters.map((cluster) => {
                  const primaryId = primaryByCluster[cluster.key] ?? cluster.members[0].id;
                  const primary = cluster.members.find((m) => m.id === primaryId) ?? cluster.members[0];
                  const duplicates = cluster.members.filter((m) => m.id !== primary.id);
                  const mergedPreview = buildMergedContact(primary, duplicates);

                  return (
                    <div
                      key={cluster.key}
                      className="space-y-3 rounded-lg border border-warning/35 bg-surface/50 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <GitMerge className="size-4 text-warning" />
                          <span className="text-xs font-semibold text-foreground">
                            {cluster.members.length} matching records
                          </span>
                          {cluster.matchedSignals.map((sig) => (
                            <span
                              key={sig}
                              className="rounded border border-warning/35 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] text-warning"
                            >
                              {sig}
                            </span>
                          ))}
                        </div>
                        <Button
                          size="sm"
                          className="h-7 gap-1.5 text-xs"
                          onClick={() => {
                            onMergeContacts(
                              primary.id,
                              duplicates.map((d) => d.id),
                              mergedPreview,
                            );
                            setSelectedId(primary.id);
                          }}
                        >
                          <GitMerge className="size-3.5" />
                          Merge into Primary (1-click)
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {cluster.members.map((member) => {
                          const isPrimary = member.id === primary.id;
                          return (
                            <button
                              key={member.id}
                              type="button"
                              onClick={() =>
                                setPrimaryByCluster((prev) => ({ ...prev, [cluster.key]: member.id }))
                              }
                              className={cn(
                                'rounded-md border p-2.5 text-left transition-colors',
                                isPrimary
                                  ? 'border-primary/40 bg-primary/10'
                                  : 'border-border bg-background/60 hover:bg-surface',
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-foreground">{member.name}</span>
                                <span className="font-mono text-[10px] text-primary">
                                  {isPrimary ? 'Primary' : 'Click to set primary'}
                                </span>
                              </div>
                              <div className="mt-1 space-y-0.5 font-mono text-[10px] text-muted-foreground">
                                {member.email && <div>Email: {member.email}</div>}
                                {member.matrixId && <div>Matrix: {member.matrixId}</div>}
                                {member.github && <div>GitHub: {member.github}</div>}
                                {member.pgpFingerprint && (
                                  <div className="flex items-center gap-1">
                                    <KeyRound className="size-2.5" />
                                    {member.pgpFingerprint}
                                  </div>
                                )}
                                {member.ens && <div>ENS: {member.ens}</div>}
                              </div>
                              <p className="mt-1 text-[10px] text-subtle-foreground">
                                {member.sharedMissions.length} missions · {member.touchpoints.length} touchpoints
                              </p>
                            </button>
                          );
                        })}
                      </div>

                      <div className="rounded border border-border/80 bg-background/60 px-3 py-2 text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">Merged preview: </span>
                        {mergedPreview.name} ·{' '}
                        {[
                          mergedPreview.email,
                          mergedPreview.matrixId,
                          mergedPreview.github ? `gh:${mergedPreview.github}` : undefined,
                          mergedPreview.ens,
                        ]
                          .filter(Boolean)
                          .join(' · ')}{' '}
                        · {mergedPreview.sharedMissions.length} missions · {mergedPreview.touchpoints.length}{' '}
                        touchpoints preserved.
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SELF-HOSTED AVAILABILITY LINKS (#153) */}
      {activeTab === 'availability' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="mx-auto max-w-4xl space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Self-Hosted Availability Links (#153)
              </h3>
              <p className="text-xs text-muted-foreground">
                Intersects free calendar slots locally with zero external SaaS calendar metadata leakage.
              </p>
            </div>

            {/* Inline + Add Availability Link Bar */}
            <div className="rounded-lg border border-border bg-surface/40 p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <CalendarClock className="size-3.5 text-primary" />
                Add availability link
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <Input
                  value={linkTitle}
                  onChange={(e) => setLinkTitle(e.target.value)}
                  placeholder="Title (e.g. Security Triage 30m)"
                  className="h-8 bg-background text-xs lg:col-span-2"
                />
                <Input
                  value={linkSlug}
                  onChange={(e) => setLinkSlug(e.target.value)}
                  placeholder="slug (auto)"
                  className="h-8 bg-background font-mono text-xs"
                />
                <Input
                  type="number"
                  min={5}
                  max={240}
                  value={linkDuration}
                  onChange={(e) => setLinkDuration(e.target.value)}
                  placeholder="Min"
                  aria-label="Duration in minutes"
                  className="h-8 bg-background font-mono text-xs"
                />
                <Button
                  size="sm"
                  className="h-8 gap-1 text-xs"
                  disabled={!linkTitle.trim()}
                  onClick={handleAddAvailabilityLink}
                >
                  <Plus className="size-3.5" />
                  Create link
                </Button>
              </div>
              <div className="mt-2">
                <Input
                  value={linkWindow}
                  onChange={(e) => setLinkWindow(e.target.value)}
                  placeholder="Availability window (e.g. Tue–Thu 14:00–17:00 UTC)"
                  className="h-8 bg-background text-xs"
                />
              </div>
            </div>

            {/* Links List */}
            {availabilityLinks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-surface/25 px-6 py-10 text-center text-xs text-muted-foreground">
                No self-hosted availability links configured yet. Create one above.
              </div>
            ) : (
              <div className="space-y-2">
                {availabilityLinks.map((link) => (
                  <div
                    key={link.id}
                    className="flex flex-col gap-3 rounded-lg border border-border bg-surface/40 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link2 className="size-3.5 shrink-0 text-primary" />
                        <input
                          value={link.title}
                          onChange={(e) =>
                            onUpdateAvailabilityLink(link.id, { title: e.target.value })
                          }
                          aria-label="Availability link title"
                          className="bg-transparent text-xs font-semibold text-foreground outline-none focus:underline"
                        />
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {link.durationMin}m
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-subtle-foreground">
                          /book/{link.slug}
                        </span>
                        <input
                          value={link.windowLabel}
                          onChange={(e) =>
                            onUpdateAvailabilityLink(link.id, { windowLabel: e.target.value })
                          }
                          aria-label="Availability window"
                          className="min-w-[12rem] flex-1 bg-transparent text-[11px] text-muted-foreground outline-none focus:text-foreground"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">
                          {link.active ? 'Active' : 'Paused'}
                        </span>
                        <Switch
                          checked={link.active}
                          onCheckedChange={(checked) =>
                            onUpdateAvailabilityLink(link.id, { active: checked })
                          }
                          aria-label={`Toggle ${link.title}`}
                        />
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => handleCopyBookingUrl(link)}
                      >
                        {copiedLinkId === link.id ? (
                          <>
                            <Check className="size-3 text-primary" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" />
                            Copy link
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-muted-foreground hover:text-destructive"
                        onClick={() => onDeleteAvailabilityLink(link.id)}
                        aria-label={`Delete ${link.title}`}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
