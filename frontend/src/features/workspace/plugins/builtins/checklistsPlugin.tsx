// Audit methodology checklists (#362) — a note-details panel showing checkbox
// progress per section, plus editor actions inserting a methodology template
// per contract type. Progress is parsed from the note body; there is no extra
// storage. Depends on Markdown Notes.
import { ListChecks } from 'lucide-react';
import { Progress } from '@/ui';
import { CHECKLIST_TEMPLATES, parseChecklistProgress } from '../../checklists';
import type { NotePanelProps, PluginModule } from '../types';

function ChecklistPanel({ note }: NotePanelProps) {
  const progress = parseChecklistProgress(note.markdownContent ?? note.content ?? '');
  if (progress.total === 0) {
    return (
      <div className="rounded-xl border border-border/70 bg-surface/40 p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">No checklist items</p>
        <p className="mt-1 leading-relaxed">
          Add <code className="rounded bg-surface-2 px-1 py-0.5 font-mono">- [ ] item</code> or insert a checklist template from the editor <span className="font-medium text-foreground">Insert</span> menu.
        </p>
      </div>
    );
  }
  const pct = Math.round((progress.done / progress.total) * 100);
  return (
    <div className="space-y-3 rounded-xl border border-border/70 bg-surface/40 p-3">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-foreground">
            {progress.done} of {progress.total} done
          </span>
          <span className="tabular-nums text-muted-foreground">{pct}%</span>
        </div>
        <Progress value={pct} aria-label="Checklist progress" />
      </div>
      {progress.sections.length > 0 && (
        <ul className="space-y-2 border-t border-border/60 pt-2.5">
          {progress.sections.map((s, i) => (
            <li key={`${s.title}-${i}`} className="text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-muted-foreground" title={s.title}>
                  {s.title}
                </span>
                <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">
                  {s.done}/{s.total}
                </span>
              </div>
              <Progress value={s.total === 0 ? 0 : Math.round((s.done / s.total) * 100)} className="mt-1 h-1" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const checklistsPlugin: PluginModule = {
  activate(ctx) {
    ctx.addNotePanel({ id: 'audit-checklist', title: 'Audit checklist', order: 20, component: ChecklistPanel });
    for (const template of CHECKLIST_TEMPLATES) {
      ctx.addEditorAction({
        id: `insert-checklist-${template.key}`,
        label: `Checklist: ${template.label}`,
        icon: ListChecks,
        run: (c) => c.insertAtCursor(`\n\n${template.markdown}\n`),
      });
    }
  },
};

export default checklistsPlugin;
