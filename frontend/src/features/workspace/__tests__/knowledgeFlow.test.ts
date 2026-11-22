import { describe, expect, it } from 'vitest';
import { FLOW, STAGES, STAGE_ENTRY, arrowLabel, canFlow, isStale, newHandoff, parseHandoff, waitingFor } from '../knowledgeFlow';
import { takeRoute } from '../flowRoutes';

describe('knowledge flow', () => {
  it('follows the stage diagram', () => {
    expect(FLOW.Awareness).toEqual(['Exploration', 'Deep Research', 'Problem-Solving']);
    expect(canFlow('Deep Research', 'Decision Support')).toBe(true);
    expect(canFlow('Decision Support', 'Creation')).toBe(true);
    expect(canFlow('Externalization', 'Internalization') && canFlow('Internalization', 'Externalization')).toBe(true);
    expect(canFlow('Awareness', 'Creation')).toBe(false);
    expect(FLOW.Maintenance).toEqual([]);
    for (const stage of STAGES) for (const to of FLOW[stage]) expect(STAGES).toContain(to);
    for (const stage of STAGES) expect(STAGE_ENTRY[stage]).toBeTruthy();
    expect(arrowLabel('Awareness', 'Exploration')).toBe('Flag for Exploration');
  });
  it('creates bounded handoffs and refuses arrows the diagram does not have', () => {
    const handoff = newHandoff({ from: 'Awareness', to: 'Exploration', kind: 'story', title: '  Heat islands  ', origin: 'briefing', url: 'https://example.org', note: '' }, new Date('2026-11-01T00:00:00Z'));
    expect(handoff).toMatchObject({ title: 'Heat islands', status: 'waiting', url: 'https://example.org' });
    expect(handoff.note).toBeUndefined();
    expect(() => newHandoff({ from: 'Awareness', to: 'Creation', kind: 'story', title: 'x', origin: 'test' })).toThrow();
    expect(parseHandoff(handoff)).toEqual(handoff);
    expect(parseHandoff({ ...handoff, to: 'Nowhere' })).toBeNull();
    expect(parseHandoff({ ...handoff, title: 3 })).toBeNull();
    expect(isStale(handoff, new Date('2026-11-20T00:00:00Z'))).toBe(false);
    expect(isStale(handoff, new Date('2026-12-15T00:00:00Z'))).toBe(true);
    expect(waitingFor([handoff, { ...handoff, id: 'b', status: 'done' }], 'Exploration').map((item) => item.id)).toEqual([handoff.id]);
  });
  it('routes taking over to the target stage, prefilled', () => {
    const toExplore = newHandoff({ from: 'Awareness', to: 'Exploration', kind: 'story', title: 'A page', origin: 'test', url: 'https://example.org/a' });
    expect(takeRoute(toExplore)).toMatch(/^information-intake\?explore=https%3A%2F%2Fexample\.org%2Fa&title=A\+page&handoff=handoff-/);
    const toProblem = newHandoff({ from: 'Awareness', to: 'Problem-Solving', kind: 'problem', title: 'Outage', origin: 'test' });
    expect(takeRoute(toProblem)).toBe(`noesis-problem?handoff=${toProblem.id}`);
  });
});
