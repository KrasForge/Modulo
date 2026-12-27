import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';
import { emptyLifeCollection, parseLifeCollection, type LifeRecord } from '../../../features/workspace/lifeStore';
import { LIFE_COLLECTION_SCHEMA } from '../../../features/workspace/useLifeCollection';
import {
  formatInteractionTitle,
  initialsOf,
  nextBirthdayOf,
  nextFollowUpAfterContact,
  parseInteractionTitle,
  relationshipFreshness,
} from '../personalCrmModel';
import { PersonalCrmView } from '../PersonalCrmView';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../../../features/workspace/plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));

const settle = () => act(async () => {
  await memory.current.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

const personRecord = (overrides: Partial<LifeRecord> = {}): LifeRecord => ({
  id: 'record-1',
  title: 'Elena Vance',
  status: 'Active',
  category: 'Friend',
  recurrence: 'Once',
  favorite: false,
  tags: [],
  values: {},
  checklist: [],
  log: [],
  ...overrides,
});

describe('personalCrmModel', () => {
  it('computes initials and parses channel-prefixed interactions', () => {
    expect(initialsOf('Elena Vance')).toBe('EV');
    expect(initialsOf('Ada')).toBe('AD');
    expect(parseInteractionTitle(formatInteractionTitle('Coffee', 'Caught up in Berlin'))).toEqual({
      channel: 'Coffee',
      summary: 'Caught up in Berlin',
    });
    expect(parseInteractionTitle('Legacy plain note')).toEqual({
      channel: 'Note',
      summary: 'Legacy plain note',
    });
  });

  it('evaluates cadence drift and overdue follow-ups accurately', () => {
    const drifting = personRecord({ values: { lastContact: '2026-11-01', cadenceDays: '30' } });
    expect(relationshipFreshness(drifting, '2026-12-27').state).toBe('overdue');

    const fresh = personRecord({ values: { lastContact: '2026-12-20', cadenceDays: '30' } });
    expect(relationshipFreshness(fresh, '2026-12-27').state).toBe('on-track');

    const nextFollowUp = nextFollowUpAfterContact(drifting, '2026-12-27');
    expect(nextFollowUp).toBe('2027-01-26');
  });

  it('calculates next birthday countdown and turning age across year wrap', () => {
    const bday = nextBirthdayOf('1995-01-05', '2026-12-27');
    expect(bday).toMatchObject({ daysUntil: 9, turningAge: 32, nextDate: '2027-01-05' });
  });
});

describe('PersonalCrmView', () => {
  beforeEach(() => {
    localStorage.clear();
    memory.current = createMemoryWorkspace();
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('quick-adds a person, opens their dossier, and logs an interaction', async () => {
    memory.current.seed('life-collections', 'personal-crm', emptyLifeCollection(), LIFE_COLLECTION_SCHEMA);
    const user = userEvent.setup();
    render(<PersonalCrmView />);
    await settle();

    const addInput = screen.getByRole('textbox', { name: 'Add a person' });
    await user.type(addInput, 'Marcus Reed{Enter}');
    await settle();

    expect(screen.getByRole('heading', { name: 'Marcus Reed' })).toBeInTheDocument();

    const logInput = screen.getByRole('textbox', { name: 'Log interaction' });
    await user.type(logInput, 'Discussed new hardware synth{Enter}');
    await settle();

    expect(screen.getByText('Discussed new hardware synth')).toBeInTheDocument();
    const stored = parseLifeCollection(memory.current.value('life-collections', 'personal-crm'));
    expect(stored.records).toHaveLength(1);
    expect(stored.records[0].log).toHaveLength(1);
    expect(stored.records[0].values.lastContact).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('surfaces overdue contacts in Keep in touch and updates them on Caught up', async () => {
    memory.current.seed('life-collections', 'personal-crm', {
      version: 1,
      occurrenceCompletions: [],
      records: [
        personRecord({
          id: 'p-overdue',
          title: 'Clara Oswald',
          category: 'Family',
          date: '2020-01-01',
          values: { lastContact: '2020-01-01', cadenceDays: '14' },
        }),
      ],
    }, LIFE_COLLECTION_SCHEMA);

    const user = userEvent.setup();
    render(<PersonalCrmView />);
    await settle();

    await user.click(screen.getByRole('tab', { name: /Keep in touch/ }));
    expect(screen.getByText('Clara Oswald')).toBeInTheDocument();

    const row = screen.getByText('Clara Oswald').closest('div.flex.flex-wrap') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /Caught up/ }));
    await settle();

    expect(screen.getByText('All relationships are up to date')).toBeInTheDocument();
  });
});
