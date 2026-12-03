import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CvView } from '../CvView';
import { blankCvEntry, formatCvDate, formatCvRange, highlightLines, parseCvHeader, sectionEntries } from '../cvDocument';
import { emptyLifeCollection, parseLifeCollection, type LifeRecord } from '../lifeStore';
import { LIFE_COLLECTION_SCHEMA } from '../useLifeCollection';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/PluginProvider', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });

const entry = (over: Partial<LifeRecord> & { values?: Record<string, string> }): LifeRecord => ({ ...blankCvEntry(over.category ?? 'Experience'), ...over });

describe('cv formatting', () => {
  it('keeps the precision that was entered', () => {
    expect(formatCvDate('2020')).toBe('2020');
    expect(formatCvDate('2026-03')).toBe('Mar 2026');
    expect(formatCvDate('2026-03-01')).toBe('Mar 2026');
    expect(formatCvDate('summer 2019')).toBe('summer 2019');
    expect(formatCvDate(undefined)).toBe('');
  });

  it('formats ranges, with present for current entries', () => {
    expect(formatCvRange(entry({ status: 'Past', values: { startedOn: '2025', endedOn: '2026-02' } }))).toBe('2025 – Feb 2026');
    expect(formatCvRange(entry({ status: 'Current', values: { startedOn: '2026-03' } }))).toBe('Mar 2026 – present');
    expect(formatCvRange(entry({ status: 'Past', values: { endedOn: '2024' } }))).toBe('2024');
  });

  it('orders newest first, current on top, and leaves drafts out of the document', () => {
    const data = { ...emptyLifeCollection(), records: [
      entry({ id: 'hu', title: 'HU', category: 'Education', status: 'Past', values: { startedOn: '2020', endedOn: '2024' } }),
      entry({ id: 'old', title: 'Old', status: 'Past', values: { startedOn: '2018', endedOn: '2019' } }),
      entry({ id: 'now', title: 'Now', status: 'Current', values: { startedOn: '2026-03' } }),
      entry({ id: 'mid', title: 'Mid', status: 'Past', values: { startedOn: '2025', endedOn: '2026-02' } }),
      entry({ id: 'draft', title: 'Draft', status: 'Draft', values: { startedOn: '2027' } }),
    ] };
    expect(sectionEntries(data, 'Experience', false).map((record) => record.id)).toEqual(['now', 'mid', 'old']);
    expect(sectionEntries(data, 'Experience', true).map((record) => record.id)).toContain('draft');
  });

  it('turns highlight lines into bullets', () => {
    expect(highlightLines('- Built X\n\n• Shipped Y\nplain')).toEqual(['Built X', 'Shipped Y', 'plain']);
  });

  it('parses a header defensively', () => {
    expect(parseCvHeader({ fullName: 'A', email: 3 })).toMatchObject({ fullName: 'A', email: '', showProfiles: true });
  });
});

describe('CvView', () => {
  beforeEach(() => { memory.current = createMemoryWorkspace(); });

  it('renders entries as a CV page and adds one in place', async () => {
    memory.current.seed('life-collections', 'career-portfolio', { version: 1, occurrenceCompletions: [], records: [
      entry({ id: 'q', title: 'Quaesitor', status: 'Current', values: { organization: 'Quaesitor', startedOn: '2026-03' } }),
      entry({ id: 'c', title: 'TBase', status: 'Past', values: { organization: 'Charité', location: 'Berlin', startedOn: '2025', endedOn: '2026-02' } }),
    ] }, LIFE_COLLECTION_SCHEMA);
    memory.current.seed('career-cv', 'header', { version: 1, fullName: 'Test Person', headline: 'Security researcher' }, 'modulo.workspace.career-cv-header');
    render(<CvView />);
    await settle();

    expect(screen.getByRole('heading', { level: 1, name: 'Test Person' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Experience' })).toBeInTheDocument();
    const page = within(screen.getByRole('article', { name: 'CV' }));
    expect(page.getByText('Mar 2026 – present')).toBeInTheDocument();
    expect(page.getByText('2025 – Feb 2026')).toBeInTheDocument();
    expect(page.getByText('Charité, Berlin')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'Skills' })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: /Add skill/ }));
    await user.type(screen.getByLabelText('Skill'), 'Ghidra');
    await user.type(screen.getByLabelText('Group'), 'Reverse engineering');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await settle();

    const stored = parseLifeCollection(memory.current.value('life-collections', 'career-portfolio'));
    expect(stored.records.find((record) => record.title === 'Ghidra')).toMatchObject({ category: 'Skill', values: { organization: 'Reverse engineering' } });
  });
});
