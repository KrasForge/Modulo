import { cn } from '@/ui';
import { addDays } from './planner';
import { formatValue, rankLabel, type RegressionRow } from './hobbyKits';

/**
 * Visuals for hobby plugins, so each hobby shows its data in a form that fits
 * it rather than the same rows everywhere. Single hue (primary) throughout;
 * wins/losses use the success/destructive tokens and always carry labels, so
 * nothing depends on colour alone. Every mark has a hover title, and the log
 * underneath is the table view.
 */

const weekStart = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const monthName = (day: string): string => new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** GitHub-style activity grid: one column per week, Monday at the top. */
export function ActivityHeatmap({ days, today, weeks = 20, label }: { days: Map<string, number>; today: string; weeks?: number; label: string }) {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  const columns = Array.from({ length: weeks }, (_, column) => Array.from({ length: 7 }, (_, row) => addDays(first, column * 7 + row)));
  const values = [...days.values()].filter((value) => value > 0).sort((a, b) => a - b);
  const quantile = (q: number) => values.length ? values[Math.min(values.length - 1, Math.floor(q * values.length))] : 0;
  const steps = [quantile(0.25), quantile(0.5), quantile(0.75)];
  const level = (value: number) => value <= 0 ? 0 : value <= steps[0] ? 1 : value <= steps[1] ? 2 : value <= steps[2] ? 3 : 4;
  const tone = ['bg-muted', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary'];
  const active = [...days.entries()].filter(([day, value]) => value > 0 && day >= first && day <= today).length;
  return (
    <figure className="m-0">
      <div className="flex gap-1 overflow-x-auto pb-1" role="img" aria-label={`${label}: active on ${active} of the last ${weeks * 7} days`}>
        <div className="mr-1 grid grid-rows-7 gap-1 pt-4 text-xxs text-muted-foreground">
          {['Mon', '', 'Wed', '', 'Fri', '', ''].map((name, index) => <span key={index} className="h-3 leading-3">{name}</span>)}
        </div>
        {columns.map((column, index) => (
          <div key={column[0]} className="flex flex-col gap-1">
            <span className="h-3 text-xxs leading-3 text-muted-foreground">{index === 0 || column[0].slice(5, 7) !== columns[index - 1][0].slice(5, 7) ? monthName(column[0]) : ''}</span>
            {column.map((day) => {
              const value = days.get(day) ?? 0;
              return <span key={day} title={`${day}: ${value ? value : 'nothing logged'}`} className={cn('block size-3 rounded-[2px]', day > today ? 'bg-transparent' : tone[level(value)])} />;
            })}
          </div>
        ))}
      </div>
      <figcaption className="mt-1 flex items-center gap-1 text-xxs text-muted-foreground">
        Less{tone.map((className) => <span key={className} className={cn('inline-block size-2.5 rounded-[2px]', className)} aria-hidden="true" />)}More
        <span className="ml-auto">{active} active days</span>
      </figcaption>
    </figure>
  );
}

/** One series over time: a line for per-entry values, bars for weekly totals. */
export function TrendChart({ points, label, unit, format = 'number', bars = false, higherIsBetter = true }: { points: Array<{ date: string; value: number }>; label: string; unit?: string; format?: 'number' | 'pace' | 'duration' | 'rank'; bars?: boolean; higherIsBetter?: boolean }) {
  if (points.length < 2) return <p className="py-6 text-center text-sm text-muted-foreground">Log a few entries to see the trend.</p>;
  const width = 480;
  const height = 150;
  // Room on the left for labels such as "18.1 km" or "3:37 /km".
  const pad = { top: 10, right: 10, bottom: 20, left: 64 };
  const values = points.map((point) => point.value);
  let min = bars ? 0 : Math.min(...values);
  let max = Math.max(...values);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  if (!bars) { min -= span * 0.1; max += span * 0.1; }
  const x = (index: number) => pad.left + (points.length === 1 ? 0 : (index / (points.length - 1)) * (width - pad.left - pad.right));
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min)) * (height - pad.top - pad.bottom);
  const show = (value: number) => format === 'rank' ? rankLabel(value) : formatValue(value, format, unit);
  const slot = (width - pad.left - pad.right) / points.length;
  // Pace and similar: lower is better, so the axis reads "better" upwards.
  const flip = !higherIsBetter;
  const yy = (value: number) => flip ? height - pad.bottom - (y(value) - pad.top) : y(value);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${points.map((point) => `${point.date} ${show(point.value)}`).join(', ')}`} className="h-auto w-full">
      <g className="fill-muted-foreground text-xxs">
        <text x={pad.left - 4} y={(flip ? yy(min) : yy(max)) + 4} textAnchor="end">{show(flip ? min : max)}</text>
        <text x={pad.left - 4} y={flip ? yy(max) : yy(min)} textAnchor="end">{show(flip ? max : min)}</text>
        <text x={pad.left} y={height - 4}>{points[0].date.slice(5)}</text>
        <text x={width - pad.right} y={height - 4} textAnchor="end">{points[points.length - 1].date.slice(5)}</text>
      </g>
      <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="stroke-border" strokeWidth={1} />
      {bars ? points.map((point, index) => {
        const top = y(point.value);
        const current = index === points.length - 1;
        return <rect key={point.date} x={pad.left + slot * index + slot * 0.15} y={top} width={slot * 0.7} height={Math.max(1.5, height - pad.bottom - top)} rx={2} className={current ? 'fill-primary' : 'fill-primary/45'}><title>{`${point.date}: ${show(point.value)}`}</title></rect>;
      }) : (
        <>
          <path d={points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${yy(point.value).toFixed(1)}`).join(' ')} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((point, index) => (
            <g key={`${point.date}-${index}`}>
              <circle cx={x(index)} cy={yy(point.value)} r={3} className="fill-primary stroke-background" strokeWidth={2} />
              <rect x={x(index) - 8} y={pad.top} width={16} height={height - pad.top - pad.bottom} fill="transparent"><title>{`${point.date}: ${show(point.value)}`}</title></rect>
            </g>
          ))}
        </>
      )}
    </svg>
  );
}

