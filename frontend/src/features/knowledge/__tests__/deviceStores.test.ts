import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskesisDraftItem } from '../askesisInternalize';

const QUEUE = 'modulo-askesis-draft-queue-v1';
const SESSIONS = 'modulo-noesis-intake-sessions-v1';
const card = (id: string) => ({ id, source: { bundleSha256: 'a' } }) as unknown as AskesisDraftItem;

beforeEach(() => { vi.resetModules(); localStorage.clear(); });

describe('stores kept on this device', () => {
  it('takes over the draft queue of the older browser profile once', async () => {
    localStorage.setItem(QUEUE, JSON.stringify([card('old')]));
    const store = await import('../askesisInternalize');
    await store.askesisDraftQueueLoaded;
    expect(store.getAskesisDraftQueue().map((item) => item.id)).toEqual(['old']);
    expect(localStorage.getItem(QUEUE)).toBeNull();
  });

  it('adds drafts staged before the stored queue was read, and loses neither', async () => {
    localStorage.setItem(QUEUE, JSON.stringify([card('old')]));
    const store = await import('../askesisInternalize');
    await store.stageAskesisDrafts([card('new')]);
    await store.askesisDraftQueueLoaded;
    expect(store.getAskesisDraftQueue().map((item) => item.id)).toEqual(['new', 'old']);
  });

  it('restores intake sessions after a reload', async () => {
    const first = await import('../useIntakeSession');
    await first.intakeSessionsLoaded;
    const session = first.startIntakeSession({ mode: 'awareness', question: 'What changed?' } as never);
    const { deviceDocuments: documents } = await import('../../../services/deviceDocuments');
    await vi.waitFor(async () => expect(await documents().get(SESSIONS)).toBeTruthy());
    vi.resetModules();
    const second = await import('../useIntakeSession');
    await second.intakeSessionsLoaded;
    expect(second.getActiveIntakeSession()?.sessionId).toBe((session as { sessionId: string }).sessionId);
  });
});
