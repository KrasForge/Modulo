// Comparative matrix for a Decision Journal entry: options × weighted criteria, scored 0–5.
import { useState } from 'react';
import { Plus, Table2, Trophy, X } from 'lucide-react';
import { Button, Input, cn } from '@/ui';
import type { LifeRecord } from '../lifeStore';
import { emptyMatrix, matrixLeader, matrixTotals, parseMatrix, type DecisionMatrix } from '../decisionMatrix';
import { matrixSensitivity } from '../decisionSupport';

export function DecisionMatrixPanel({ decision, disabled, onSave }: { decision: LifeRecord; disabled?: boolean; onSave: (values: Record<string, string>) => void }) {
  const stored = parseMatrix(decision.values.matrix);
  const [matrix, setMatrix] = useState<DecisionMatrix | null>(stored);
  const [dirty, setDirty] = useState(false);
  if (!matrix) {
    return <Button size="sm" variant="outline" disabled={disabled} onClick={() => { setMatrix(emptyMatrix(decision.values.choice, decision.values.alternatives)); setDirty(true); }}><Table2 />Compare options in a matrix</Button>;
  }
  const change = (next: DecisionMatrix) => { setMatrix(next); setDirty(true); };
  const totals = matrixTotals(matrix);
  const leader = matrixLeader(matrix);
  const setScore = (option: string, criterion: string, value: number) => change({ ...matrix, scores: { ...matrix.scores, [option]: { ...matrix.scores[option], [criterion]: value } } });
  const rename = <K extends 'options'>(key: K, index: number, value: string) => {
    const old = matrix[key][index];
    const scores = { ...matrix.scores }; if (old in scores) { scores[value] = scores[old]; delete scores[old]; }
    change({ ...matrix, [key]: matrix[key].map((item, i) => i === index ? value : item), scores });
  };
  return <section aria-label="Comparative matrix" className="space-y-2 rounded-md border border-border p-3">
    <div className="flex items-center gap-2"><h3 className="text-sm font-semibold">Comparative matrix</h3><span className="text-xs text-muted-foreground">Score each option 0–5 per criterion; weights say how much a criterion matters.</span></div>
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr>
          <th className="px-1 py-1 text-left text-xs font-medium text-muted-foreground">Criterion</th>
          <th className="w-16 px-1 py-1 text-left text-xs font-medium text-muted-foreground">Weight</th>
          {matrix.options.map((option, index) => <th key={index} className="min-w-28 px-1 py-1">
            <span className="flex items-center gap-1"><Input aria-label={`Option ${index + 1}`} value={option} onChange={(event) => rename('options', index, event.target.value)} className="h-7 text-xs" />
              <button type="button" aria-label={`Remove ${option}`} className="text-muted-foreground hover:text-destructive" onClick={() => change({ ...matrix, options: matrix.options.filter((_, i) => i !== index) })}><X className="size-3" /></button></span>
          </th>)}
          <th className="px-1"><Button size="icon-sm" variant="ghost" aria-label="Add option" disabled={matrix.options.length >= 8} onClick={() => change({ ...matrix, options: [...matrix.options, `Option ${matrix.options.length + 1}`] })}><Plus /></Button></th>
        </tr></thead>
        <tbody>
          {matrix.criteria.map((criterion, row) => <tr key={row} className="border-t border-border">
            <td className="px-1 py-1"><span className="flex items-center gap-1"><Input aria-label={`Criterion ${row + 1}`} value={criterion.name} onChange={(event) => change({ ...matrix, criteria: matrix.criteria.map((item, i) => i === row ? { ...item, name: event.target.value } : item) })} className="h-7 text-xs" />
              <button type="button" aria-label={`Remove ${criterion.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => change({ ...matrix, criteria: matrix.criteria.filter((_, i) => i !== row) })}><X className="size-3" /></button></span></td>
            <td className="px-1 py-1"><Input aria-label={`Weight of ${criterion.name}`} type="number" min={0} max={5} value={criterion.weight} onChange={(event) => change({ ...matrix, criteria: matrix.criteria.map((item, i) => i === row ? { ...item, weight: Math.max(0, Math.min(5, Number(event.target.value) || 0)) } : item) })} className="h-7 w-14 text-xs" /></td>
            {matrix.options.map((option) => <td key={option} className="px-1 py-1">
              <div role="radiogroup" aria-label={`${option}: ${criterion.name}`} className="flex gap-0.5">{[0, 1, 2, 3, 4, 5].map((value) => {
                const selected = (matrix.scores[option]?.[criterion.name] ?? 0) === value;
                return <button key={value} type="button" role="radio" aria-checked={selected} onClick={() => setScore(option, criterion.name, value)}
                  className={cn('size-6 rounded text-xxs tabular-nums', selected ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground hover:bg-muted')}>{value}</button>;
              })}</div>
            </td>)}
            <td />
          </tr>)}
          <tr className="border-t border-border"><td colSpan={2} className="px-1 py-1"><Button size="sm" variant="ghost" className="h-7" onClick={() => change({ ...matrix, criteria: [...matrix.criteria, { name: `Criterion ${matrix.criteria.length + 1}`, weight: 1 }] })}><Plus />Criterion</Button></td>
            {totals.map((total) => <td key={total.option} className={cn('px-1 py-1 text-xs font-semibold tabular-nums', total.option === leader && 'text-success')}>{total.option === leader && <Trophy className="mr-1 inline size-3" />}{total.score}%</td>)}<td /></tr>
        </tbody>
      </table>
    </div>
    <MatrixSensitivity matrix={matrix} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={disabled || !dirty} onClick={() => { onSave({ matrix: JSON.stringify(matrix) }); setDirty(false); }}>Save matrix</Button>
      {leader && leader !== decision.values.choice && <Button size="sm" variant="outline" disabled={disabled} onClick={() => { onSave({ matrix: JSON.stringify(matrix), choice: leader, alternatives: matrix.options.filter((option) => option !== leader).join('\n') }); setDirty(false); }}>Choose “{leader}”</Button>}
    </div>
  </section>;
}

/** How close the winner is, and which single change would make another option win. */
function MatrixSensitivity({ matrix }: { matrix: DecisionMatrix }) {
  const result = matrixSensitivity(matrix);
  if (!result) return null;
  return <div role="status" aria-label="Sensitivity" className={cn('space-y-1 rounded-md border p-2 text-xs', result.robust ? 'border-success/40 bg-success/5' : 'border-warning/40 bg-warning/5')}>
    <p className="font-medium">{result.robust ? `“${result.leader}” wins robustly` : `“${result.leader}” wins narrowly`} · {result.margin} points ahead{result.runnerUp ? ` of “${result.runnerUp}”` : ''}</p>
    {result.dominant && <p>The result rests on <span className="font-medium">{result.dominant}</span>: with that criterion ignored, another option wins. Make sure its weight and scores are right.</p>}
    {result.weightFlips.slice(0, 3).map((flip) => <p key={flip.criterion} className="text-muted-foreground">Weight of {flip.criterion} {flip.from} → {flip.to} makes “{flip.winner}” win.</p>)}
    {result.scoreFlips.slice(0, 3).map((flip) => <p key={`${flip.option}-${flip.criterion}`} className="text-muted-foreground">One point on “{flip.option}” / {flip.criterion} ({flip.from} → {flip.to}) makes “{flip.winner}” win.</p>)}
    {!result.weightFlips.length && !result.scoreFlips.length && <p className="text-muted-foreground">No single weight or one-point score change changes the winner.</p>}
  </div>;
}
