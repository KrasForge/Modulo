import { describe, expect, it } from 'vitest';
import {
  AWARENESS_HARD_CAP_MINUTES,
  clampModeDuration,
  createIntakeSession,
  DOMAIN_III_WORKFLOWS,
  INTAKE_MODE_IDS,
  INTAKE_MODES,
  pauseIntakeSession,
  promoteIntakeSession,
  resumeIntakeSession,
  routeIntakeMode,
  tickIntakeSession,
} from '../intakeModes';

describe('Noesis 10 Information Intake Modes', () => {
  it('defines all 10 intake modes with bounds, workflows, decimal packs, and exit artifact requirements', () => {
    expect(INTAKE_MODES).toHaveLength(10);
    expect(INTAKE_MODES.map((m) => m.id)).toEqual([...INTAKE_MODE_IDS]);
    for (const mode of INTAKE_MODES) {
      expect(mode.minMinutes).toBeGreaterThan(0);
      expect(mode.defaultMinutes).toBeGreaterThanOrEqual(mode.minMinutes);
      expect(mode.defaultMinutes).toBeLessThanOrEqual(mode.maxMinutes);
      expect(mode.boundSlashWorkflows.length).toBeGreaterThan(0);
      expect(mode.defaultDecimalPacks.length).toBeGreaterThan(0);
      expect(mode.exitArtifactRequirements.length).toBeGreaterThan(0);
      for (const pack of mode.defaultDecimalPacks) {
        expect(pack).toMatch(/^d\d{3}$/);
      }
    }
    expect(DOMAIN_III_WORKFLOWS).toHaveLength(16);
    for (const verb of ['/kb-create', '/kg-extract', '/kg-link-analysis', '/kb-wiki']) {
      expect(DOMAIN_III_WORKFLOWS.some((w) => w.verb === verb)).toBe(true);
    }
  });

  it('strictly enforces the Awareness 15-minute hard cap', () => {
    expect(AWARENESS_HARD_CAP_MINUTES).toBe(15);
    expect(clampModeDuration('awareness', 45)).toBe(15);
    expect(clampModeDuration('awareness', 15)).toBe(15);
    expect(clampModeDuration('awareness', 10)).toBe(10);
    expect(clampModeDuration('awareness', 2)).toBe(5);

    const session = createIntakeSession({ mode: 'awareness', durationMinutes: 90 });
    expect(session.durationMinutes).toBe(15);
    expect(session.hardCapMinutes).toBe(15);
    expect(session.remainingSeconds).toBe(900);
  });

  it('routes prompts deterministically following Domain III v2.2 §2 priority order', () => {
    // 1. Drifted citation lock / silent edit -> Iteration
    expect(routeIntakeMode('Audit drifted citations.lock.json after silent edit').mode).toBe('iteration');
    expect(routeIntakeMode('Check anything', { driftedCitationLock: true }).mode).toBe('iteration');

    // 1b. Broken circuit / failed watch -> Maintenance
    expect(routeIntakeMode('circuit_tripped on Eurostat pack, run curate-kb').mode).toBe('maintenance');
    expect(routeIntakeMode('Check anything', { brokenCircuit: true }).mode).toBe('maintenance');
    expect(routeIntakeMode('Run backfill on macro_vintages').workflow).toBe('/backfill');

    // 2. Concrete anomaly / claim contradiction -> Problem-Solving
    const reconcile = routeIntakeMode('Reconcile contradicted inflation claim across vintages');
    expect(reconcile.mode).toBe('problem_solving');
    expect(reconcile.workflow).toBe('/reconcile-claim');

    const resolve = routeIntakeMode('Blocked build: RFC 9110 header ambiguity causing error');
    expect(resolve.mode).toBe('problem_solving');
    expect(resolve.workflow).toBe('/resolve');
    expect(resolve.decimalPacks).toContain('d600');

    // 3. Explicit choice -> Decision Support
    const decide = routeIntakeMode('Decide between PostgreSQL vs SQLite trade-offs with Pareto criteria');
    expect(decide.mode).toBe('decision_support');
    expect(decide.workflow).toBe('/decide');

    // 4. Externalization / Internalization / Creation
    expect(routeIntakeMode('Publish release site.zip to Public garden with PII scrub').mode).toBe('externalization');
    expect(routeIntakeMode('Internalize verified bundle into Askesis FSRS flashcards').mode).toBe('internalization');
    expect(routeIntakeMode('Compose dossier manuscript in composition.v1 format').mode).toBe('creation');

    // 5. Broad horizon check -> Awareness
    const aware = routeIntakeMode('Morning brief across active watch deltas in d330 and d340');
    expect(aware.mode).toBe('awareness');
    expect(aware.workflow).toBe('/brief');
    expect(aware.decimalPacks).toEqual(['d330', 'd340']);

    // 6. Unfamiliar domain vs targeted empirical thesis -> Exploration vs Deep Research
    expect(routeIntakeMode('Survey unfamiliar semiconductor lithography landscape').mode).toBe('exploration');
    expect(routeIntakeMode('Deep research: verify primary evidence on ECB rate transmission').mode).toBe('deep_research');
  });

  it('spawns a child session on promotion linked via originSessionId without mutating the parent in place', () => {
    const now = new Date('2026-12-25T08:00:00Z');
    const parent = createIntakeSession({
      mode: 'awareness',
      intent: 'Morning scan on ECB yields',
      durationMinutes: 15,
      decimalPacks: ['d330', 'd340'],
      sessionId: 'sess-aware-1',
      now,
    });
    const originalSnapshot = structuredClone(parent);

    const { parent: afterParent, child } = promoteIntakeSession(parent, 'deep_research', {
      sessionId: 'sess-deep-2',
      now: new Date('2026-12-25T08:06:00Z'),
    });

    // Original parent object must not have been mutated in place.
    expect(parent).toEqual(originalSnapshot);
    // Returned parent snapshot retains Awareness mode and 15m hard cap, paused so timers do not race.
    expect(afterParent.sessionId).toBe('sess-aware-1');
    expect(afterParent.mode).toBe('awareness');
    expect(afterParent.durationMinutes).toBe(15);
    expect(afterParent.hardCapMinutes).toBe(15);
    expect(afterParent.status).toBe('paused');

    // Child is a distinct Deep Research session linked via originSessionId.
    expect(child.sessionId).toBe('sess-deep-2');
    expect(child.originSessionId).toBe('sess-aware-1');
    expect(child.originMode).toBe('awareness');
    expect(child.mode).toBe('deep_research');
    expect(child.durationMinutes).toBe(120);
    expect(child.hardCapMinutes).toBeUndefined();
    expect(child.decimalPacks).toEqual(['d330', 'd340']);
    expect(child.status).toBe('active');
  });

  it('supports pause, resume, and calm remaining-seconds ticks', () => {
    const active = createIntakeSession({ mode: 'exploration', durationMinutes: 90 });
    const ticked = tickIntakeSession(active, 38 * 60);
    expect(ticked.remainingSeconds).toBe(52 * 60);

    const paused = pauseIntakeSession(ticked);
    expect(paused.status).toBe('paused');
    expect(tickIntakeSession(paused, 300).remainingSeconds).toBe(52 * 60);

    const resumed = resumeIntakeSession(paused);
    expect(resumed.status).toBe('active');
  });
});

describe('canonical mode order', () => {
  // canonical-mode-order/REQ-036
  it('orders 4. Problem-Solving before 5. Decision Support and dispatches by snake_case slug', () => {
    expect(INTAKE_MODE_IDS.indexOf('problem_solving')).toBe(3);
    expect(INTAKE_MODE_IDS.indexOf('decision_support')).toBe(4);
    const byId = (id: string) => INTAKE_MODES.find((m) => m.id === id)!;
    expect(byId('problem_solving').order).toBe(4);
    expect(byId('decision_support').order).toBe(5);
    expect(INTAKE_MODES.map((m) => m.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(INTAKE_MODES[3].label).toBe('Problem-Solving');
    expect(INTAKE_MODES[4].label).toBe('Decision Support');
    const verbs = DOMAIN_III_WORKFLOWS.map((w) => w.verb);
    expect(verbs.indexOf('/resolve')).toBeLessThan(verbs.indexOf('/decide'));
    for (const w of DOMAIN_III_WORKFLOWS) expect(w.mode).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });
});
