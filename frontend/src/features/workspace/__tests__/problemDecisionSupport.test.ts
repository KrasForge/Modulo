import { describe, expect, it } from 'vitest';
import type { LifeRecord } from '../lifeStore';
import { hypothesisLog, type ProblemStepLike } from '../batchThreeInsights';
import { blankMeta, helpRequest, metaFromRecord, metaToRecord, nextHypothesis, recurringProblems, stuckState } from '../problemSupport';
import {
  analysisLogMarkdown, calibrationByCategory, decisionDepth, decisionEvidenceAlerts, decisionMemo, depthGaps, evaluateTripwires, matrixSensitivity, outsideView,
} from '../decisionSupport';
import { decisionIsDue } from '../learningTools';

const record = (patch: Partial<LifeRecord> & { values?: Record<string, string> }): LifeRecord =>
  ({ id: 'r', title: 'Record', status: 'Pending review', category: 'Personal', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], ...patch, values: patch.values ?? {} });
const step = (kind: string, summary: string, at: number, passed: boolean | null = null, observation: string | null = null): ProblemStepLike =>
  ({ kind, summary, observation, next_action: null, passed, at_ms: at });

describe('problem support', () => {
  const trail = [step('hypothesis', 'Stale cache', 1), step('verification', 'Cleared cache', 2, false, 'Still broken'),
    step('hypothesis', 'Wrong Node version', 3), step('hypothesis', 'Proxy blocks the registry', 4)];
  const log = hypothesisLog(trail);

  it('suggests the open hypothesis with the best likelihood for its cost', () => {
    expect(nextHypothesis(log, {})?.summary).toBe('Wrong Node version');
    expect(nextHypothesis(log, { 'Proxy blocks the registry': { likelihood: 4, cost: 1 } })?.summary).toBe('Proxy blocks the registry');
    expect(nextHypothesis(log, { 'Wrong Node version': { likelihood: 1, cost: 5 }, 'Proxy blocks the registry': { likelihood: 1, cost: 5 } })?.summary).toBe('Wrong Node version');
  });

  it('flags a problem as stuck over its time box or after three failed checks', () => {
    const start = '2026-11-23T10:00:00Z';
    expect(stuckState(log, { startedAt: start, budgetMinutes: 30 }, Date.parse('2026-11-23T10:20:00Z')).stuck).toBe(false);
    expect(stuckState(log, { startedAt: start, budgetMinutes: 30 }, Date.parse('2026-11-23T10:45:00Z'))).toMatchObject({ stuck: true, overBudget: true, elapsedMinutes: 45 });
    const failing = hypothesisLog([1, 2, 3].map((at) => step('verification', `Check ${at}`, at, false)));
    expect(stuckState(failing, { startedAt: '', budgetMinutes: 0 }).reason).toBe('3 checks have failed.');
  });

  it('keeps meta through a record round trip', () => {
    const meta = { ...blankMeta('s1', 'npm install fails', 'Fedora 44'), type: 'replication', budgetMinutes: 120, startedAt: '2026-11-23T10:00:00Z',
      extra: { paper: '10.1/x' }, ratings: { A: { likelihood: 4, cost: 2 } }, whys: ['a', 'b'], rootCause: 'Data', origin: { label: 'Deep Research: X', route: 'deep-research-projects' } };
    const back = metaFromRecord(metaToRecord(meta));
    expect(back).toMatchObject({ sessionId: 's1', type: 'replication', budgetMinutes: 120, extra: { paper: '10.1/x' }, whys: ['a', 'b'], rootCause: 'Data', origin: { route: 'deep-research-projects' } });
  });

  it('writes a help request with what was tried and the evidence', () => {
    const meta = { ...blankMeta('s1'), evidence: { 2: [{ id: 'e', kind: 'excerpt' as const, value: 'ERR_SSL', at: '' }] } };
    const text = helpRequest({ symptom: 'npm install fails', environment: 'Fedora 44', successCheck: 'install exits 0', meta, log });
    expect(text).toContain('Stale cache (ruled out)');
    expect(text).toContain('saw “Still broken”');
    expect(text).toContain('ERR_SSL');
    expect(text).toContain('Wrong Node version (not tested yet)');
  });

  it('groups resolved problems by root cause with time to fix', () => {
    const metas = [
      { ...blankMeta('a', 'x', 'Fedora 44, node 22'), startedAt: '2026-11-01T10:00:00Z', resolvedAt: '2026-11-01T11:00:00Z', rootCause: 'Configuration', recurring: 'yes' },
      { ...blankMeta('b', 'y', 'fedora 44'), startedAt: '2026-11-02T10:00:00Z', resolvedAt: '2026-11-02T10:30:00Z', rootCause: 'Configuration' },
      { ...blankMeta('c', 'z', 'macOS'), startedAt: '2026-11-03T10:00:00Z', resolvedAt: '2026-11-03T12:00:00Z', rootCause: 'Data' },
      { ...blankMeta('d', 'open', 'Fedora 44') },
    ];
    const summary = recurringProblems(metas);
    expect(summary.resolved).toBe(3);
    expect(summary.causes[0]).toMatchObject({ cause: 'Configuration', count: 2, recurring: 1, medianMinutes: 45 });
    expect(summary.environments[0]).toEqual({ environment: 'fedora 44', count: 3 });
  });
});

