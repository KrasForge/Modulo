import { describe, expect, it } from 'vitest';
import type { CoreNote } from '@modulo/core';
import { daysSinceRun, dormantTopics, linkTargets, staleProcedures, workspaceHealth } from '../workspaceHealth';
import type { LifeRecord } from '../lifeStore';

const note = (id: number, title: string, content: string, tags: string[] = []): CoreNote => ({ id, title, content, tags: tags.map((name) => ({ id: name, name })) });
const rec = (id: string, category: string, status: string, values: Record<string, string>): LifeRecord =>
  ({ id, title: id, category, status, values, recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [] });

describe('workspace health', () => {
  it('finds broken links, orphans, empty notes, duplicates and unused tags', () => {
    const notes = [
      note(1, 'Hub', 'See [[Spoke]] and [[Missing page|alias]] and [[Spoke#Intro]]'),
      note(2, 'Spoke', 'Back to hub'),
      note(3, 'Lonely idea', 'Nobody links here'),
      note(4, 'Tagged idea', 'Has a tag', ['ideas']),
      note(5, '2026-11-22', 'Daily note'),
      note(6, 'Blank', '  '),
      note(7, 'hub', 'Same title as note 1, different case'),
    ];
    const report = workspaceHealth(notes, [], [{ id: 'ideas', name: 'ideas' }, { id: 'old', name: 'old' }], [], []);
    expect(report.brokenLinks.map((item) => item.target)).toEqual(['Missing page']);
    expect(report.orphans.map((item) => item.title)).toEqual(['Lonely idea', 'hub']);
    expect(report.empty.map((item) => item.id)).toEqual([6]);
    expect(report.duplicates.map((group) => group.map((item) => item.id))).toEqual([[1, 7]]);
    expect(report.unusedTags.map((tag) => tag.name)).toEqual(['old']);
  });
  it('flags sources that cannot be cited and claims without sources', () => {
    const report = workspaceHealth([], [], [],
      [rec('no-id', 'Book', 'Inbox', {}), rec('doi', 'Journal article', 'Inbox', { doi: '10.1/x' }), rec('old', 'Web', 'Archived', {})],
      [rec('bare', 'Claim', 'Draft', {}), rec('backed', 'Claim', 'Draft', { sourceIds: 'doi' }), rec('evidence', 'Supporting evidence', 'Draft', {})]);
    expect(report.uncitableSources.map((item) => item.id)).toEqual(['no-id']);
    expect(report.unsupportedClaims.map((item) => item.id)).toEqual(['bare']);
  });
  it('collects only web URLs of active bookmarks and sources', () => {
    expect(linkTargets([rec('a', 'Article', 'Inbox', { url: 'https://a.org' }), rec('b', 'Article', 'Archived', { url: 'https://b.org' })],
      [rec('c', 'Web', 'Inbox', { url: 'ftp://c.org' })]).map((item) => item.id)).toEqual(['a']);
  });
  it('finds stale procedures, dormant topics and the last maintenance run', () => {
    const now = new Date('2026-11-22T12:00:00Z');
    const old = { ...note(10, 'Runbook: restore backups', 'steps'), updatedAt: '2026-01-01T00:00:00Z' };
    const fresh = { ...note(11, 'SOP: weekly review', 'steps'), updatedAt: '2026-11-01T00:00:00Z' };
    const taggedOld = { ...note(12, 'Deploy', 'steps', ['playbook']), updatedAt: '2025-12-01T00:00:00Z' };
    const plainOld = { ...note(13, 'Thoughts', 'text'), updatedAt: '2025-01-01T00:00:00Z' };
    expect(staleProcedures([old, fresh, taggedOld, plainOld], now).map((item) => item.id)).toEqual([10, 12]);
    expect(dormantTopics([rec('p1', 'Deep Research', 'Active', { startedAt: '2026-08-01T00:00:00Z' }), rec('p2', 'Deep Research', 'Active', { startedAt: '2026-11-10T00:00:00Z' }), rec('p3', 'Deep Research', 'Parked', { startedAt: '2026-01-01T00:00:00Z' })], now).map((item) => item.id)).toEqual(['p1']);
    expect(daysSinceRun([], now)).toBeNull();
    expect(daysSinceRun([{ ...rec('r', 'Run', 'Done', {}), date: '2026-10-22' }], now)).toBe(31);
  });
});
