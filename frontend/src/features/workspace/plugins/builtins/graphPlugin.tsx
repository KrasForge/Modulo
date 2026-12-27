/* eslint-disable react-refresh/only-export-components -- lazy plugin module exports a descriptor beside its private React surface */
// Knowledge Graph — contributes the dedicated interactive force-directed graph view under Knowledge -> Notes.
import { Waypoints } from 'lucide-react';
import { GraphView } from '../../GraphView';
import type { PluginModule, WorkspaceViewProps } from '../types';

function GraphSurface(p: WorkspaceViewProps) {
  return (
    <GraphView
      notes={p.data.notes}
      links={p.graphLinks}
      selectedId={p.selectedId}
      onSelectNode={p.setSelectedId}
      onOpenNote={p.onOpenNote}
    />
  );
}

const graphPlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'graph', label: 'Graph', icon: Waypoints, order: 15, mode: 'knowledge-tools', section: 'Notes', component: GraphSurface });
  },
};

export default graphPlugin;
