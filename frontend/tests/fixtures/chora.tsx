/* eslint-disable react-refresh/only-export-components -- a page, not a module */
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChoraCanvas } from '../../src/features/chora/ChoraCanvas';
import { ModelWorkbench, Recordings } from '../../src/features/chora/SimulationsView';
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
function Card() {
  const review: StoredCard = { key: 'simulation-1', version: 1, schemaId: 'chora.simulation-card', schemaVersion: 1, value: failure as StoredCard['value'] };
  return <ul><SimulationCardItem review={review} onDecided={() => undefined} /></ul>;
}
const parts: Record<string, JSX.Element> = { graph: <Graph />, field: <Field />, model: <Model />, recordings: <Recordings />, card: <Card /> };
createRoot(document.getElementById('root')!).render(<><h1 className="sr-only">Fixture</h1>{parts[new URLSearchParams(window.location.search).get('part') ?? 'graph']}</>);
