import { describe, expect, it } from 'vitest';
import { DOCUMENTED_HOBBY_STACK, HOBBY_STACKS } from '../hobbies';
import {
  HOBBY_KITS,
  STACK_SECTION_IDS,
  computeMetric,
  computeRecords,
  computeRegressions,
  emptyKitData,
  entrySummary,
  estimatedOneRepMax,
  formatSeconds,
  hobbyKit,
  parseDuration,
  parseKitData,
  rankLabel,
  rankValue,
  streak,
  type KitData,
  type KitEntry,
} from '../hobbyKits';

const entry = (date: string, values: Record<string, string>, minutes?: number): KitEntry => ({ id: `${date}-${Math.random()}`, date, values, minutes });

describe('hobby kit catalogue', () => {
  it('has exactly one kit for every documented hobby lane', () => {
    expect(HOBBY_KITS).toHaveLength(DOCUMENTED_HOBBY_STACK.length);
    expect(new Set(HOBBY_KITS.map((kit) => kit.laneTitle))).toEqual(new Set(DOCUMENTED_HOBBY_STACK.map((lane) => lane.title)));
    for (const kit of HOBBY_KITS) {
      expect(DOCUMENTED_HOBBY_STACK.find((lane) => lane.title === kit.laneTitle)?.stack, kit.id).toBe(kit.stack);
    }
  });

  it('uses unique ids, valid sections and consistent configuration', () => {
    expect(new Set(HOBBY_KITS.map((kit) => kit.id)).size).toBe(HOBBY_KITS.length);
    expect(Object.keys(STACK_SECTION_IDS).sort()).toEqual([...HOBBY_STACKS].sort());
    for (const kit of HOBBY_KITS) {
      expect(kit.id.startsWith('hobby-'), kit.id).toBe(true);
      const collections = new Set((kit.collections ?? []).map((collection) => collection.key));
      for (const metric of kit.metrics) if (metric.kind === 'items') expect(collections.has(metric.collection), `${kit.id}: ${metric.label}`).toBe(true);
      for (const collection of kit.collections ?? []) {
        expect(collection.fields.some((field) => field.key === collection.titleField), `${kit.id}/${collection.key}`).toBe(true);
        if (collection.statusField) expect(collection.fields.find((field) => field.key === collection.statusField)?.type, `${kit.id}/${collection.key}`).toBe('select');
      }
      // Links to other hobby kits must point at real kits.
      for (const link of kit.links ?? []) if (link.view.startsWith('hobby-')) expect(hobbyKit(link.view), `${kit.id} → ${link.view}`).toBeDefined();
    }
  });
});

describe('kit presentation', () => {
  it('gives every hobby its own visuals with valid references', () => {
    const DERIVED = new Set(['e1rm', 'fiveRm', 'pace', 'pace10k', 'pace21k']);
    for (const kit of HOBBY_KITS) {
      const presentation = kit.presentation;
      expect(presentation, kit.id).toBeDefined();
      expect(presentation!.widgets.length + Object.keys(presentation!.displays ?? {}).length, kit.id).toBeGreaterThan(0);
      for (const [key, display] of Object.entries(presentation!.displays ?? {})) {
        const collection = kit.collections?.find((item) => item.key === key);
        expect(collection, `${kit.id}/${key}`).toBeDefined();
        if (display === 'board') expect(collection!.statusField, `${kit.id}/${key}`).toBeDefined();
        if (display === 'batches') expect(presentation!.batchDates, kit.id).toBeDefined();
      }
      for (const widget of presentation!.widgets) {
        if (widget.kind === 'records') expect(kit.records?.[widget.record], kit.id).toBeDefined();
        if (widget.kind === 'trend' || widget.kind === 'tally' || widget.kind === 'winLoss') {
          expect(kit.log.fields.some((field) => field.key === widget.field) || DERIVED.has(widget.field), `${kit.id}: ${widget.field}`).toBe(true);
        }
      }
    }
    // Different hobbies should not all look alike: at least five distinct layouts.
    const signatures = new Set(HOBBY_KITS.map((kit) => [kit.presentation!.collectionFirst ? 'list-first' : 'visual-first', ...kit.presentation!.widgets.map((widget) => widget.kind), ...Object.values(kit.presentation!.displays ?? {})].join('/')));
    expect(signatures.size).toBeGreaterThanOrEqual(15);
  });

  it('converts Go ranks to a scale and back', () => {
    expect(rankValue('18k')).toBe(-18);
    expect(rankValue('2d')).toBe(2);
    expect(rankValue('strong')).toBeUndefined();
    expect(rankLabel(-12)).toBe('12k');
    expect(rankLabel(3)).toBe('3d');
  });
});

