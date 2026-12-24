import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { PluginStateClient, StateJson } from '../../../services/pluginStateClient';
import { extractDocument } from '../documentExtraction';
import { createEmptyPara, parsePara } from '../para';
import { PARA_WORKSPACE_KEY, PARA_WORKSPACE_SCHEMA } from '../useParaStore';
import { uploadForm } from '../workspaceTools/attachments';
import { CaptureRefused, type CaptureSteps } from './captureQueue';

/** What a second attempt cannot change: the request itself is wrong, too large or not allowed. */
const REFUSED = new Set([400, 403, 404, 409, 413, 415, 422]);

async function post(path: string, key: string, body: BodyInit, type?: string): Promise<Response> {
  const response = await authenticatedRequest(path, { method: 'POST', body, headers: { 'Idempotency-Key': key, ...(type ? { 'Content-Type': type } : {}) } });
  if (response.ok) return response;
  const { message } = await response.json().catch(() => ({})) as { message?: string };
  if (REFUSED.has(response.status)) throw new CaptureRefused(message || `The server refused it (${response.status}).`);
  throw new Error(`The server answered ${response.status}.`);
}

const readable = (type: string) => type.startsWith('image/') || type === 'application/pdf';

/** `para` opens the record of the inbox. */
export const captureSteps = (para: () => Promise<PluginStateClient>): CaptureSteps => ({
  async createNote(capture, file) {
    // The text of a photo makes it searchable and finds the payment of a receipt.
    const read = readable(file.type) ? await extractDocument(file, file.name).then((found) => found.text.trim()).catch(() => '') : '';
    const response = await post('/api/notes', capture.id, JSON.stringify({ title: capture.title, content: [capture.text, read].filter(Boolean).join('\n\n') }), 'application/json');
    return ((await response.json()) as { id: number }).id;
  },
  async upload(capture, file) {
    await post('/api/attachments/upload', capture.id, uploadForm(capture.noteId, file));
  },
  async deliver({ id, title, kind, capturedAt, noteId }) {
    const client = await para();
    const record = client.get(PARA_WORKSPACE_KEY);
    const data = parsePara(record && !record.deleted ? record.value : createEmptyPara());
    if (data.inbox.some((item) => item.id === id)) return;
    const next = { ...data, inbox: [{ id, title, kind, capturedAt, sourceId: `note:${noteId}` }, ...data.inbox] };
    await client.set(PARA_WORKSPACE_KEY, JSON.parse(JSON.stringify(next)) as StateJson, PARA_WORKSPACE_SCHEMA, 1);
  },
});
