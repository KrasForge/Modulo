import { describe, expect, it } from 'vitest';
import { emptyMatrix, matrixLeader, matrixTotals, parseMatrix } from '../decisionMatrix';

describe('decision matrix', () => {
  it('starts from the chosen option and alternatives', () => {
    expect(emptyMatrix('Laptop A', 'Laptop B\n\nLaptop C').options).toEqual(['Laptop A', 'Laptop B', 'Laptop C']);
  });
  it('weights scores and finds the leader, ignoring ties', () => {
    const matrix = { options: ['A', 'B'], criteria: [{ name: 'Speed', weight: 3 }, { name: 'Price', weight: 1 }], scores: { A: { Speed: 5, Price: 1 }, B: { Speed: 2, Price: 5 } } };
    expect(matrixTotals(matrix)).toEqual([{ option: 'A', score: 80 }, { option: 'B', score: 55 }]);
    expect(matrixLeader(matrix)).toBe('A');
    expect(matrixLeader({ ...matrix, scores: { A: { Speed: 1 }, B: { Speed: 1 } } })).toBeNull();
  });
  it('rejects malformed stored matrices', () => {
    expect(parseMatrix('not json')).toBeNull();
    expect(parseMatrix(JSON.stringify(emptyMatrix('x')))?.options).toEqual(['x']);
  });
});
