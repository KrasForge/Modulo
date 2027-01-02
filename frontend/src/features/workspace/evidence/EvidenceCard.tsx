import { useMemo, useEffect, useRef, useState } from 'react';
import { Database, GraduationCap } from 'lucide-react';
import { Badge, Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui';
import {
  internalizeEvidenceToAskesis,
  stageAskesisDrafts,
  type StageDraftHook,
} from '../../knowledge/askesisInternalize';
import { spanAddress } from '../shell/omnibar';
import type { NoteFenceProps } from '../plugins/types';
import {
  buildKbEvidenceRoute,
  describeChange,
  evidenceApi,
  kbAssertionAddress,
  parseEvidenceFence,
  recorded,
  type Citation,
  type Evidence,
  type EvidenceKbRouting,
  type Vintages,
} from './evidence';
import { OriginCollapseDrawer } from './OriginCollapseDrawer';

const TONE = { SUPPORTED: 'success', REFUTED: 'destructive' } as const;
const isWeb = (url: string | null): url is string => /^https?:\/\//i.test(url ?? '');

export function Quote({ one }: { one: Citation }) {
  const name = one.title || one.sourceKey;
  return (
    <li className="border-l-2 border-border-strong pl-3">
      <blockquote className="text-[13px] leading-relaxed text-muted-foreground">
        {one.before}<mark className="bg-primary/15 text-foreground">{one.quote}</mark>{one.after}
      </blockquote>
      <p className="mt-1 text-xs text-muted-foreground">
        {isWeb(one.url) ? <a href={one.url} target="_blank" rel="noreferrer" className="text-primary-hover underline">{name}</a> : name}
        {one.publisher && `, ${one.publisher}`}{one.stance && ` · ${one.stance === 'refutes' ? 'against' : 'for'} the claim`} · characters {one.startChar}–{one.endChar} · revision {one.revision}
      </p>
      {/* The omnibar opens it. Text to select, because a frame may not write to the clipboard. */}
      <code className="select-all break-all text-xxs text-muted-foreground">{spanAddress(one.pubId, one.startChar, one.endChar)}</code>
    </li>
  );
}

function Comparison({ card, onClose }: { card: Evidence; onClose: () => void }) {
  const [found, setFound] = useState<Vintages | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let current = true;
    evidenceApi.compare(card.bundleSha256).then((v) => current && setFound(v), (e: Error) => current && setProblem(e.message));
    return () => { current = false; };
  }, [card.bundleSha256]);
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>What changed</SheetTitle>
          <SheetDescription>{card.claim}</SheetDescription>
        </SheetHeader>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        {!found && !problem && <p role="status" className="text-sm text-muted-foreground">Loading…</p>}
        {found && <div className="space-y-5 text-sm">
          <table className="w-full text-left text-[13px]">
            <thead><tr><th className="py-1">As of</th><th>Verdict</th><th>Independent origins</th></tr></thead>
            <tbody>
              <tr><td className="py-1">{recorded(found.fromRecordedAt)} (this note)</td><td>{found.fromVerdict}</td><td>{found.fromOrigins}</td></tr>
              <tr><td className="py-1">{recorded(found.toRecordedAt)}</td><td>{found.toVerdict}</td><td>{found.toOrigins}</td></tr>
            </tbody>
          </table>
          {found.documents.map((document) => (
            <section key={document.sourceKey} aria-label={document.title || document.sourceKey}>
              <h3 className="font-medium">{document.title || document.sourceKey}</h3>
              <p className="mb-1 text-xs text-muted-foreground">
                {document.change === 'removed' ? 'Withdrawn' : document.change === 'unchanged' ? 'Same text, but no longer counted as evidence'
                  : `Revision ${document.fromRevision} → ${document.toRevision}`}
              </p>
              {document.diff.length > 0 && <pre className="overflow-x-auto whitespace-pre-wrap rounded border border-border bg-surface p-3 text-xs">
                {document.diff.filter((line) => !/^(---|\+\+\+) (from|to)/.test(line)).map((line, n) => (
                  <div key={n} className={line.startsWith('+') ? 'text-success' : line.startsWith('-') ? 'text-destructive' : 'text-muted-foreground'}>{line}</div>
                ))}
              </pre>}
            </section>
          ))}
          {found.added > 0 && <p>{found.added} new {found.added === 1 ? 'passage counts' : 'passages count'} as evidence. Check the claim again to see {found.added === 1 ? 'it' : 'them'}.</p>}
        </div>}
      </SheetContent>
    </Sheet>
  );
}