describe('kit calculations', () => {
  it('parses and formats durations', () => {
    expect(parseDuration('45:00')).toBe(2700);
    expect(parseDuration('1:35:10')).toBe(5710);
    expect(parseDuration('30')).toBe(1800);
    expect(parseDuration('abc')).toBeUndefined();
    expect(formatSeconds(270)).toBe('4:30');
    expect(formatSeconds(5710)).toBe('1:35:10');
  });

  it('tracks lifting records with estimated 1RM and 5RM per lift', () => {
    const kit = hobbyKit('hobby-weightlifting')!;
    const data: KitData = { ...emptyKitData(), entries: [
      entry('2026-11-01', { lift: 'Trap bar deadlift', weight: '130', reps: '5', sets: '3' }),
      entry('2026-11-10', { lift: 'Trap bar deadlift', weight: '140', reps: '3', sets: '1' }),
      entry('2026-11-12', { lift: 'Leg press', weight: '220', reps: '5', sets: '3' }),
    ] };
    expect(estimatedOneRepMax(130, 5)).toBe(151.7);
    const fiveRm = computeRecords(kit, data, kit.records![0]);
    expect(fiveRm.map((row) => [row.group, row.formatted, row.date])).toEqual([['Leg press', '220 kg', '2026-11-12'], ['Trap bar deadlift', '130 kg', '2026-11-01']]);
    const e1rm = computeRecords(kit, data, kit.records![1]);
    expect(e1rm.find((row) => row.group === 'Trap bar deadlift')?.formatted).toBe('154 kg');
    expect(computeMetric(kit, data, kit.metrics[2], '2026-11-13')).toEqual({ label: 'Sets this week', value: '4' });
    expect(entrySummary(kit, data.entries[0])).toBe('Trap bar deadlift · 130 kg · 5 · 3 · e1RM 151.7 kg');
  });

  it('computes running pace, distance totals and personal bests', () => {
    const kit = hobbyKit('hobby-running')!;
    const data: KitData = { ...emptyKitData(), entries: [
      entry('2026-11-20', { type: 'Tempo', distance: '10', time: '45:00' }),
      entry('2026-11-22', { type: 'Long', distance: '21.1', time: '1:39:00' }),
      entry('2026-11-23', { type: 'Easy', distance: '6', time: '33:00' }),
    ] };
    const byLabel = Object.fromEntries(kit.metrics.map((metric) => { const result = computeMetric(kit, data, metric, '2026-11-24'); return [result.label, result.value]; }));
    expect(byLabel['Kilometres this month']).toBe('37.1 km');
    // 2026-11-24 is a Tuesday: Monday's easy run is in this week.
    expect(byLabel['Kilometres this week']).toBe('6 km');
    expect(byLabel['Best pace over 10k+']).toBe('4:30 /km');
    expect(byLabel['Longest run']).toBe('21.1 km');
    expect(computeRecords(kit, data, kit.records![0]).map((row) => [row.group, row.formatted])).toEqual([['Easy', '5:30 /km'], ['Long', '4:42 /km'], ['Tempo', '4:30 /km']]);
  });

  it('counts streaks, tallies, latest values and list items', () => {
    const kit = hobbyKit('hobby-go')!;
    const data: KitData = {
      entries: [
        entry('2026-11-22', { kind: 'Game', result: 'Win', rank: '20k' }),
        entry('2026-11-23', { kind: 'Game', result: 'Loss', rank: '19k' }),
        entry('2026-11-24', { kind: 'Tsumego', problems: '12' }),
        entry('2026-11-10', { kind: 'Game', result: 'Win' }),
      ],
      items: [], version: 1,
    };
    const results = Object.fromEntries(kit.metrics.map((metric) => { const result = computeMetric(kit, data, metric, '2026-11-24'); return [result.label, result.value]; }));
    expect(results['Daily streak']).toBe('3 days');
    expect(results.Results).toBe('Win 2 · Loss 1');
    expect(results.Rank).toBe('19k');
    expect(results['Tsumego this month']).toBe('12');
    expect(streak(data.entries, 'day', '2026-11-25')).toBe(3);
    expect(streak(data.entries, 'day', '2026-11-26')).toBe(0);

    const film = hobbyKit('hobby-film-photography')!;
    const rolls: KitData = { ...emptyKitData(), items: [
      { id: 'a', collection: 'rolls', values: { name: 'Roll 1', status: 'Scanned' }, createdAt: '' },
      { id: 'b', collection: 'rolls', values: { name: 'Roll 2', status: 'Shot' }, createdAt: '' },
    ] };
    expect(computeMetric(film, rolls, film.metrics[2], '2026-11-24').value).toBe('1');
    expect(computeMetric(film, rolls, film.metrics[3], '2026-11-24').value).toBe('1');
  });

  it('flags DSP kernels that got slower than their best run', () => {
    const kit = hobbyKit('hobby-audio-dsp')!;
    const data: KitData = { ...emptyKitData(), entries: [
      entry('2026-11-01', { kernel: 'biquad x8', cycles: '1200', blockSize: '48', commit: 'a1' }),
      entry('2026-11-05', { kernel: 'biquad x8', cycles: '1000', blockSize: '48', commit: 'b2' }),
      entry('2026-11-09', { kernel: 'biquad x8', cycles: '1080', blockSize: '48', commit: 'c3' }),
      entry('2026-11-02', { kernel: 'fdtd step', cycles: '9000', blockSize: '64' }),
      entry('2026-11-08', { kernel: 'fdtd step', cycles: '8700', blockSize: '64' }),
      entry('2026-11-08', { kernel: 'reverb', cycles: '400' }),
    ] };
    const spec = kit.presentation!.widgets.find((widget) => widget.kind === 'regression') as Parameters<typeof computeRegressions>[2];
    expect(computeRegressions(kit, data, spec)).toEqual([
      { group: 'biquad x8', latest: 1080, best: 1000, change: 8, regressed: true, date: '2026-11-09', commit: 'c3' },
      { group: 'fdtd step', latest: 8700, best: 9000, change: -3.3, regressed: false, date: '2026-11-08', commit: undefined },
    ]);
    const best = computeMetric(kit, data, kit.metrics[1], '2026-11-24');
    expect(best).toEqual({ label: 'Fewest cycles per sample', value: '20.8' });
  });

  it('parses stored data safely', () => {
    expect(parseKitData('junk')).toEqual(emptyKitData());
    const parsed = parseKitData({ entries: [{ id: 'e', date: '2026-11-24', minutes: '45', values: { a: 'x', b: '', c: 3 } }, { id: 'bad', date: 'today' }], items: [{ id: 'i', collection: 'rolls', values: { name: 'R' } }] });
    expect(parsed.entries).toEqual([{ id: 'e', date: '2026-11-24', minutes: 45, values: { a: 'x' }, notes: undefined, sessionId: undefined }]);
    expect(parsed.items[0]).toMatchObject({ collection: 'rolls', values: { name: 'R' } });
  });
});
