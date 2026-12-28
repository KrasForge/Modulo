import { useMemo, useState } from 'react';
import { ListChecks, Upload } from 'lucide-react';
import { Button, Checkbox } from '@/ui';
import { ViewShell } from './viewkit';
import { mergeNotes, readCareerNotes, type NoteFile } from './careerNotes';
import { chooseEntries, chosenEntries, type CvVariant } from './cvVariants';
import type { LifeCollectionData, LifeRecord } from './lifeStore';
import { useCvVariants } from './useCvVariants';
import { useLifeCollection } from './useLifeCollection';

interface Group { name: string; records: LifeRecord[]; }

/** Records by section, and skills by their group, in the order of a CV. */
function groupsOf(cv: LifeCollectionData, projects: LifeCollectionData): Group[] {
  const found = new Map<string, LifeRecord[]>();
  const put = (name: string, record: LifeRecord) => found.set(name, [...(found.get(name) ?? []), record]);
  const of = (category: string) => cv.records.filter((record) => record.category === category);
  of('Experience').forEach((record) => put('Experience', record));
  projects.records.forEach((record) => put(['Publication', 'Write-up', 'Talk'].includes(record.category) ? 'Publications' : 'Projects', record));
  of('Education').forEach((record) => put('Education', record));
  of('Skill').forEach((record) => put(record.values.organization ? `Skills: ${record.values.organization}` : 'Skills', record));
  cv.records.filter((record) => !['Experience', 'Education', 'Skill'].includes(record.category)).forEach((record) => put(record.category, record));
  return [...found].map(([name, records]) => ({ name, records }));
}

/** One row for each record and one column for each CV. */
export function RecordPicker({ cv, projects, variants, onChoose }: {
  cv: LifeCollectionData; projects: LifeCollectionData; variants: CvVariant[]; onChoose: (cvId: string, records: string[], on: boolean) => void;
}) {
  const groups = useMemo(() => groupsOf(cv, projects), [cv, projects]);
  const chosen = variants.map((variant) => new Set(chosenEntries(variant, cv)));
  return (
    <table className="w-full text-left text-sm">
      <thead className="sticky top-0 z-10 bg-surface text-xs text-muted-foreground">
        <tr><th scope="col" className="px-3 py-2 font-medium">Record</th>{variants.map((variant) => <th key={variant.id} scope="col" className="w-28 px-2 py-2 text-center font-medium">{variant.name}</th>)}</tr>
      </thead>
      {groups.map((group) => {
        const ids = group.records.map((record) => record.id);
        return (
          <tbody key={group.name}>
            <tr className="border-t border-border bg-muted/40">
              <th scope="rowgroup" className="px-3 py-1.5 text-xs font-semibold">{group.name}</th>
              {variants.map((variant, n) => {
                const on = ids.filter((id) => chosen[n].has(id)).length;
                return <td key={variant.id} className="px-2 text-center"><Checkbox aria-label={`All of ${group.name} on ${variant.name}`} checked={on === ids.length ? true : on > 0 ? 'indeterminate' : false} onCheckedChange={() => onChoose(variant.id, ids, on < ids.length)} /></td>;
              })}
            </tr>
            {group.records.map((record) => (
              <tr key={record.id} className="border-t border-border/50">
                <td className="px-3 py-1.5">
                  {record.title}
                  {record.values.organization && record.category !== 'Skill' && <span className="text-muted-foreground"> · {record.values.organization}</span>}
                  {['Hidden', 'Draft', 'Archived'].includes(record.status) && <span className="ml-2 text-xs text-muted-foreground">{record.status}, on no CV</span>}
                </td>
                {variants.map((variant, n) => (
                  <td key={variant.id} className="px-2 text-center"><Checkbox aria-label={`${record.title} on ${variant.name}`} checked={chosen[n].has(record.id)} onCheckedChange={(on) => onChoose(variant.id, [record.id], on === true)} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

const read = (file: File): Promise<NoteFile> => file.text().then((text) => ({ name: file.name, text }));
const count = (number: number, word: string) => `${number} ${word}`;

/** Career → Records: everything that may stand on a CV, and on which CV it stands. */
export function CareerRecordsView() {
  const [cv, setCv] = useLifeCollection('career-portfolio');
  const [projects, setProjects] = useLifeCollection('career-projects');
  const { variants, change } = useCvVariants();
  const [said, setSaid] = useState<string[]>([]);

  const importNotes = async (files: File[]) => {
    if (files.length === 0) return;
    const found = readCareerNotes(await Promise.all(files.map(read)));
    const main = mergeNotes(cv, found.cv, found.notes);
    const work = mergeNotes(projects, found.projects, found.notes);
    // A CV that shows "every entry" is one that nobody has chosen for yet. It must not grow by a hundred skills on its own.
    const before = cv.records.map((record) => record.id);
    if (before.length > 0) change((current) => ({ ...current, variants: current.variants.map((one) => one.entries ? one : { ...one, entries: before }) }));
    const stored = [setCv((current) => mergeNotes(current, found.cv, found.notes).data), setProjects((current) => mergeNotes(current, found.projects, found.notes).data)];
    const kept = [...main.kept, ...work.kept];
    setSaid([
      stored.every(Boolean) ? `${count(main.added + work.added, 'added')}, ${count(main.updated + work.updated, 'updated')}, ${count(main.removed + work.removed, 'removed')}.` : 'It could not be saved. Try again.',
      ...(kept.length ? [`You had entered these yourself, so they stay as they are: ${kept.join('; ')}.`] : []),
      ...found.problems,
    ]);
  };

  const total = cv.records.length + projects.records.length;
  return (
    <ViewShell
      title="Records" icon={ListChecks} subtitle="Everything that may stand on a CV, and which CV shows it."
      actions={(
        <label className="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
          <Upload className="mr-1.5 h-4 w-4" />Import notes
          <input type="file" multiple accept=".md,text/markdown" className="sr-only" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ''; importNotes(files).catch(() => setSaid(['The files could not be read.'])); }} />
        </label>
      )}
    >
      {said.length > 0 && (
        <div role="status" className="flex items-start gap-3 border-b border-border px-4 py-2 text-sm">
          <div className="min-w-0 flex-1">{said.map((line) => <p key={line}>{line}</p>)}</div>
          <Button size="sm" variant="ghost" onClick={() => setSaid([])}>Close</Button>
        </div>
      )}
      {total === 0
        ? <p className="p-6 text-sm text-muted-foreground">There are no records yet. Import your career notes (Markdown files), or add entries on the CV page and in the portfolio.</p>
        : <div className="overflow-auto"><RecordPicker cv={cv} projects={projects} variants={variants.variants} onChoose={(id, records, on) => change(chooseEntries(id, cv, records, on))} /></div>}
    </ViewShell>
  );
}
