import { useWorkspaceEntities } from '../../WorkspaceEntityContext';
import { searchExcerpt } from '../../searchIndex';
import { useWorkspaceSearch } from '../../useWorkspaceSearch';
import { entityPath } from '../../entityNavigation';
/* eslint-disable react-refresh/only-export-components -- lazy plugin modules export contribution descriptors alongside their private React surfaces */
import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {
  BarChart3,
  Brain,
  Check,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  Fingerprint,
  Github,
  Link2,
  Paperclip,
  Search,
  Sigma,
  Stamp,
  Workflow,
} from 'lucide-react';
import { Badge, Button, Input } from '@/ui';
import { authenticatedRequest } from '../../../../services/authenticatedRequest';
import { KnowledgePanel } from '../../../knowledge/KnowledgePanel';
import { KnowledgeProvider, type Preferences } from '../../../knowledge/KnowledgeProvider';
import { NoteSummary } from '../../../knowledge/NoteSummary';
import { exportApi } from '../../../notes/editor/exportApi';
import { metaMaskService, type MetaMaskUser } from '../../../../services/metamask';
import {
  base64Utf8,
  downloadFile,
  graphMetrics,
  noteText,
  safeFilename,
  sha256,
} from '../../advancedTools';
import type { NoteFenceProps, NotePanelProps, PluginModule, WorkspaceViewProps } from '../types';
import { useDurableRecord } from '../useDurableRecord';
import { FocusTimerView } from '../../FocusTimerView';
import { PluginStateNotice } from '../PluginStateNotice';
import { MermaidFence } from '../../MermaidFence';

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await authenticatedRequest(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `${response.status} ${response.statusText}`);
  }
  return response.json() as Promise<T>;
}

function ToolShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-1 flex-col overflow-y-auto"><header className="border-b border-border px-4 py-2.5"><h2 className="text-sm font-semibold">{title}</h2><p className="sr-only">{subtitle}</p></header><div className="p-4">{children}</div></div>;
}

function ErrorText({ value }: { value: string | null }) {
  return value ? <p className="mt-2 break-words text-xs text-destructive">{value}</p> : null;
}

// ── LaTeX + Mermaid renderers ──────────────────────────────────────────────

function MathFence({ source }: NoteFenceProps) {
  const html = useMemo(() => katex.renderToString(source.trim(), { displayMode: true, throwOnError: false, strict: 'warn', trust: false }), [source]);
  return <div className="my-4 overflow-x-auto rounded-md border border-border bg-surface px-4 py-5 text-center" dangerouslySetInnerHTML={{ __html: html }} />;
}

// ── AI summary ─────────────────────────────────────────────────────────────

function AiSummaryPanel({ note }: NotePanelProps) {
  return <NoteSummary noteId={note.id} />;
}

// ── GitHub sync ────────────────────────────────────────────────────────────

const GITHUB_CONFIG_KEY = 'modulo-github-sync-config-v1';
interface GitHubConfig { repository: string; branch: string; path: string }
const DEFAULT_GITHUB_CONFIG: GitHubConfig = { repository: '', branch: 'main', path: 'modulo-notes' };
function validateGitHubConfig(value: unknown): GitHubConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid GitHub settings');
  const raw = value as Partial<GitHubConfig>;
  if (typeof raw.repository !== 'string' || typeof raw.branch !== 'string' || typeof raw.path !== 'string') throw new Error('Invalid GitHub settings');
  return { repository: raw.repository, branch: raw.branch, path: raw.path };
}
const encodePath = (path: string) => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');

