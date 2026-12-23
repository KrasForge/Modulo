import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { WorkspaceKind } from '../plugins/modes';

export interface KitField { key: string; title: string; type: string; options?: string[] | null }
export interface NoteSchema { name: string; title: string; fields: KitField[] }
/** `kit_api = "v1"`: names and plain text, nothing that runs. */
export interface Kit {
  name: string; version: string; title: string; description: string;
  workspace_kind: WorkspaceKind; default_view: string; plugins: string[]; areas: string[]; missions: string[];
  inbox_queue: 'triage' | 'gates'; folders: string[]; note_schemas: NoteSchema[];
}
export interface FolderNote { noteId: number; version: number; values: Record<string, unknown> }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await authenticatedRequest(path, body === undefined ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => null) as { error?: string } | null;
  if (response.ok && answer) return answer as T;
  const [code, detail] = (answer?.error ?? '').split(':');
  throw new Error(code === 'PropertyDefinedDifferently' ? `There is already a note property “${detail}” of another type. Rename or remove it first.` : `The server refused (${code || response.status}).`);
}

const eq = (key: string, value: string) => ({ key, operator: 'eq', value });

export const kitsApi = {
  list: () => call<Kit[]>('/api/kits'),
  create: (kit: string, name: string) => call<{ id: string; name: string; kit: Kit }>(`/api/kits/${encodeURIComponent(kit)}/workspaces`, { name }),
  /** The notes of a workspace, at most 100. */
  notes: (workspace: string) => call<FolderNote[]>('/api/note-properties/query', { filters: [eq('workspace', workspace)], after: 0, limit: 100 }),
  file: (note: { id: number; version: number }, workspace: string, folder: string) => call('/api/note-properties/write',
    { changes: [{ noteId: note.id, version: note.version, set: { workspace, folder }, remove: [] }] }),
};
