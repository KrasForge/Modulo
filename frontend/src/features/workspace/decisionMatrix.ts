// Comparative matrix for decisions with several options: weighted criteria scored 0–5 per option.
export interface DecisionMatrix { options: string[]; criteria: { name: string; weight: number }[]; scores: Record<string, Record<string, number>> }

export const emptyMatrix = (choice = '', alternatives = ''): DecisionMatrix => ({
  options: [choice, ...alternatives.split('\n')].map((item) => item.trim()).filter(Boolean).slice(0, 8),
  criteria: [{ name: 'Benefit', weight: 3 }, { name: 'Cost', weight: 2 }, { name: 'Risk', weight: 2 }],
  scores: {},
});

export function parseMatrix(value: string | undefined): DecisionMatrix | null {
  if (!value) return null;
  try {
    const raw = JSON.parse(value) as DecisionMatrix;
    if (!Array.isArray(raw.options) || !Array.isArray(raw.criteria) || typeof raw.scores !== 'object') return null;
    return raw;
  } catch { return null; }
}

/** Weighted score per option as a percentage of the best possible score. */
export function matrixTotals(matrix: DecisionMatrix): { option: string; score: number }[] {
  const max = matrix.criteria.reduce((sum, criterion) => sum + Math.max(0, criterion.weight) * 5, 0);
  return matrix.options.map((option) => {
    const raw = matrix.criteria.reduce((sum, criterion) => sum + Math.max(0, criterion.weight) * (matrix.scores[option]?.[criterion.name] ?? 0), 0);
    return { option, score: max ? Math.round((raw / max) * 100) : 0 };
  });
}

/** The leading option, or null on a tie or an empty matrix. */
export function matrixLeader(matrix: DecisionMatrix): string | null {
  const totals = matrixTotals(matrix).sort((a, b) => b.score - a.score);
  if (!totals.length || !totals[0].score || (totals[1] && totals[1].score === totals[0].score)) return null;
  return totals[0].option;
}