function InternalizeButton({ card, stageDraftHook }: { card: Evidence; stageDraftHook?: StageDraftHook }) {
  const [stagedMessage, setStagedMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleInternalize = async () => {
    setBusy(true);
    setError('');
    try {
      const result = internalizeEvidenceToAskesis(card, { includeBrierForecast: true });
      if (result.items.length === 0) {
        setStagedMessage('No non-retracted spans available to internalize.');
        return;
      }
      await stageAskesisDrafts(result.items, {
        bundleSha256: card.bundleSha256,
        stageDraftHook,
      });
      const fsrsCount = result.fsrsCards.length;
      const forecastCount = result.forecastCards.length;
      setStagedMessage(
        `Staged ${fsrsCount} FSRS ${fsrsCount === 1 ? 'card' : 'cards'}`
        + (forecastCount > 0 ? ` + ${forecastCount} Brier ${forecastCount === 1 ? 'forecast' : 'forecasts'}` : '')
        + ' to Askesis draft queue.',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not stage Askesis cards.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void handleInternalize()}
      >
        <GraduationCap className="size-3.5" aria-hidden="true" />
        {busy ? 'Staging…' : 'Internalize to Askesis'}
      </Button>
      {stagedMessage && (
        <span data-testid="askesis-staged-notice" className="text-xs text-success">
          {stagedMessage}
        </span>
      )}
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </>
  );
}

export interface NoesisEvidenceCardProps {
  evidence: Evidence;
  defaultOriginsOpen?: boolean;
  stageDraftHook?: StageDraftHook;
  onDownload?: (sha256: string) => void;
  onOpenKb?: (kbId: string, assertionId?: string) => void;
}

/**
 * Direct structured `noesis-evidence` card renderer for Knowledge & `NoesisRecordPanel` surfaces,
 * including the Domain III v2.2 Origin Badge, Origin-Collapse Drawer, ADR-009 KB routing badges,
 * offline `locator.v1` preview, and 1-click Askesis FSRS/Brier internalization.
 */
export function NoesisEvidenceCard({
  evidence,
  defaultOriginsOpen = false,
  stageDraftHook,
  onDownload,
  onOpenKb,
}: NoesisEvidenceCardProps) {
  return (
    <section aria-label={`Evidence: ${evidence.claim}`} className="mb-3 space-y-3 rounded-lg border border-border-strong bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 font-medium text-foreground">{evidence.claim}</p>
        <Badge variant={TONE[evidence.verdict as keyof typeof TONE] ?? 'secondary'}>{evidence.verdict}</Badge>
      </div>
      <OriginCollapseDrawer evidence={evidence} defaultOpen={defaultOriginsOpen} onOpenKb={onOpenKb} />
      <p className="text-xs text-muted-foreground">
        {evidence.effectiveOrigins} independent {evidence.effectiveOrigins === 1 ? 'origin' : 'origins'}, {evidence.minIndependentOrigins} needed · as of {recorded(evidence.recordedAt)}
        {evidence.area && ` · area ${evidence.area}`}{evidence.contradictions > 0 && ` · ${evidence.contradictions} contradicting`}
      </p>
      {evidence.citations.length > 0 ? (
        <ul className="space-y-3">{evidence.citations.map((one) => <Quote key={`${one.pubId}:${one.startChar}`} one={one} />)}</ul>
      ) : (
        <p className="text-[13px] text-muted-foreground">Noesis has no passage that supports or refutes this.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <InternalizeButton card={evidence} stageDraftHook={stageDraftHook} />
        {onDownload && (
          <Button type="button" size="sm" variant="ghost" title={evidence.bundleSha256} onClick={() => onDownload(evidence.bundleSha256)}>
            Download evidence
          </Button>
        )}
      </div>
    </section>
  );
}

/** A ```noesis-evidence block: the claim, the quotes it rests on, ADR-009 KB routing, and a warning once these changed. */
export function EvidenceCard({
  source,
  stageDraftHook,
  onOpenKb,
}: NoteFenceProps & { stageDraftHook?: StageDraftHook; onOpenKb?: (kbId: string, assertionId?: string) => void }) {
  const { claim, area, kbId, assertionId } = parseEvidenceFence(source);
  const routing = useMemo<EvidenceKbRouting | undefined>(() => (kbId || assertionId
    ? { ...(kbId ? { kbId } : {}), ...(assertionId ? { assertionId } : {}) }
    : undefined), [kbId, assertionId]);
  const [found, setFound] = useState<{ mayCheck: boolean; card: Evidence | null } | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [comparing, setComparing] = useState(false);
  const shown = useRef('');
  shown.current = `${claim}\n${area}\n${kbId ?? ''}\n${assertionId ?? ''}`;

  useEffect(() => {
    if (!claim) return;
    let current = true;
    setFound(null);
    setProblem('');
    const req = routing ? evidenceApi.find(claim, area, routing) : evidenceApi.find(claim, area);
    req.then((f) => current && setFound(f), (e: Error) => current && setProblem(e.message));
    return () => { current = false; };
  }, [claim, area, routing]);

  if (!claim) return <p className="mb-4 text-sm text-warning">This evidence block needs a line “claim: …” with one plain sentence.</p>;

  const check = async () => {
    const asked = shown.current;
    setBusy(true);
    setProblem('');
    try {
      const card = routing ? await evidenceApi.check(claim, area, routing) : await evidenceApi.check(claim, area);
      if (shown.current === asked) setFound({ mayCheck: true, card });
    } catch (error) {
      if (shown.current === asked) setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const download = async (sha256: string) => {
    try {
      const url = URL.createObjectURL(await evidenceApi.bundle(sha256));
      Object.assign(document.createElement('a'), { href: url, download: `evidence-${sha256.slice(0, 12)}.json` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  const card = found?.card;
  const resolvedKbId = card?.kbId ?? kbId ?? null;
  const resolvedAssertionId = card?.assertionId ?? assertionId ?? null;
  const button = found?.mayCheck && (
    <Button size="sm" variant={card && !card.change ? 'ghost' : 'primary'} disabled={busy} onClick={() => void check()}>
      {busy ? 'Checking…' : card ? 'Check again' : 'Check with Noesis'}
    </Button>
  );
  return (
    <section aria-label={`Evidence: ${claim}`} className="mb-4 space-y-3 rounded-lg border border-border-strong bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 font-medium text-foreground">{claim}</p>
        {card && <Badge variant={TONE[card.verdict as keyof typeof TONE] ?? 'secondary'}>{card.verdict}</Badge>}
      </div>
      {!card && resolvedKbId && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {onOpenKb ? (
            <button
              type="button"
              data-testid="evidence-kb-route"
              data-route={buildKbEvidenceRoute(resolvedKbId, resolvedAssertionId ?? undefined)}
              onClick={() => onOpenKb(resolvedKbId, resolvedAssertionId ?? undefined)}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-primary hover:bg-muted"
            >
              <Database className="size-3" aria-hidden="true" />
              KB: {resolvedKbId}
            </button>
          ) : (
            <Badge variant="outline" data-testid="evidence-kb-route" className="gap-1 font-normal">
              <Database className="size-3 text-primary" aria-hidden="true" />
              KB: {resolvedKbId}
            </Badge>
          )}
          {resolvedAssertionId && (
            <code data-testid="evidence-assertion-id" className="text-[11px] text-muted-foreground">
              {kbAssertionAddress(resolvedKbId, resolvedAssertionId)}
            </code>
          )}
        </div>
      )}
      {card?.change && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded border border-warning/50 bg-warning/10 px-3 py-2 text-[13px]">
          <span>{describeChange(card.change, card.verdict)}</span>
          {card.change.recordedAt && found?.mayCheck && <Button size="sm" variant="outline" onClick={() => setComparing(true)}>Compare</Button>}
        </div>
      )}
      {card && <>
        <OriginCollapseDrawer
          evidence={card}
          kbId={resolvedKbId}
          assertionId={resolvedAssertionId}
          onOpenKb={onOpenKb}
        />
        <p className="text-xs text-muted-foreground">
          {card.effectiveOrigins} independent {card.effectiveOrigins === 1 ? 'origin' : 'origins'}, {card.minIndependentOrigins} needed · as of {recorded(card.recordedAt)}
          {area && ` · area ${area}`}{resolvedKbId && ` · kb ${resolvedKbId}`}{card.contradictions > 0 && ` · ${card.contradictions} contradicting`}
        </p>
        <ul className="space-y-3">{card.citations.map((one) => <Quote key={`${one.pubId}:${one.startChar}`} one={one} />)}</ul>
        {card.citations.length === 0 && <p className="text-[13px] text-muted-foreground">Noesis has no passage that supports or refutes this.</p>}
      </>}
      {found && !card && <p className="text-[13px] text-muted-foreground">This claim was not checked yet.</p>}
      {problem && <p role="alert" className="text-[13px] text-destructive">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {button}
        {card && <InternalizeButton card={card} stageDraftHook={stageDraftHook} />}
        {card && <Button size="sm" variant="ghost" title={card.bundleSha256} onClick={() => void download(card.bundleSha256)}>Download evidence</Button>}
      </div>
      {comparing && card && <Comparison card={card} onClose={() => setComparing(false)} />}
    </section>
  );
}
