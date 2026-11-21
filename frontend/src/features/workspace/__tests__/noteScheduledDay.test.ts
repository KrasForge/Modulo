import { describe, expect, it } from 'vitest';
import { noteScheduledDay } from '../noteDates';

const note = (title: string, body = '') => ({ id: 1, title, content: body, markdownContent: body, tags: [], createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-21T10:00:00Z' });

describe('noteScheduledDay', () => {
  it('uses a date at the start of the title', () => {
    expect(noteScheduledDay(note('2026-11-24'))).toBe('2026-11-24');
    expect(noteScheduledDay(note('2026-11-24 Dentist'))).toBe('2026-11-24');
  });

  it('uses a date property in the frontmatter', () => {
    expect(noteScheduledDay(note('Trip', '---\ndate: 2026-12-03\n---\nBody'))).toBe('2026-12-03');
    expect(noteScheduledDay(note('Paper', '---\nmoduloProperties:\n  due: "2027-01-15"\n---\n'))).toBe('2027-01-15');
  });

  it('ignores notes without a date, even though they have creation and update times', () => {
    expect(noteScheduledDay(note('Homelab notes', '# Homelab\nUpdated 2026-11-21'))).toBeNull();
    expect(noteScheduledDay(note('Ideas', '---\ntags: [x]\n---\ndate: 2026-11-21'))).toBeNull();
    expect(noteScheduledDay(note('2026-13-40 nonsense'))).toBeNull();
    expect(noteScheduledDay(note('20261124'))).toBeNull();
  });
});
