import { authenticatedRequest } from '../../../services/authenticatedRequest';
import { printDocument, saveFile } from '../../../services/printDocument';

async function get(path: string): Promise<Response> {
  const answer = await authenticatedRequest(path);
  if (!answer.ok) throw new Error(`The export failed (${answer.status}).`);
  return answer;
}

async function download(path: string, fallback: string): Promise<void> {
  const answer = await get(path);
  if (answer.status === 204) throw new Error('There is nothing to export.');
  saveFile(/filename="([^"]+)"/.exec(answer.headers.get('Content-Disposition') ?? '')?.[1] ?? fallback, await answer.blob());
}

export const exportApi = {
  markdownUrl(noteId: number, resolveLinks = false) {
    return `/api/notes/${noteId}/export/markdown?resolveLinks=${resolveLinks}`;
  },

  htmlUrl(noteId: number, resolveLinks = false) {
    return `/api/notes/${noteId}/export/html?resolveLinks=${resolveLinks}`;
  },

  zipUrl(ids?: number[], resolveLinks = false) {
    const params = new URLSearchParams();
    if (ids?.length) ids.forEach(id => params.append('ids', String(id)));
    params.set('resolveLinks', String(resolveLinks));
    return `/api/notes/export/zip?${params}`;
  },

  downloadMarkdown: (noteId: number, resolveLinks = false) => download(exportApi.markdownUrl(noteId, resolveLinks), `note-${noteId}.md`),

  async openHtmlForPrint(noteId: number, resolveLinks = false): Promise<void> {
    await printDocument(await (await get(exportApi.htmlUrl(noteId, resolveLinks))).text());
  },

  downloadZip: (ids?: number[], resolveLinks = false) => download(exportApi.zipUrl(ids, resolveLinks), 'notes-export.zip'),
};
