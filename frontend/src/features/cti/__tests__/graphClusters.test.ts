import { describe, expect, it } from 'vitest';
import { clusterHue, convexHull, detectCommunities, padHull } from '../graphClusters';

describe('CTI graph clustering', () => {
  it('separates two groups joined by a single bridge', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id }));
    const edges = [
      { source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'a', target: 'c' },
      { source: 'd', target: 'e' }, { source: 'e', target: 'f' }, { source: 'd', target: 'f' },
      { source: 'c', target: 'd' },
    ];
    const groups = detectCommunities(nodes, edges);
    expect(groups.get('a')).toBe(groups.get('b'));
    expect(groups.get('a')).toBe(groups.get('c'));
    expect(groups.get('d')).toBe(groups.get('e'));
    expect(groups.get('d')).toBe(groups.get('f'));
    expect(groups.get('a')).not.toBe(groups.get('d'));
  });

  it('is deterministic and labels from zero', () => {
    const nodes = ['x', 'y', 'z'].map(id => ({ id }));
    const edges = [{ source: 'x', target: 'y' }];
    const first = detectCommunities(nodes, edges);
    const second = detectCommunities(nodes, edges);
    expect([...first.entries()]).toEqual([...second.entries()]);
    expect(Math.min(...first.values())).toBe(0);
    // An isolated record keeps a community of its own.
    expect(first.get('z')).not.toBe(first.get('x'));
  });

  it('hulls a point set and pads it outwards', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }];
    const hull = convexHull(square);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual({ x: 5, y: 5 });
    const padded = padHull(hull, 5);
    expect(Math.min(...padded.map(point => point.x))).toBeLessThan(0);
    expect(Math.max(...padded.map(point => point.x))).toBeGreaterThan(10);
    expect(convexHull([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
  });

  it('gives neighbouring clusters distinct hues', () => {
    expect(Math.abs(clusterHue(0) - clusterHue(1))).toBeGreaterThan(30);
    expect(clusterHue(5)).toBeGreaterThanOrEqual(0);
    expect(clusterHue(5)).toBeLessThan(360);
  });
});
