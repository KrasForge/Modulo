import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { CareerRecordsView } from '../CareerRecordsView';
import { CvView } from '../CvView';
import { mergeNotes, parts, readCareerNotes } from '../careerNotes';
import { blankCvEntry } from '../cvDocument';
import { MAIN_CV, chooseEntries, copyCv, cvGuidance, inLanguage, parseCvVariants, removeCv } from '../cvVariants';
import { emptyLifeCollection, parseLifeCollection, type LifeRecord } from '../lifeStore';
import { LIFE_COLLECTION_SCHEMA } from '../useLifeCollection';
import { Grants, type PluginManifestV2 } from '../plugins/frame/manifest';
import manifests from '../plugins/generated/manifests.json';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });

const note = (name: string, kind: string, body: string) => ({ name: `${name}.md`, text: `---\nkind: career.${kind}\ncustody_class: owner_private\ntlp: TLP:AMBER\n---\n${body}\n` });
const NOTES = [
  note('job', 'role', '# Forscher (selbstständig, self-employed), Beispiel, 2025-03 bis heute (present)\n\n- Werkzeug gebaut\n  Built a tool'),
  note('intern', 'role', '# Praktikum Software, Software Internship, Klinik Berlin, 2024 bis 2025-02\n\n- Tests geschrieben\n  Wrote tests'),
  note('uni', 'education', '# Informatik (Computer Science, B.Sc.), Uni Berlin, 2019 bis 2024, Abschluss noch offen: 3 LP fehlen (degree not yet awarded: 3 ECTS outstanding)\n\n- Compilerbau\n  Compilers'),
  note('kernel', 'project', '# Kern (früher Nuss), eigener Kernel (own kernel), Open Source, github.com/example/Kern\n\n- C, Rust\n- Startet\n  Boots\n- Läuft\n  Runs'),
  note('skills', 'skill_evidence', '# Kompetenzen\n\n- Systeme: Treiber (PCI, DMA), GDB\n  Systems: drivers (PCI, DMA), GDB'),
  note('tongues', 'skill_evidence', '# Sprachen\n\n- Deutsch (Muttersprache), German (native)\n- Mandarin (A2)'),
  note('papers', 'publication', '# Publikationen\n\n- Muster, M. (2026). A Paper: On Things. Preprint, Zenodo. DOI: 10.5281/zenodo.1'),
];
const entry = (over: Partial<LifeRecord>): LifeRecord => ({ ...blankCvEntry(over.category ?? 'Experience'), ...over });

describe('career notes', () => {
  const read = readCareerNotes([...NOTES, { name: 'todo.md', text: '# Milk' }]);
  const cv = (title: string) => read.cv.find((one) => one.title === title)!;

  it('reads both languages', () => {
    expect(read.problems).toEqual(['todo.md is not a career note.']);
    expect(cv('Forscher (selbstständig)')).toMatchObject({ status: 'Current', values: { titleEn: 'Forscher (self-employed)', organization: 'Beispiel', startedOn: '2025-03', impactEn: 'Built a tool' } });
    expect(cv('Praktikum Software')).toMatchObject({ status: 'Past', values: { titleEn: 'Software Internship', organization: 'Klinik Berlin', startedOn: '2024', endedOn: '2025-02' } });
    expect(cv('Treiber (PCI, DMA)').values).toEqual({ organization: 'Systeme', organizationEn: 'Systems', titleEn: 'drivers (PCI, DMA)' });
    expect(cv('Deutsch').values).toEqual({ level: 'Muttersprache', titleEn: 'German', levelEn: 'native' });
    expect(read.projects[0]).toMatchObject({ title: 'Kern', values: { url: 'https://github.com/example/Kern', stack: 'C, Rust', summary: 'eigener Kernel', summaryEn: 'Own kernel', highlightEn: 'Boots\nRuns' } });
    expect(read.projects[1]).toMatchObject({ title: 'A Paper: On Things', category: 'Publication', values: { url: 'https://doi.org/10.5281/zenodo.1' } });
    expect(parts('a (b, c), d')).toEqual(['a (b, c)', 'd']);
  });

  it('never drops that a degree is still open', () => {
    const { impact, impactEn } = cv('Informatik (B.Sc.)').values;
    expect(impact.split('\n')[0]).toBe('Abschluss noch offen: 3 LP fehlen');
    expect(impactEn.split('\n')[0]).toBe('Degree not yet awarded: 3 ECTS outstanding');
  });

  it('can be imported again, and leaves alone what a person wrote', () => {
    const mine = entry({ id: 'mine', title: 'Intern', values: { organization: 'Klinik' } });
    const first = mergeNotes({ ...emptyLifeCollection(), records: [mine] }, read.cv, read.notes);
    expect(first.kept).toEqual(['Praktikum Software']);
    expect(first.data.records).toContain(mine);
    const hidden = { ...first.data, records: first.data.records.map((one) => one.title === 'GDB' ? { ...one, status: 'Hidden' } : one) };
    const less = readCareerNotes([note('skills', 'skill_evidence', '# Kompetenzen\n\n- Systeme: GDB\n  Systems: GDB')]);
    const again = mergeNotes(hidden, less.cv, less.notes);
    expect([again.added, again.updated, again.removed]).toEqual([0, 1, 1]);
    expect(again.data.records.find((one) => one.title === 'GDB')?.status).toBe('Hidden');
    expect(again.data.records.some((one) => one.title === 'Deutsch')).toBe(true);
  });
});

