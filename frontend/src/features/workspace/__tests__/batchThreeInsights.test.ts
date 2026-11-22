import { describe, expect, it } from 'vitest';
import { hypothesisLog, playbookFromLog, similarWork, sopSuggestions, unsupportedSentences } from '../batchThreeInsights';
import type { SopProcedure, SopRun } from '../sops';

describe('unsupported claims', () => {
  it('flags factual sentences without a citation', () => {
    const draft = `# Heat\n\nCities are 3 percent warmer than farmland. Studies show trees cool streets [@smith2020].\n\nResearch found roofs matter most. Painting roofs white reduces indoor heat by 2 degrees (Jones, 2019). I like trees.`;
    expect(unsupportedSentences(draft).map((item) => item.reason)).toEqual(['a percentage', 'appeals to research']);
  });
});

describe('problem solving', () => {
  it('finds similar past work by shared distinctive words', () => {
    const found = similarWork('CalDAV sync returns 412 precondition failed on Radicale', [
      { kind: 'problem', id: 'p1', title: 'Radicale 412 on sync', detail: '', route: 'x', text: 'radicale caldav sync 412 precondition etag' },
      { kind: 'procedure', id: 's1', title: 'Water plants', detail: '', route: 'y', text: 'water the plants on sunday' },
    ]);
    expect(found.map((item) => item.id)).toEqual(['p1']);
    expect(found[0].shared).toEqual(expect.arrayContaining(['caldav', 'radicale', '412']));
  });

  it('turns a trail into a hypothesis log and playbook', () => {
    const step = (kind: string, summary: string, passed: boolean | null = null) => ({ kind, summary, observation: null, next_action: null, passed, at_ms: 0 });
    const log = hypothesisLog([step('hypothesis', 'Stale ETag'), step('proposal', 'Clear the client cache'), step('verification', 'Sync succeeds', true),
      step('hypothesis', 'Clock skew'), step('verification', 'Times match', false)]);
    expect(log.map((item) => item.result)).toEqual(['worked', 'failed']);
    expect(playbookFromLog('412 on sync', log)).toBe('1. Clear the client cache\n2. Verify: Sync succeeds\n\nRuled out for “412 on sync”:\n- Clock skew');
  });
});

describe('procedure suggestions', () => {
  const procedure: SopProcedure = { id: 'p', title: 'Deploy', description: '', steps: ['Build', 'Ship'], noteIds: [], archived: false, updatedAt: '2026-11-01T00:00:00Z' };
  const run = (id: string, finishedAt: string, extra: Partial<SopRun>): SopRun => ({ id, procedureId: 'p', title: 'Deploy', description: '', steps: [{ title: 'Build', done: true }, { title: 'Ship', done: false }], noteIds: [], notes: '', status: 'Completed', createdAt: finishedAt, finishedAt, ...extra });
  it('suggests updates from the latest unreviewed run', () => {
    const runs = [run('old', '2026-11-05T00:00:00Z', { notes: 'old note' }), run('new', '2026-11-10T00:00:00Z', { status: 'Cancelled', notes: 'Needed the VPN first' })];
    expect(sopSuggestions(procedure, runs, new Set()).map((item) => [item.runId, item.kind])).toEqual([['new', 'notes'], ['new', 'stopped']]);
    expect(sopSuggestions(procedure, runs, new Set(['new'])).map((item) => item.runId)).toEqual(['old']);
    expect(sopSuggestions({ ...procedure, updatedAt: '2026-12-01T00:00:00Z' }, runs, new Set())).toEqual([]);
  });
});