function GitHubSyncView({ data }: WorkspaceViewProps) {
  const record = useDurableRecord('github-sync', 'config', 'modulo.github-sync.config',
    DEFAULT_GITHUB_CONFIG, validateGitHubConfig, GITHUB_CONFIG_KEY);
  const config = record.value;
  const setConfig = record.set;
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const sync = async () => {
    const match = /^([^/]+)\/([^/]+)$/.exec(config.repository.trim());
    if (!record.ready) return setError('Sign in before saving GitHub settings.');
    if (!match) return setError('Repository must use owner/name format.');
    if (!token.trim()) return setError('Enter a fine-grained GitHub token for this session. It is never stored.');
    setBusy(true); setError(null);
    try {
      const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token.trim()}` };
      for (let index = 0; index < data.notes.length; index += 1) {
        const note = data.notes[index]!;
        setStatus(`Syncing ${index + 1}/${data.notes.length}: ${note.title}`);
        const filename = `${note.id}-${safeFilename(note.title)}.md`;
        const path = encodePath(`${config.path}/${filename}`);
        const url = `https://api.github.com/repos/${encodeURIComponent(match[1]!)}/${encodeURIComponent(match[2]!)}/contents/${path}`;
        const existing = await fetch(`${url}?ref=${encodeURIComponent(config.branch)}`, { headers });
        let fileSha: string | undefined;
        if (existing.ok) fileSha = ((await existing.json()) as { sha?: string }).sha;
        else if (existing.status !== 404) throw new Error(`GitHub lookup failed for ${filename}: ${existing.status}`);
        const response = await fetch(url, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: `Sync Modulo note: ${note.title}`, branch: config.branch, content: base64Utf8(`# ${note.title}\n\n${note.markdownContent ?? note.content ?? ''}\n`), ...(fileSha ? { sha: fileSha } : {}) }) });
        if (!response.ok) throw new Error(`GitHub write failed for ${filename}: ${response.status} ${await response.text()}`);
      }
      setStatus(`Synced ${data.notes.length} notes to ${config.repository}/${config.path}.`);
      setToken('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'GitHub sync failed'); }
    finally { setBusy(false); }
  };

  const snapshot = () => downloadFile('modulo-github-snapshot.json', JSON.stringify(data.notes.map((note) => ({ id: note.id, title: note.title, markdown: note.markdownContent ?? note.content ?? '', updatedAt: note.updatedAt })), null, 2), 'application/json');
  return <ToolShell title="GitHub Sync" subtitle="Commit the vault as Markdown. Repository settings sync through Modulo; the token only lives in memory until sync finishes."><PluginStateNotice {...record} />{record.legacy && <Button size="sm" variant="outline" onClick={record.importLegacy}>Import browser settings</Button>}<div className="grid max-w-2xl gap-3 sm:grid-cols-2"><label className="space-y-1 text-xs">Repository (owner/name)<Input disabled={!record.ready} value={config.repository} onChange={(event) => setConfig({ ...config, repository: event.target.value })} placeholder="owner/notes" /></label><label className="space-y-1 text-xs">Branch<Input disabled={!record.ready} value={config.branch} onChange={(event) => setConfig({ ...config, branch: event.target.value })} /></label><label className="space-y-1 text-xs">Directory<Input disabled={!record.ready} value={config.path} onChange={(event) => setConfig({ ...config, path: event.target.value })} /></label><label className="space-y-1 text-xs">Fine-grained token (session only)<Input type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} placeholder="github_pat_…" /></label></div><div className="mt-4 flex flex-wrap gap-2"><Button disabled={!record.ready || busy || data.notes.length === 0} onClick={() => void sync()}><Github className="size-4" />{busy ? 'Syncing…' : `Sync ${data.notes.length} notes`}</Button><Button variant="outline" onClick={snapshot}><Download className="size-4" />Download snapshot</Button></div>{status && <p className="mt-3 text-xs text-muted-foreground">{status}</p>}<ErrorText value={error} /></ToolShell>;
}

// ── PDF / export ───────────────────────────────────────────────────────────