describe('decision support', () => {
  it('sets the depth from reversibility and stakes', () => {
    expect(decisionDepth('Easy to undo', 'Low')).toBe('quick');
    expect(decisionDepth('Easy to undo', 'High')).toBe('standard');
    expect(decisionDepth('Irreversible', 'Medium')).toBe('full');
    expect(decisionDepth('Costly to undo', 'High')).toBe('full');
    expect(decisionDepth(undefined, 'High')).toBeUndefined();
  });

  it('lists what a full-process decision still lacks', () => {
    const decision = record({ values: { reversibility: 'Irreversible', stakes: 'High' } });
    expect(depthGaps(decision, null)).toHaveLength(3);
    const ready = record({ values: { reversibility: 'Irreversible', stakes: 'High', premortem: 'Funding ends', consulted: JSON.stringify([{ id: '1', who: 'Supervisor', input: 'Go', at: '' }]) } });
    expect(depthGaps(ready, { options: ['A', 'B'], criteria: [{ name: 'c', weight: 1 }], scores: { A: { c: 3 }, B: { c: 2 } } })).toEqual([]);
  });

  it('trips tripwires on dates, changed claims and feed items, and makes the decision due', () => {
    const decision = record({ values: { decidedAt: '2026-11-01T00:00:00Z', tripwires: JSON.stringify([
      { id: '1', text: 'Sign-ups', kind: 'date', due: '2026-11-20', state: 'watching' },
      { id: '2', text: 'Effect holds', kind: 'claim', claimId: 'c1', state: 'watching' },
      { id: '3', text: 'Competitor launches', kind: 'feed', keyword: 'Acme', state: 'watching' },
      { id: '4', text: 'Later', kind: 'date', due: '2027-01-01', state: 'watching' },
    ]) } });
    const claims = [record({ id: 'c1', title: 'Effect', status: 'Contested' })];
    const feeds = [record({ id: 'f', title: 'Acme launches a rival', values: { publishedAt: '2026-11-10T00:00:00Z' } }), record({ id: 'g', title: 'Acme old news', values: { publishedAt: '2026-10-01T00:00:00Z' } })];
    const result = evaluateTripwires(decision, { claims, sources: [], feeds, today: '2026-11-23' });
    expect(result.changed).toBe(true);
    expect(result.tripwires.map((wire) => wire.state)).toEqual(['tripped', 'tripped', 'tripped', 'watching']);
    expect(result.tripwires[2].reason).toContain('rival');
    expect(decisionIsDue(record({ values: { tripped: 'yes' } }), '2026-11-23')).toBe(true);
  });

  it('alerts when a linked claim or its source changes', () => {
    const decision = record({ values: { claimIds: 'c1,c2' } });
    const claims = [record({ id: 'c1', title: 'A', status: 'Refuted' }), record({ id: 'c2', title: 'B', status: 'Supported', values: { sourceIds: 's1' } })];
    const sources = [record({ id: 's1', title: 'Paper', values: { integrity: 'Retracted' } })];
    expect(decisionEvidenceAlerts(decision, claims, sources).map((alert) => alert.detail)).toEqual(['now refuted', 'source “Paper”: Retracted']);
  });

  it('finds the change that flips a narrow matrix and a dominant criterion', () => {
    const matrix = { options: ['A', 'B'], criteria: [{ name: 'Cost', weight: 3 }, { name: 'Fun', weight: 1 }], scores: { A: { Cost: 4, Fun: 1 }, B: { Cost: 2, Fun: 5 } } };
    const result = matrixSensitivity(matrix)!;
    expect(result.leader).toBe('A');
    expect(result.dominant).toBe('Cost');
    expect(result.weightFlips.find((flip) => flip.criterion === 'Cost')).toMatchObject({ to: 1, winner: 'B' });
    expect(result.robust).toBe(false);
    expect(matrixSensitivity({ options: ['A'], criteria: [], scores: {} })).toBeNull();
  });

  it('builds the outside view from similar past decisions', () => {
    const draft = record({ id: 'new', title: 'Accept the postdoc offer in Berlin', category: 'Career' });
    const past = [
      record({ id: '1', title: 'Accept the postdoc offer in Vienna', category: 'Career', status: 'Reviewed', values: { held: 'no', lessons: 'Ask about funding length' } }),
      record({ id: '2', title: 'Accept the teaching offer', category: 'Career', status: 'Reviewed', values: { held: 'yes' } }),
      record({ id: '3', title: 'Buy a bike', category: 'Personal' }),
    ];
    const view = outsideView(draft, past);
    expect(view.similar.map((item) => item.id)).toEqual(['1', '2']);
    expect(view.heldRate).toBe(0.5);
    expect(view.lessons[0].lesson).toBe('Ask about funding length');
  });

  it('writes the memo, the analysis log and calibration by category', () => {
    const memo = decisionMemo(record({ title: 'Use a mixed model', values: { choice: 'Mixed model', alternatives: 'ANOVA', tripwires: JSON.stringify([{ id: '1', text: 'Convergence fails', kind: 'manual', state: 'watching' }]) } }));
    expect(memo).toContain('# Decision: Use a mixed model');
    expect(memo).toContain('- ANOVA');
    expect(memo).toContain('Convergence fails');
    const log = analysisLogMarkdown('Study 1', [
      record({ title: 'Excluded 12 participants', category: 'Exclusion', date: '2026-11-02', values: { preregistration: 'Deviation from preregistration', reason: 'Attention check' } }),
      record({ title: 'Used Welch t-test', category: 'Statistical test or model', date: '2026-11-01', values: { preregistration: 'As preregistered' } }),
    ]);
    expect(log.indexOf('Excluded 12')).toBeLessThan(log.indexOf('## Researcher choices'));
    expect(log).toContain('Reason: Attention check');
    const reviewed = (category: string, confidence: string, held: string) => record({ category, status: 'Reviewed', values: { confidence, held } });
    const rows = calibrationByCategory([reviewed('Career', '90', 'no'), reviewed('Career', '80', 'no'), reviewed('Technical', '60', 'yes'), reviewed('Technical', '70', 'yes'), reviewed('Health', '50', 'yes')]);
    expect(rows.map((row) => row.category)).toEqual(['Career', 'Technical']);
    expect(rows[0].result.meanConfidence).toBeCloseTo(0.85);
  });
});
