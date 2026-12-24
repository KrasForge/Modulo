/* eslint-disable react-refresh/only-export-components -- a page, not a module */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChoraCanvas } from '../../src/features/chora/ChoraCanvas';
import { ModelWorkbench, Recordings } from '../../src/features/chora/SimulationsView';
import CashCanvas from '../../src/features/chora/CashCanvas';
import EventsCanvas from '../../src/features/chora/EventsCanvas';
import PlacesCanvas from '../../src/features/chora/PlacesCanvas';
import { ViewSwitch } from '../../src/features/chora/ViewSwitch';
import { SimulationCardItem } from '../../src/features/approvals/SimulationCardItem';
import type { StoredCard } from '../../src/features/approvals/simulationCards';
import { EMPTY } from '../../src/features/chora/sketch';
import '../../src/styles/index.css';
import failure from './simulation-card.json'; // made by a /sim-system mission of Techne

const N = 400;
function Graph() {
  const graph = useMemo(() => {
    const positions = new Float32Array(2 * N);
    const clusters = new Uint32Array(N);
    const edges = new Uint32Array(2 * (N - 1));
    for (let i = 0; i < N; i += 1) {
      positions.set([Math.cos(i) * Math.sqrt(i), Math.sin(i) * Math.sqrt(i)], 2 * i);
      clusters[i] = i % 4;
      if (i) edges.set([i, i >> 1], 2 * (i - 1));
    }
    return { positions, clusters, edges, sizes: Float32Array.from({ length: N }, (_, i) => 1 + (i % 7)) };
  }, []);
  return <ChoraCanvas label="Links" source={{ kind: 'graph', graph }} />;
}
function Field() {
  const values = useMemo(() => Float32Array.from({ length: 1200 }, (_, i) => Math.hypot((i % 40) - 20, Math.floor(i / 40) - 15)), []);
  return <ChoraCanvas label="Heat" source={{ kind: 'field', size: [40, 30], values }} />;
}
function Model() {
  const [saved, setSaved] = useState<Parameters<typeof ModelWorkbench>[0]['saved']>({ sketch: EMPTY, model: null });
  return <ModelWorkbench saved={saved} onSave={setSaved} />;
}
const PAYMENTS = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, date: `2026-03-${String(i + 1).padStart(2, '0')}`, amount: i % 3 ? -10 : 40, lane: i % 3 ? 'Food' : 'Pay', label: `Payment ${i}` }));
const EVENTS = ['process.created', 'process.started', 'effect.failed'].map((type, i) => ({ cursor: 10 + i, event: { process_id: 'p-1', type, timestamp: `2026-03-01T10:00:0${i}Z` } }));
const THINGS = [{ id: '1', name: 'Drill', path: ['Cellar', 'Shelf 2'] }, { id: '2', name: 'Saw', path: ['Cellar'] }, { id: '3', name: 'Lamp', path: ['Attic'] }];
/** The canvases of the hubs beside a list, with one selection for both. */
function Hubs() {
  const [payment, setPayment] = useState<string | null>(null);
  const [event, setEvent] = useState<number | null>(null);
  const [thing, setThing] = useState<string | null>(null);
  const list = (label: string, ids: (string | number)[], chosen: unknown, choose: (id: never) => void) => <ul aria-label={label}>{ids.map((id) => <li key={id} aria-current={id === chosen ? 'true' : undefined}><button type="button" className="min-h-9" onClick={() => choose(id as never)}>{label} {id}</button></li>)}</ul>;
  return <>
    <ViewSwitch label="Payments" list={list('Payment', PAYMENTS.map((one) => one.id), payment, setPayment)} canvas={() => <CashCanvas payments={PAYMENTS} unit="EUR" selected={payment} onSelect={setPayment} />} />
    <ViewSwitch label="Events" list={list('Event', EVENTS.map((one) => one.cursor), event, setEvent)} canvas={() => <EventsCanvas entries={EVENTS} selected={event} onSelect={setEvent} />} />
    <ViewSwitch label="Things" list={list('Thing', THINGS.map((one) => one.id), thing, setThing)} canvas={() => <PlacesCanvas things={THINGS} shown={['1', '2']} selected={thing} onSelect={setThing} onOpen={() => undefined} />} />
  </>;
}
function Card() {
  const review: StoredCard = { key: 'simulation-1', artifactSha256: 'a'.repeat(64), value: failure as StoredCard['value'] };
  return <ul><SimulationCardItem review={review} onDecided={() => undefined} /></ul>;
}
const parts: Record<string, JSX.Element> = { graph: <Graph />, field: <Field />, model: <Model />, recordings: <Recordings />, hubs: <Hubs />, card: <Card /> };
createRoot(document.getElementById('root')!).render(<><h1 className="sr-only">Fixture</h1>{parts[new URLSearchParams(window.location.search).get('part') ?? 'graph']}</>);