/** Horizontal bars, one per value, longest first. */
export function TallyBars({ counts, label }: { counts: Array<[string, number]>; label: string }) {
  if (!counts.length) return <p className="py-6 text-center text-sm text-muted-foreground">Nothing logged yet.</p>;
  const peak = Math.max(...counts.map(([, count]) => count));
  const total = counts.reduce((sum, [, count]) => sum + count, 0);
  return (
    <ul className="flex flex-col gap-1.5 text-sm" aria-label={label}>
      {counts.map(([name, count]) => (
        <li key={name} className="grid grid-cols-[minmax(6rem,10rem)_1fr_auto] items-center gap-2">
          <span className="truncate">{name}</span>
          <span className="h-3 rounded-sm bg-muted"><span className="block h-3 rounded-sm bg-primary" style={{ width: `${(count / peak) * 100}%` }} /></span>
          <span className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{count} · {Math.round((count / total) * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}

/** Wins, draws and losses as one labelled bar with the win rate. */
export function WinLoss({ wins, losses, draws = 0, label }: { wins: number; losses: number; draws?: number; label: string }) {
  const total = wins + losses + draws;
  if (!total) return <p className="py-6 text-center text-sm text-muted-foreground">No results yet.</p>;
  const part = (value: number) => `${(value / total) * 100}%`;
  return (
    <div className="flex flex-col gap-2" role="img" aria-label={`${label}: ${wins} wins, ${losses} losses${draws ? `, ${draws} draws` : ''}`}>
      <div className="flex items-baseline gap-3">
        <span className="text-3xl font-semibold tabular-nums">{wins}–{losses}{draws ? `–${draws}` : ''}</span>
        <span className="text-sm text-muted-foreground">{Math.round((wins / total) * 100)}% won</span>
      </div>
      <div className="flex h-3 overflow-hidden rounded-sm bg-muted">
        <span className="h-full bg-success" style={{ width: part(wins) }} title={`${wins} wins`} />
        {draws > 0 && <span className="h-full bg-muted-foreground/50" style={{ width: part(draws) }} title={`${draws} draws`} />}
        <span className="h-full bg-destructive/80" style={{ width: part(losses) }} title={`${losses} losses`} />
      </div>
      <div className="flex justify-between text-xxs text-muted-foreground"><span>Wins</span><span>Losses</span></div>
    </div>
  );
}

/** Personal records as big tiles. */
export function RecordBoard({ rows }: { rows: Array<{ group: string; formatted: string; date: string }> }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">No records yet.</p>;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {rows.map((row) => (
        <div key={row.group} className="rounded-md border border-border bg-muted/30 p-3">
          <p className="truncate text-xs text-muted-foreground">{row.group}</p>
          <p className="text-2xl font-semibold tabular-nums">{row.formatted}</p>
          <p className="text-xxs text-muted-foreground">set {row.date}</p>
        </div>
      ))}
    </div>
  );
}

/** Progress from a start to a ready date, for things that take time (fermentation). */
export function DayProgress({ start, end, today }: { start?: string; end?: string; today: string }) {
  if (!start || !end || end <= start) return null;
  const total = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
  const done = Math.max(0, Math.min(total, Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000)));
  const left = total - done;
  return (
    <div className="flex flex-col gap-1">
      <div className="h-2 overflow-hidden rounded-sm bg-muted" role="img" aria-label={`Day ${done} of ${total}`}><span className={cn('block h-2', left === 0 ? 'bg-success' : 'bg-primary')} style={{ width: `${(done / total) * 100}%` }} /></div>
      <p className="text-xxs text-muted-foreground">Day {done} of {total} · {left === 0 ? 'ready' : `ready in ${left} day${left === 1 ? '' : 's'}`}</p>
    </div>
  );
}

/** Latest vs. best per group, regressions first. */
export function RegressionList({ rows, threshold }: { rows: RegressionRow[]; threshold: number }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">Log the same kernel twice to compare runs.</p>;
  return (
    <ul className="flex flex-col divide-y divide-border text-sm">
      {rows.map((row) => (
        <li key={row.group} className="flex flex-wrap items-center gap-2 py-1.5">
          <span className={cn('inline-block w-20 shrink-0 rounded-sm px-1.5 py-0.5 text-center text-xxs font-medium', row.regressed ? 'bg-destructive/15 text-destructive' : 'bg-success/15 text-success')}>{row.regressed ? 'Slower' : 'OK'}</span>
          <span className="min-w-0 flex-1 truncate">{row.group}</span>
          <span className="tabular-nums text-muted-foreground">{formatValue(row.latest)} vs best {formatValue(row.best)}</span>
          <span className={cn('w-16 text-right tabular-nums', row.regressed && 'font-medium text-destructive')}>{row.change > 0 ? '+' : ''}{row.change}%</span>
          <span className="w-full text-xxs text-muted-foreground">{row.date}{row.commit ? ` · ${row.commit}` : ''}{row.regressed ? ` · more than ${threshold}% worse than the best run` : ''}</span>
        </li>
      ))}
    </ul>
  );
}
