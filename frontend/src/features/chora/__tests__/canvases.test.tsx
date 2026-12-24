import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditCallGraph } from '../callGraph';
import { linkGraph, placesGraph, steady } from '../linkGraph';
import { cashTimeline } from '../timelines';
import { ViewSwitch } from '../ViewSwitch';
import { citationGraph, sectionsOf } from '../../workspace/dossiers/passages';

afterEach(() => vi.restoreAllMocks());
const node = (id: string, group?: string) => ({ id, name: id.toUpperCase(), group });

describe('graphs as columns', () => {
  it('leaves out links that lead nowhere, to themselves or twice', () => {
    const graph = linkGraph([node('a'), node('b'), node('c'), node('a')], [['a', 'b'], ['b', 'a'], ['a', 'a'], ['a', 'gone'], ['c', 'a']]);
    expect(graph.ids).toEqual(['a', 'b', 'c']);
    expect([...graph.edges]).toEqual([0, 1, 2, 0]);
    expect([...graph.sizes]).toEqual([3, 2, 2]);
    expect(graph.clusters).toBeUndefined();
  });
  it('keeps the links when only a name changed, so that nothing is arranged anew', () => {
    const first = linkGraph([node('a'), node('b')], [['a', 'b']]);
    expect(steady(first, linkGraph([node('a'), node('b')], [['a', 'b']]))).toBe(first);
    const renamed = steady(first, linkGraph([{ id: 'a', name: 'New' }, node('b')], [['a', 'b']]));
    expect(renamed.edges).toBe(first.edges);
    expect(renamed.names[0]).toBe('New');
    expect(steady(first, linkGraph([node('a'), node('b')], [])).edges).not.toBe(first.edges);
  });
  it('hangs bins into shelves and shelves into rooms', () => {
    const { graph, around } = placesGraph([{ id: '1', name: 'Drill', path: ['Cellar', 'Shelf 2'] }, { id: '2', name: 'Saw', path: ['Cellar'] }, { id: '3', name: 'Lamp', path: [undefined, ' '] }]);
    expect(graph.names).toEqual(['Cellar', 'Shelf 2', 'Drill', 'Saw', 'No place given', 'Lamp']);
    expect(around(['1'])).toEqual(['1', 'place:Cellar / Shelf 2', 'place:Cellar']);
    expect(graph.edges.length / 2).toBe(4);
  });
  it('reads the call graph of audit-core', () => {
    const graph = auditCallGraph({ callGraph: {
      entryPoints: [{ function: 'deposit', contract: 'Vault' }], sinks: [{ function: 'Token.transfer', contract: 'Token' }],
      externalCalls: [{ fromFunction: 'Vault.deposit', toFunction: 'Token.transfer' }], cycles: [{ nodes: ['A.x', 'B.y', 'C.z'] }],
      crossContractChains: [{ path: ['Vault.deposit', 'A.x'] }], reachability: [{ entryPoint: 'Vault.deposit', reachable: ['B.y', 4] }], fanMetrics: [{ function: 'Lone.f' }],
    } });
    expect(graph.ids).toEqual(['Vault.deposit', 'Token.transfer', 'A.x', 'B.y', 'C.z', 'Lone.f']);
    expect(graph.edges.length / 2).toBe(6);
    expect(graph.groups?.[graph.clusters![0]]).toBe('Entry points');
    expect(auditCallGraph(undefined).ids).toEqual([]);
  });
  it('links the statements of a report with the sources they cite', () => {
    const report = { report: { content: { sections: [{ title: 'Result', assertions: [{ id: 'a1', text: 'It holds.', citations: ['s1'] }] }], bibliography: [{ id: 's1', text: 'A paper' }] } } };
    const graph = citationGraph(sectionsOf('noesis-report-export-v1', report))!;
    expect(graph.ids).toEqual(['a1', 'source-s1']);
    expect([...graph.edges]).toEqual([0, 1]);
    expect(citationGraph(sectionsOf('metron.wap-receipt-v1', { status: 'ok' }))).toBeUndefined();
  });
});

describe('payments on a timeline', () => {
  it('has a position for each day and knows which payment is on it', () => {
    const cash = cashTimeline([{ id: 'b', date: '2026-03-30', amount: -20, lane: 'Food', label: 'Shop' }, { id: 'a', date: '2026-03-28', amount: 100, lane: 'Pay', label: 'Work' }, { id: 'bad', date: 'soon', amount: 1, lane: 'Pay', label: '' }], 'EUR')!;
    expect(cash.timeline.length).toBe(3);
    expect([...cash.timeline.series[0].values as Float64Array]).toEqual([100, 100, 80]);
    expect([cash.dayOf('b'), cash.at(2), cash.at(1), cash.timeline.where(2)]).toEqual([2, 'b', undefined, '2026-03-30']);
    expect(cashTimeline([], 'EUR')).toBeUndefined();
  });
});

describe('the switch', () => {
  const webgl = (there: boolean) => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue((there ? { getExtension: () => null } : null) as never);
  it('makes the canvas with the first look and keeps both afterwards', () => {
    webgl(true);
    const made = vi.fn();
    const Picture = () => { made(); return <p>picture</p>; };
    render(<ViewSwitch label="Notes" list={<input aria-label="search" />} canvas={() => <Picture />} />);
    expect(made).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('search'), { target: { value: 'kept' } });
    fireEvent.click(screen.getByRole('button', { name: 'Canvas' }));
    expect(screen.getByText('picture')).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(screen.getByRole('textbox')).toHaveValue('kept');
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByText('picture')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('stays with the list and says why without WebGL2', () => {
    webgl(false);
    render(<ViewSwitch label="Notes" start="canvas" list={<p>list</p>} canvas={() => <p>picture</p>} />);
    expect(screen.getByRole('status')).toHaveTextContent('this browser has no WebGL2');
    fireEvent.click(screen.getByRole('button', { name: 'Canvas' }));
    expect(screen.getByText('list')).toBeVisible();
    expect(screen.queryByText('picture')).toBeNull();
  });
});
