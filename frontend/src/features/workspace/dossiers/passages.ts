import { linkGraph, type LinkGraph } from '../../chora/linkGraph';
import type { DossierKind } from './dossiersApi';

/** One statement of a document that can be read, linked to and learned by itself. */
export interface DossierPassage { id: string; text: string; detail?: string; tone?: 'good' | 'bad' | 'open';
  /** The passages of the same document that this one rests on or speaks about. */
  cites?: string[] }
export interface DossierSection { title: string; passages: DossierPassage[] }

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const words = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value));
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(words) : []);

/** Said in words, because "bounded" is less than a proof and must not look like one. */
export const PROOF_STATUS: Record<string, { label: string; tone: DossierPassage['tone'] }> = {
  PROVEN_UNBOUNDED: { label: 'Proven', tone: 'good' },
  VERIFIED_BOUNDED: { label: 'Holds within the bounds', tone: 'good' },
  REFUTED: { label: 'Refuted', tone: 'bad' },
  UNKNOWN_OR_TIMEOUT: { label: 'Not decided', tone: 'open' },
};

function report(body: Json): DossierSection[] {
  const content = object(object(body.report).content);
  const sections = list(content.sections).map((section) => ({ title: words(section.title), passages: list(section.assertions).map((one) => ({
    id: words(one.id), text: words(one.text), cites: texts(one.citations).map((id) => `source-${id}`),
    detail: one.kind === 'commentary' ? 'Comment of the author' : `Cites ${texts(one.citations).join(', ') || 'its sources'}. Noesis did not check that they support it.`,
  })) }));
  const plain = (title: string, entries: DossierPassage[]) => (entries.length ? [{ title, passages: entries }] : []);
  return [...sections, ...plain('Known limitations', texts(content.limitations).map((text, n) => ({ id: `limitation-${n}`, text }))),
    ...plain('Sources', list(content.bibliography).map((one) => ({ id: `source-${words(one.id)}`, text: words(one.text), detail: words(one.id) })))];
}

function bundle(body: Json): DossierSection[] {
  const answer = object(body.answer);
  const verdict = words(answer.verdict);
  return [
    { title: 'Claim', passages: [{ id: 'claim', text: words(answer.claim), detail: `${verdict}: ${words(answer.reason)}`, tone: verdict === 'SUPPORTED' ? 'good' : verdict === 'REFUTED' ? 'bad' : 'open' }] },
    { title: 'Evidence', passages: list(answer.citations).map((one) => ({ id: `${words(one.pub_id)}:${words(one.start_char)}`, text: words(one.quote), cites: ['claim'],
      detail: `${words(one.title) || words(one.source_key)} · ${one.stance === 'refutes' ? 'against' : 'for'} the claim · characters ${words(one.start_char)}–${words(one.end_char)}` })) },
  ];
}

function run(body: Json): DossierSection[] {
  const approved = body.approved === true;
  return [
    { title: 'Run', passages: [{ id: 'status', text: words(body.status) || 'unknown', detail: texts(body.problems).join('; ') || undefined, tone: approved ? 'good' : 'bad' },
      ...(body.snapshot_id ? [{ id: 'snapshot', text: `Snapshot ${words(body.snapshot_id)}` }] : [])] },
    { title: 'Checks', passages: Object.entries(object(body.checks)).map(([id, check]) => ({ id: `check-${id}`, text: id, detail: words(check) })) },
  ];
}

function table(body: Json): DossierSection[] {
  const definition = object(body.definition), lineage = object(body.lineage), schema = object(definition.schema);
  const columns = Array.isArray(schema.columns) ? list(schema.columns).map((one) => [words(one.name), one] as const) : Object.entries(object(schema.columns ?? schema.properties));
  const current = object(list(lineage.assets)[0]?.current);
  return [
    { title: 'Table', passages: [{ id: 'asset', text: words(body.asset), detail: current.snapshot_id ? `${words(current.rows)} rows, snapshot ${words(current.snapshot_id)} of ${words(current.recorded_at)}` : 'Nothing is published yet' }] },
    { title: 'Columns', passages: columns.map(([name, column]) => {
      const { type, unit, description } = object(column), made = texts(object(object(lineage.columns)[name]).made_of);
      return { id: `column-${name}`, text: name, detail: [words(type), words(unit), words(description), made.length ? `from ${made.join(', ')}` : ''].filter(Boolean).join(' · ') };
    }) },
  ];
}

function proof(body: Json): DossierSection[] {
  const status = PROOF_STATUS[words(body.status)] ?? PROOF_STATUS.UNKNOWN_OR_TIMEOUT, backend = object(body.backend), error = object(body.error);
  const bounds = Object.entries(object(body.bounds)).map(([name, value]) => `${name} ${words(value)}`).join(', ');
  return [
    { title: 'Result', passages: [{ id: 'status', text: status.label, tone: status.tone,
      detail: [bounds && `Bounds: ${bounds}`, `${words(backend.name)} ${words(backend.version)}`, words(error.message)].filter(Boolean).join(' · ') }] },
    { title: 'Statements', passages: list(body.claims).map((one) => ({ id: `claim-${words(one.name)}`, text: words(one.name),
      detail: [PROOF_STATUS[words(one.status)]?.label ?? words(one.status), words(one.detail)].filter(Boolean).join(': '), tone: PROOF_STATUS[words(one.status)]?.tone })) },
    ...(body.counterexample ? [{ title: 'Counterexample', passages: [{ id: 'counterexample', text: JSON.stringify(body.counterexample, null, 2) }] }] : []),
    { title: 'Files it was checked on', passages: Object.entries(object(object(body.subject).files)).map(([name, digest]) => ({ id: `file-${name}`, text: name, detail: words(digest) })) },
  ];
}

const READERS: Record<DossierKind, (body: Json) => DossierSection[]> = {
  'noesis-report-export-v1': report, 'noesis.evidence-bundle-v1': bundle, 'metron.wap-receipt-v1': run, 'modulo.metron-table-v1': table, 'logos.receipt-v1': proof,
};
export const sectionsOf = (kind: DossierKind, body: unknown): DossierSection[] => (READERS[kind]?.(object(body)) ?? []).filter((section) => section.passages.length);

/** The citations inside a document, or nothing where it has none. */
export function citationGraph(sections: readonly DossierSection[]): LinkGraph | undefined {
  const passages = sections.flatMap((section) => section.passages.map((one) => ({ ...one, group: section.title })));
  const graph = linkGraph(passages.map((one) => ({ id: one.id, name: one.text.length > 60 ? `${one.text.slice(0, 58)}…` : one.text, group: one.group })),
    passages.flatMap((one) => (one.cites ?? []).map((to) => [one.id, to] as const)));
  return graph.edges.length ? graph : undefined;
}

/** What a card made from a passage has to still say. */
export const passageText = (passage: DossierPassage): string => [passage.text, passage.detail].filter(Boolean).join('\n');
