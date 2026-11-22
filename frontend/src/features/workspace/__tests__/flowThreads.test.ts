import { describe, expect, it } from 'vitest';
import { calibration, topicThreads } from '../flowThreads';
import { newHandoff } from '../knowledgeFlow';

const at = (day: number) => new Date(Date.UTC(2026, 10, day));
describe('topic threads', () => {
  it('follows a topic from story to decision to review', () => {
    const story = { ...newHandoff({ from: 'Awareness', to: 'Deep Research', kind: 'story', title: 'Heat islands', url: 'https://example.org/heat', origin: 't' }, at(1)), status: 'done' as const, outcome: 'Added to research topic: Urban heat' };
    const topic = { ...newHandoff({ from: 'Deep Research', to: 'Decision Support', kind: 'topic', title: 'Urban heat', ref: 'research-projects:r1', origin: 't' }, at(5)), status: 'done' as const, outcome: 'Became decision: Paint the roof white' };
    const decision = newHandoff({ from: 'Decision Support', to: 'Iteration', kind: 'decision', title: 'Review: Paint the roof white', ref: 'decision-review:d1', origin: 't' }, at(20));
    const make = newHandoff({ from: 'Decision Support', to: 'Creation', kind: 'decision', title: 'Paint the roof white', ref: 'decision-journal:d1', origin: 't' }, at(6));
    const other = newHandoff({ from: 'Awareness', to: 'Exploration', kind: 'story', title: 'Unrelated thing entirely', origin: 't' }, at(2));
    const threads = topicThreads([decision, other, story, topic, make]);
    const heat = threads.find((thread) => thread.steps.length > 1)!;
    expect(heat.steps.map((step) => step.title)).toEqual(['Heat islands', 'Urban heat', 'Paint the roof white', 'Review: Paint the roof white']);
    expect(heat.stages).toEqual(['Awareness', 'Deep Research', 'Decision Support', 'Creation', 'Iteration']);
    expect(heat.open).toBe(2);
    expect(threads).toHaveLength(2);
  });
});

describe('calibration', () => {
  it('compares confidence with how often outcomes held', () => {
    const result = calibration([
      { values: { confidence: '90', held: 'yes' } }, { values: { confidence: '90', held: 'no' } },
      { values: { confidence: '60', held: 'partly' } }, { values: { confidence: '80' } },
    ])!;
    expect(result.reviewed).toBe(3);
    expect(result.hitRate).toBeCloseTo(0.5);
    expect(result.meanConfidence).toBeCloseTo(0.8);
    expect(result.brier).toBeCloseTo((0.01 + 0.81 + 0.01) / 3);
    expect(result.buckets.map((bucket) => [bucket.label, bucket.count])).toEqual([['51–70%', 1], ['86–100%', 2]]);
    expect(calibration([{ values: {} }])).toBeNull();
  });
});