describe('several CVs', () => {
  const cv = { ...emptyLifeCollection(), records: [entry({ id: 'a', title: 'A' }), entry({ id: 'b', title: 'B', status: 'Hidden' })] };
  const projects = { ...emptyLifeCollection(), records: [entry({ id: 'p', title: 'P', category: 'Project', status: 'Public' })] };

  it('starts with one CV that shows what it always showed', () => {
    const data = parseCvVariants(undefined);
    expect(data.variants).toHaveLength(1);
    expect(cvGuidance(data.variants[0], cv, projects).entries).toEqual(['A']);
    expect(removeCv(MAIN_CV)(data)).toBe(data);
  });

  it('gives each CV its own choice', () => {
    const start = parseCvVariants(undefined);
    const copy = copyCv(start.variants[0], cv, 'Copy');
    const changed = chooseEntries(copy.id, cv, ['p'], true)({ ...start, variants: [...start.variants, copy] });
    expect(changed.variants.map((one) => one.entries)).toEqual([null, ['a', 'b', 'p']]);
    expect(inLanguage(entry({ title: 'Nur deutsch' }), 'en').title).toBe('Nur deutsch');
  });
});

describe('what the sandbox lets the career plugins do', () => {
  const grants = (id: string) => new Grants((manifests as unknown as PluginManifestV2[]).find((one) => one.id === id)!);

  it('covers what they use, and no password', () => {
    const applications = grants('career-opportunities');
    expect(['/api/career/runs/tailor', '/api/career/runs', '/api/career/standing-permissions'].every((path) => applications.api(path, 'POST'))).toBe(true);
    expect(applications.api('/api/career/runs/state')).toBe(true);
    expect(applications.api('/api/workspaces/personal/files/career-a-b', 'PUT')).toBe(true);
    expect(applications.api('/api/career/standing-permissions/standing-1', 'DELETE')).toBe(true);
    expect(applications.api('/api/career/accounts/example.org/password', 'POST')).toBe(false);
    for (const id of ['career-opportunities', 'career-portfolio']) expect(['career-cv', 'life-collections'].every((name) => grants(id).state('workspace', name))).toBe(true);
    expect(grants('career-portfolio').device('files.pick')).toBe(true);
  });
});

describe('the pages', () => {
  beforeEach(() => { memory.current = createMemoryWorkspace(); });

  it('imports notes, and shows a record on the CV it is chosen for', async () => {
    memory.current.seed('life-collections', 'career-portfolio', { version: 1, occurrenceCompletions: [], records: [entry({ id: 'mine', title: 'Intern', values: { organization: 'Klinik' } })] }, LIFE_COLLECTION_SCHEMA);
    const user = userEvent.setup();
    const records = render(<CareerRecordsView />);
    await settle();
    const files = NOTES.map(({ name, text }) => Object.assign(new File([text], name), { text: () => Promise.resolve(text) }));
    await user.upload(screen.getByLabelText('Import notes'), files);
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('You had entered these yourself, so they stay as they are: Praktikum Software.');
    // The CV that was there does not grow by itself.
    expect(parseCvVariants(memory.current.value('career-cv', 'variants')).variants[0].entries).toEqual(['mine']);
    await user.click(screen.getByRole('checkbox', { name: 'Kern on Main CV' }));
    await settle();
    records.unmount();

    render(<CvView />);
    await settle();
    const page = () => within(screen.getByRole('article', { name: 'CV' }));
    expect(page().getByRole('heading', { name: 'Kern' })).toBeInTheDocument();
    expect(page().getByText('Own kernel')).toBeInTheDocument();
    expect(page().queryByText('GDB')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New CV' }));
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Deutsch');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Choose records' }));
    await user.click(screen.getByRole('checkbox', { name: 'All of Skills: Systeme on Deutsch' }));
    await settle();
    expect(page().getByText(/GDB/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Main CV/ }));
    expect(page().queryByText(/GDB/)).not.toBeInTheDocument();
    expect(parseLifeCollection(memory.current.value('life-collections', 'career-portfolio')).records.some((one) => one.title === 'GDB')).toBe(true);
  });
});
