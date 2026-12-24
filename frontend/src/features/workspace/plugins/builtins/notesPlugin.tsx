import { AttachmentTextPanel } from '../../AttachmentTextPanel';
import { RecordBacklinksPanel } from '../../RecordBacklinksPanel';
/* eslint-disable react-refresh/only-export-components -- lazy plugin module exports a descriptor beside its private React surface */
// Markdown Notes — contributes the primary notes view. Lazy-loaded, so the
// (large) NotesView tree only enters the bundle once this plugin is installed.
import { BadgeCheck, FileText } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { readRange } from '../../drills/passage';
import { AffectedNotesPanel } from '../../evidence/AffectedNotesPanel';
import { EvidenceCard } from '../../evidence/EvidenceCard';
import { NotesView } from '../../NotesView';
import { NOTES_NODES } from '../../../blueprint/nodeCatalog';
import { GRAPH_PLUGIN_ID } from '../../plugins';
import { usePlugins } from '../pluginsContext';
import type { PluginModule, WorkspaceViewProps } from '../types';

function NotesSurface(p: WorkspaceViewProps) {
  const [query] = useSearchParams();
  const withGraph = usePlugins().isEnabled(GRAPH_PLUGIN_ID);
  const wanted = query.get('show');
  return (
    <NotesView
      data={p.data}
      selectedId={p.selectedId}
      onSelect={p.onOpenNote}
      editMode={p.editMode}
      onToggleEdit={p.setEditMode}
      searchQuery={p.searchQuery}
      onSearch={p.setSearchQuery}
      onNewNote={p.onNewNote}
      passage={query.get('note') === String(p.selectedId) ? readRange(query.get('passage')) ?? undefined : undefined}
      graphLinks={withGraph ? p.graphLinks : undefined}
      onPick={p.setSelectedId}
      start={wanted === 'canvas' || wanted === 'split' ? wanted : 'list'}
      onClearSelection={() => p.setSelectedId(null)}
      notePanels={p.contributions.notePanels}
      noteFences={p.contributions.noteFences}
      editorActions={p.contributions.editorActions}
    />
  );
}

const notesPlugin: PluginModule = {
  activate(ctx) {
    ctx.addNotePanel({ id: 'attachment-text', title: 'Document text', order: 22, component: AttachmentTextPanel });
    ctx.addNotePanel({ id: 'record-backlinks', title: 'Referenced by', order: 21, component: RecordBacklinksPanel });
    ctx.addNotePanel({ id: 'evidence-changed', title: 'Evidence changed', order: 1, component: AffectedNotesPanel, standalone: true });
    ctx.addNoteFence({ language: 'noesis-evidence', component: EvidenceCard });
    ctx.addEditorAction({
      id: 'insert-evidence', label: 'Insert evidence', icon: BadgeCheck,
      run: (c) => c.insertAtCursor('\n\n```noesis-evidence\nclaim: \n```\n\n'),
    });
    ctx.addView({ id: 'notes', label: 'Notes', icon: FileText, order: 10, mode: 'knowledge-tools', section: 'Notes', component: NotesSurface });
    // Contribute the note-related blueprint nodes to the editor palette.
    for (const node of NOTES_NODES) ctx.addBlueprintNode(node);
  },
};

export default notesPlugin;