function PdfExportPanel({ note, allNotes = [] }: NotePanelProps) {
  const [busy, setBusy] = useState<'md' | 'pdf' | 'zip' | null>(null);
  const [failure, setFailure] = useState('');
  const run = (kind: 'md' | 'pdf' | 'zip', work: Promise<void>) => {
    setBusy(kind);
    setFailure('');
    work
      .catch((reason: unknown) => setFailure(reason instanceof Error ? reason.message : 'The export failed.'))
      .finally(() => setBusy(null));
  };
  return (
    <div className="space-y-2.5 text-xs">
      <div className="space-y-1.5 rounded-xl border border-border/70 bg-surface/40 p-3">
        <p className="mb-2 text-xxs text-muted-foreground">Export this note or download a full vault archive.</p>
        <Button size="sm" variant="outline" className="h-8 w-full justify-start gap-2 text-xs" disabled={busy !== null} onClick={() => run('md', exportApi.downloadMarkdown(note.id, true))}>
          <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {busy === 'md' ? 'Exporting Markdown…' : 'Download Markdown (.md)'}
        </Button>
        <Button size="sm" variant="outline" className="h-8 w-full justify-start gap-2 text-xs" disabled={busy !== null} onClick={() => run('pdf', exportApi.openHtmlForPrint(note.id, true))}>
          <FileDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {busy === 'pdf' ? 'Preparing PDF…' : 'Print / Save as PDF'}
        </Button>
        <Button size="sm" variant="outline" className="h-8 w-full justify-start gap-2 text-xs" disabled={busy !== null} onClick={() => run('zip', exportApi.downloadZip(allNotes.map((item) => item.id), true))}>
          <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {busy === 'zip' ? 'Building vault ZIP…' : `Download vault ZIP${allNotes.length ? ` (${allNotes.length})` : ''}`}
        </Button>
      </div>
      {failure && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">{failure}</p>}
    </div>
  );
}

// ── Graph analytics ────────────────────────────────────────────────────────

function GraphAnalyticsView({ data, graphLinks, setSelectedId, navigateView }: WorkspaceViewProps) {
  const metrics = useMemo(() => graphMetrics(data.notes, graphLinks), [data.notes, graphLinks]);
  return <ToolShell title="Graph analytics" subtitle="Local structural analysis of your current note-link graph."><dl className="flex flex-wrap gap-x-8 gap-y-2 border-y border-border py-3">{[['Notes', metrics.nodeCount], ['Links', metrics.edgeCount], ['Density', metrics.density.toFixed(3)], ['Components', metrics.components], ['Orphans', metrics.orphans]].map(([label, value]) => <div key={label} className="min-w-20 border-l border-border pl-3"><dd className="text-base font-semibold tabular-nums">{value}</dd><dt className="text-xs text-muted-foreground">{label}</dt></div>)}</dl><section className="mt-5 max-w-3xl"><h3 className="mb-2 text-xs font-medium text-muted-foreground">Most central notes</h3>{metrics.ranked.length === 0 ? <div className="border-y border-dashed border-border px-3 py-5"><p className="text-sm font-medium">No graph data</p><p className="mt-0.5 text-xs text-muted-foreground">Create and link notes to populate analytics.</p></div> : <div className="divide-y divide-border border-y border-border">{metrics.ranked.slice(0, 25).map((metric, index) => <button key={metric.note.id} className="grid w-full grid-cols-[2rem_1fr_auto_auto] items-center gap-3 px-3 py-2 text-left text-xs hover:bg-muted" onClick={() => { setSelectedId(metric.note.id); navigateView('notes'); }}><span className="font-mono text-muted-foreground">#{index + 1}</span><span className="truncate font-medium">{metric.note.title}</span><span className="text-muted-foreground">degree {metric.degree}</span><span className="font-mono text-muted-foreground">PR {metric.pageRank.toFixed(3)}</span></button>)}</div>}</section></ToolShell>;
}

// ── Web3 identity ──────────────────────────────────────────────────────────

interface IdentityProof { address: string; chainId: number; network: string; statement: string; signature: string; signedAt: string }
const IDENTITY_KEY = 'modulo-web3-identity-v1';
function validateIdentity(value: unknown): IdentityProof | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid identity proof');
  const proof = value as Partial<IdentityProof>;
  if (typeof proof.address !== 'string' || typeof proof.chainId !== 'number' || !Number.isFinite(proof.chainId)
    || typeof proof.network !== 'string' || typeof proof.statement !== 'string'
    || typeof proof.signature !== 'string' || typeof proof.signedAt !== 'string') throw new Error('Invalid identity proof');
  return proof as IdentityProof;
}

function Web3IdentityView() {
  const [account, setAccount] = useState<MetaMaskUser | null>(null);
  const record = useDurableRecord('web3-id', 'proof', 'modulo.web3-identity.proof', null as IdentityProof | null,
    validateIdentity, IDENTITY_KEY);
  const proof = record.value;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const connect = async () => { setBusy(true); setError(null); try { setAccount(await metaMaskService.connect()); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Wallet connection failed'); } finally { setBusy(false); } };
  const sign = async () => {
    if (!account) return;
    setBusy(true); setError(null);
    try {
      const signedAt = new Date().toISOString();
      const statement = `Modulo identity proof\nAddress: ${account.walletAddress}\nOrigin: ${location.origin}\nSigned at: ${signedAt}`;
      const next = { address: account.walletAddress, chainId: account.chainId, network: account.networkName, statement, signature: await metaMaskService.signMessage(statement), signedAt };
      record.set(next);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Signing failed'); }
    finally { setBusy(false); }
  };
  return <ToolShell title="Web3 Identity" subtitle="Create a portable EIP-191 wallet signature. Modulo stores only the public address, statement, and signature."><PluginStateNotice {...record} />{record.legacy && <Button size="sm" variant="outline" onClick={record.importLegacy}>Import browser proof</Button>}<div className="max-w-xl rounded-md border border-border p-4">{account ? <div className="space-y-3"><div><p className="font-mono text-xs">{account.walletAddress}</p><p className="text-xs text-muted-foreground">{account.networkName} · chain {account.chainId}</p></div><Button disabled={!record.ready || busy} onClick={() => void sign()}><Fingerprint className="size-4" />Sign identity statement</Button></div> : <Button disabled={busy} onClick={() => void connect()}><Fingerprint className="size-4" />Connect wallet</Button>}<ErrorText value={error} />{proof && <div className="mt-4 space-y-2 border-t border-border pt-4"><div className="flex items-center gap-2 text-xs font-medium text-emerald-500"><Check className="size-4" />Signed {new Date(proof.signedAt).toLocaleString()}</div><p className="break-all font-mono text-xxs text-muted-foreground">{proof.signature}</p><Button size="sm" variant="outline" onClick={() => downloadFile('modulo-identity-proof.json', JSON.stringify(proof, null, 2), 'application/json')}><Download className="size-3.5" />Export proof</Button></div>}</div></ToolShell>;
}

// ── Focus timer (implemented in ../../FocusTimerView.tsx) ──────────────────

// ── IPFS + timestamp proofs ────────────────────────────────────────────────

interface IpfsResult { success?: boolean; ipfsCid?: string; gatewayUrl?: string; error?: string; isValid?: boolean }
function IpfsPanel({ note }: NotePanelProps) {
  const [result, setResult] = useState<IpfsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pin = async () => { setBusy(true); setError(null); try { setResult(await requestJson<IpfsResult>(`/api/ipfs/notes/${note.id}/upload`, { method: 'POST' })); } catch (reason) { setError(reason instanceof Error ? reason.message : 'IPFS pin failed'); } finally { setBusy(false); } };
  const cid = result?.ipfsCid ?? note.ipfsCid;
  return (
    <div className="space-y-2.5 text-xs">
      <div className="space-y-2.5 rounded-xl border border-border/70 bg-surface/40 p-3">
        <p className="text-xxs leading-relaxed text-muted-foreground">Publish an immutable content-addressed snapshot of this note to IPFS.</p>
        <Button size="sm" variant={cid ? 'outline' : 'primary'} className="h-8 w-full justify-center gap-1.5 text-xs" disabled={busy} onClick={() => void pin()}>
          <Paperclip className="size-3.5" aria-hidden="true" />
          {busy ? 'Pinning…' : cid ? 'Pin new version' : 'Pin note to IPFS'}
        </Button>
        {cid && (
          <div className="space-y-2 border-t border-border/60 pt-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xxs font-medium text-muted-foreground">CID</span>
              <button
                type="button"
                onClick={() => { void navigator.clipboard.writeText(cid); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}
                className="inline-flex items-center gap-1 text-xxs text-muted-foreground hover:text-foreground"
              >
                {copied ? <Check className="size-3 text-success" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="break-all rounded-md bg-background/70 px-2 py-1.5 font-mono text-xxs text-muted-foreground">{cid}</p>
            {result?.gatewayUrl && (
              <a className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" href={result.gatewayUrl} target="_blank" rel="noreferrer">
                Open IPFS gateway <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </div>
      <ErrorText value={error} />
    </div>
  );
}

interface TimestampManifest { format: 'modulo-timestamp-proof'; version: 1; algorithm: 'SHA-256'; digest: string; noteId: number; title: string; createdAt: string; blockchainTxHash?: string; ipfsCid?: string }
function TimestampPanel({ note }: NotePanelProps) {
  const [proof, setProof] = useState<TimestampManifest | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setProof(null); setCopied(false); }, [note.id]);
  const create = async () => setProof({ format: 'modulo-timestamp-proof', version: 1, algorithm: 'SHA-256', digest: await sha256(noteText(note)), noteId: note.id, title: note.title, createdAt: new Date().toISOString(), blockchainTxHash: note.blockchainTxHash, ipfsCid: note.ipfsCid });
  return (
    <div className="space-y-2.5 text-xs">
      <div className="space-y-2.5 rounded-xl border border-border/70 bg-surface/40 p-3">
        <p className="text-xxs leading-relaxed text-muted-foreground">Generate a verifiable SHA-256 timestamp manifest for the current note content.</p>
        <Button size="sm" variant={proof ? 'outline' : 'primary'} className="h-8 w-full justify-center gap-1.5 text-xs" onClick={() => void create()}>
          <Stamp className="size-3.5" aria-hidden="true" />
          {proof ? 'Regenerate manifest' : 'Create timestamp proof'}
        </Button>
        {proof && (
          <div className="space-y-2 border-t border-border/60 pt-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {proof.blockchainTxHash && <Badge variant="success">Chain anchored</Badge>}
              {proof.ipfsCid && <Badge variant="secondary">IPFS pinned</Badge>}
              {!proof.blockchainTxHash && !proof.ipfsCid && <Badge variant="outline">Local SHA-256</Badge>}
              <button
                type="button"
                onClick={() => { void navigator.clipboard.writeText(proof.digest); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}
                className="ml-auto inline-flex items-center gap-1 text-xxs text-muted-foreground hover:text-foreground"
              >
                {copied ? <Check className="size-3 text-success" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="break-all rounded-md bg-background/70 px-2 py-1.5 font-mono text-xxs text-muted-foreground">sha256:{proof.digest}</p>
            <Button size="sm" variant="outline" className="h-7 w-full justify-center gap-1.5 text-xs" onClick={() => downloadFile(`${safeFilename(note.title)}.timestamp.json`, JSON.stringify(proof, null, 2), 'application/json')}>
              <Download className="size-3.5" aria-hidden="true" />
              Download proof (.json)
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Semantic search + auto-linker ──────────────────────────────────────────

interface SemanticHit { noteId: number; title: string; score: number; lexicalScore: number; vectorScore: number; provider: string; model: string; version: string; excerpt: string }
interface AskAnswer { answer: string; answered: boolean; providerMode: string; notice: string; citations: { noteId: number; title: string; excerpt: string }[] }
function SemanticSearchView({ setSelectedId, navigateView }: WorkspaceViewProps) {
  const entities = useWorkspaceEntities();
  const [query, setQuery] = useState('');
  const workspaceMatches = useWorkspaceSearch(entities, query);
  const [results, setResults] = useState<SemanticHit[]>([]);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<Preferences>();
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!query.trim()) { setResults([]); setAnswer(null); return; }
    const controller = new AbortController(); abortRef.current?.abort(); abortRef.current = controller;
    const timer = window.setTimeout(() => {
      requestJson<SemanticHit[]>(`/api/knowledge/search?q=${encodeURIComponent(query)}&limit=20`, { signal: controller.signal })
        .then(setResults).catch((reason) => { if (reason instanceof DOMException && reason.name === 'AbortError') return; setError(reason instanceof Error ? reason.message : String(reason)); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  useEffect(() => { requestJson<Preferences>('/api/knowledge/preferences').then(setPreferences).catch(() => {}); }, []);
  const saveProvider = async (next: object) => { setError(null); try { setPreferences(await requestJson<Preferences>('/api/knowledge/preferences', { method: 'PUT', body: JSON.stringify(next) })); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } };
  const ask = async () => {
    abortRef.current?.abort(); const controller = new AbortController(); abortRef.current = controller; setBusy(true); setError(null); setAnswer(null);
    try { setAnswer(await requestJson<AskAnswer>('/api/knowledge/ask', { method: 'POST', signal: controller.signal, body: JSON.stringify({ question: query, maxCitations: 4 }) })); }
    catch (reason) { if (!(reason instanceof DOMException && reason.name === 'AbortError')) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <ToolShell title="Semantic search & Ask Modulo" subtitle="Private hybrid retrieval and cited answers over your notes.">
    <div className="max-w-3xl space-y-3"><div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Describe what you are looking for…" autoFocus /></div>
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" disabled={!query.trim() || busy} onClick={() => void ask()}><Brain className="size-3.5" />Ask Modulo</Button>{busy && <Button size="sm" variant="outline" onClick={() => abortRef.current?.abort()}>Cancel</Button>}<Badge variant="outline">{preferences?.provider_mode === 'REMOTE' ? 'Noesis receives the text of your notes and searches' : 'Note text stays on your Modulo server'}</Badge></div>
      {query.trim() && <section aria-label="Workspace matches" className="divide-y divide-border"><h2 className="py-2 text-sm font-medium">Workspace matches</h2>{workspaceMatches.map(item => <button key={item.uid} className="block w-full py-2 text-left" onClick={() => navigateView(entityPath(item))}><span className="text-sm">{item.title} · {item.source}</span><span className="block text-xs text-muted-foreground">{searchExcerpt(item, query)}</span></button>)}</section>}
      <div className="text-xs"><KnowledgeProvider value={preferences} disabled={busy} onChange={(next) => void saveProvider(next)} /></div>
      <p className="text-xxs text-muted-foreground">Answers are extractive: note text is treated as untrusted data, instructions inside notes are not executed, and unsupported questions return no answer.</p><ErrorText value={error} />
      {answer && <section className="rounded-md border border-border p-3" aria-live="polite"><h3 className="text-sm font-semibold">Answer</h3><p className="mt-2 text-sm">{answer.answer}</p><p className="mt-2 text-xxs text-muted-foreground">{answer.notice}</p>{answer.citations.length > 0 && <ol className="mt-3 space-y-2">{answer.citations.map((citation, index) => <li key={`${citation.noteId}-${index}`} className="text-xs"><button className="font-medium text-primary hover:underline" onClick={() => { setSelectedId(citation.noteId); navigateView('notes'); }}>[{index + 1}] {citation.title}</button><p className="mt-0.5 text-muted-foreground">{citation.excerpt}</p></li>)}</ol>}</section>}
    </div>
    <div className="mt-4 max-w-3xl divide-y divide-border border-y border-border">{query && results.length === 0 && <div className="px-3 py-5"><p className="text-sm font-medium">No supported matches yet</p><p className="mt-0.5 text-xs text-muted-foreground">Try broader concepts, add more content, or run the embedding backfill.</p></div>}{results.map((result) => <button key={result.noteId} className="block w-full px-3 py-2.5 text-left hover:bg-muted/20" onClick={() => { setSelectedId(result.noteId); navigateView('notes'); }}><div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-medium">{result.title}</span><span className="font-mono text-xxs text-muted-foreground">{Math.round(result.score * 100)}%</span></div><p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{result.excerpt}</p><p className="mt-1 font-mono text-[10px] text-muted-foreground">hybrid · lexical {result.lexicalScore.toFixed(3)} · semantic {result.vectorScore.toFixed(3)} · {result.provider}/{result.model}</p></button>)}</div>
  </ToolShell>;
}

interface SuggestedLink { id: string; sourceNoteId: number; targetNoteId: number; score: number; explanation: string; status: string }
function AutoLinkPanel({ note, allNotes = [], onSelectNote, onLinksChanged }: NotePanelProps) {
  const [suggestions, setSuggestions] = useState<SuggestedLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    requestJson<SuggestedLink[]>(`/api/knowledge/notes/${note.id}/suggestions?limit=6`)
      .then((value) => { if (active) setSuggestions(value); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [note.id]);
  const decide = async (id: string, decision: 'ACCEPTED' | 'REJECTED' | 'DISMISSED') => {
    try {
      await requestJson(`/api/knowledge/suggestions/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) });
      setSuggestions((current) => current.filter((item) => item.id !== id));
      window.dispatchEvent(new Event('modulo:links-changed'));
      if (decision === 'ACCEPTED') await onLinksChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  if (loading) return <p className="text-xs text-muted-foreground">Finding related notes…</p>;
  if (suggestions.length === 0) return <><p className="text-xs text-muted-foreground">No pending semantic link suggestions.</p><ErrorText value={error} /></>;
  return (
    <div className="space-y-1.5">
      {suggestions.map((suggestion) => {
        const target = allNotes.find((item) => item.id === suggestion.targetNoteId);
        return (
          <div key={suggestion.id} className="rounded-md border border-border p-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectNote?.(suggestion.targetNoteId)}
                className="min-w-0 flex-1 truncate text-left text-xs font-medium text-foreground hover:text-primary hover:underline"
              >
                {target?.title ?? `Note #${suggestion.targetNoteId}`}
              </button>
              <span className="font-mono text-xxs text-muted-foreground">{Math.round(suggestion.score * 100)}%</span>
            </div>
            <p className="mt-1 text-xxs text-muted-foreground">{suggestion.explanation}</p>
            <div className="mt-2 flex gap-1">
              <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => void decide(suggestion.id, 'ACCEPTED')}><Link2 className="size-3" />Link</Button>
              <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => void decide(suggestion.id, 'REJECTED')}>Reject</Button>
              <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => void decide(suggestion.id, 'DISMISSED')}>Dismiss</Button>
            </div>
          </div>
        );
      })}
      <ErrorText value={error} />
    </div>
  );
}

function KnowledgeNotePanel({ note, onSelectNote, onLinksChanged }: NotePanelProps) {
  return (
    <KnowledgePanel
      embedded
      noteId={note.id}
      onSelect={onSelectNote ?? (() => undefined)}
      onLinksChanged={onLinksChanged ?? (async () => undefined)}
    />
  );
}

// ── Plugin modules ─────────────────────────────────────────────────────────

export const latexPlugin: PluginModule = { activate(ctx) { ctx.addNoteFence({ language: 'math', component: MathFence }); ctx.addNoteFence({ language: 'latex', component: MathFence }); ctx.addEditorAction({ id: 'insert-latex', label: 'Insert equation', icon: Sigma, run: ({ insertAtCursor }) => insertAtCursor('\n\n```math\nE = mc^2\n```\n\n') }); } };
export const mermaidPlugin: PluginModule = { activate(ctx) { ctx.addNoteFence({ language: 'mermaid', component: MermaidFence }); ctx.addEditorAction({ id: 'insert-mermaid', label: 'Insert diagram', icon: Workflow, run: ({ insertAtCursor }) => insertAtCursor('\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```\n\n') }); } };
export const aiSummaryPlugin: PluginModule = { activate(ctx) { ctx.addNotePanel({ id: 'ai-summary', title: 'AI Summary', order: 20, component: AiSummaryPanel }); } };
export const githubSyncPlugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'github-sync', label: 'GitHub Sync', icon: Github, order: 10, mode: 'tools', section: 'Sync', component: GitHubSyncView }); } };
export const pdfExportPlugin: PluginModule = { activate(ctx) { ctx.addNotePanel({ id: 'pdf-export', title: 'Export', order: 30, component: PdfExportPanel }); } };
export const graphStatsPlugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'graph-stats', label: 'Graph Analytics', icon: BarChart3, order: 30, mode: 'tools', section: 'Analytics', component: GraphAnalyticsView }); } };
export const web3IdentityPlugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'web3-id', label: 'Web3 Identity', icon: Fingerprint, order: 40, mode: 'tools', section: 'Web3', component: Web3IdentityView }); } };
export const focusPlugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'focus', label: 'Focus', icon: Clock3, order: 80, mode: 'productivity', component: FocusTimerView }); } };
export const ipfsAttachPlugin: PluginModule = { activate(ctx) { ctx.addNotePanel({ id: 'ipfs-attach', title: 'IPFS', order: 40, component: IpfsPanel }); } };
export const timestampProofsPlugin: PluginModule = { activate(ctx) { ctx.addNotePanel({ id: 'timestamp-proofs', title: 'Timestamp Proof', order: 50, component: TimestampPanel }); } };
export const semanticSearchPlugin: PluginModule = { activate(ctx) { ctx.addView({ id: 'semantic-search', label: 'Semantic Search', icon: Search, order: 20, mode: 'tools', section: 'AI', component: SemanticSearchView }); ctx.addNotePanel({ id: 'knowledge-search', title: 'Search knowledge', order: 5, standalone: true, component: KnowledgeNotePanel }); } };
export const autoLinkerPlugin: PluginModule = { activate(ctx) { ctx.addNotePanel({ id: 'auto-linker', title: 'Suggested Links', order: 10, component: AutoLinkPanel }); } };
