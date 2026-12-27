import { useEffect, useState } from 'react';
import { FileText, Loader2, Plus } from 'lucide-react';
import { Button, Textarea } from '@/ui';
import type { NotePanelProps } from './plugins/types';
import { attachments, attachmentBlob, type AttachmentInfo } from './workspaceTools/attachments';
import { extractDocument } from './documentExtraction';
import { notesApi } from './workspaceApi';
import { reloadWorkspace } from '../../services/address';

export function AttachmentTextPanel(props: NotePanelProps) {
  return <AttachmentTextSurface key={props.note.id} {...props} />;
}

function AttachmentTextSurface({ note }: NotePanelProps) {
  const [files, setFiles] = useState<AttachmentInfo[]>([]);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ file: AttachmentInfo; text: string; checksum: string }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setPreview(undefined);
    setError('');
    setFiles([]);
    void attachments(note.id)
      .then((items) => {
        if (active) setFiles(items);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [note.id]);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const extractable = files.filter((file) =>
    /^(text\/|message\/rfc822|application\/pdf|image\/(png|jpeg|webp))/.test(file.contentType),
  );

  return (
    <div className="space-y-3 text-xs">
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-destructive">
          {error}
        </p>
      )}

      {extractable.length === 0 && !error && (
        <div className="rounded-xl border border-border/70 bg-surface/40 p-3 text-muted-foreground">
          <p className="font-medium text-foreground">No extractable attachments</p>
          <p className="mt-1 leading-relaxed">
            Attach a PDF, image, or text document to this note to extract searchable text into its body.
          </p>
        </div>
      )}

      {extractable.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-border/70 bg-surface/40 p-2.5">
          <p className="px-0.5 text-xxs font-medium text-muted-foreground">Extract text from attachment</p>
          {extractable.map((file) => (
            <Button
              key={file.id}
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              className="h-8 w-full justify-start gap-2 text-xs"
              onClick={() =>
                void run(async () => {
                  const extracted = await extractDocument(await attachmentBlob(file), file.originalFilename);
                  setPreview({ file, ...extracted });
                })
              }
            >
              {busy ? <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" /> : <FileText className="size-3.5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{file.originalFilename}</span>
            </Button>
          ))}
        </div>
      )}

      {preview && (
        <div className="space-y-2 rounded-xl border border-border/70 bg-surface/60 p-3">
          <label className="block space-y-1.5">
            <span className="text-xxs font-medium text-muted-foreground">Review extracted text</span>
            <Textarea
              aria-label="Extracted attachment text"
              rows={8}
              value={preview.text}
              onChange={(event) => setPreview({ ...preview, text: event.target.value })}
              className="text-xs"
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={busy}
            className="h-8 w-full justify-center gap-1.5 text-xs"
            onClick={() =>
              void run(async () => {
                const current = await notesApi.get(note.id);
                if (current.version !== note.version) throw new Error('The note changed. Reopen it before adding extracted text.');
                const marker = `<!-- modulo-attachment:${preview.file.id}:${preview.checksum} -->`;
                const body = current.markdownContent ?? current.content;
                if (!body.includes(marker)) {
                  const content = `${body}\n\n${marker}\n\n## ${preview.file.originalFilename.replace(/[\r\n]/g, ' ')}\n\n${preview.text}`;
                  await notesApi.update(note.id, {
                    title: current.title,
                    content,
                    markdownContent: content,
                    version: current.version,
                    tagNames: current.tags?.map((tag) => tag.name),
                    expectedLocal: { title: current.title, content: current.content, markdownContent: current.markdownContent },
                  });
                }
                reloadWorkspace();
              })
            }
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Append text to note
          </Button>
          <p className="text-xxs text-muted-foreground">The original attachment stays intact.</p>
        </div>
      )}
    </div>
  );
}
