import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HobbyKitView } from '../HobbyKitView';
import { HOBBY_KITS, HOBBY_KIT_NAMESPACE, STACK_SECTION_IDS, emptyKitData, parseKitData } from '../hobbyKits';
import { emptyHobbyData, mergeDocumentedHobbyStack, parseHobbyData } from '../hobbies';
import { CATALOG } from '../plugins/catalog';
import { hubTabs, modeSectionLabel, viewSectionLabel } from '../plugins/modes';
import type { ViewContribution } from '../plugins/types';
import { createMemoryWorkspace } from '../../../__tests__/helpers/memoryWorkspaceState';

const memory = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createMemoryWorkspace> }));
vi.mock('../plugins/PluginProvider', () => ({ usePlugins: () => memory.current.api }));
const settle = () => act(async () => { await memory.current.flush(); await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  memory.current = createMemoryWorkspace();
  memory.current.seed('hobbies', 'data', mergeDocumentedHobbyStack(emptyHobbyData()), 'modulo.workspace.hobbies');
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('hobby plugin view', () => {
  it('logs a top set, shows the record, and counts it as a Hobby Studio session', async () => {
    const user = userEvent.setup();
    const navigateView = vi.fn();
    render(<HobbyKitView kitId="hobby-weightlifting" navigateView={navigateView} />);
    await settle();
    expect(screen.getByText('Complete the next programmed session.')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Log top set' })[0]);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    await user.click(await screen.findByRole('option', { name: 'Trap bar deadlift' }));
    await user.type(screen.getByLabelText('Weight (kg)'), '135');
    await user.type(screen.getByLabelText('Reps'), '5');
    const buttons = screen.getAllByRole('button', { name: 'Log top set' });
    await user.click(buttons[buttons.length - 1]);
    await settle();

    const kit = parseKitData(memory.current.value(HOBBY_KIT_NAMESPACE, 'hobby-weightlifting') ?? emptyKitData());
    expect(kit.entries).toEqual([expect.objectContaining({ values: { lift: 'Trap bar deadlift', weight: '135', reps: '5' }, sessionId: expect.any(String) })]);
    const hobbies = parseHobbyData(memory.current.value('hobbies', 'data'));
    const lane = hobbies.hobbies.find((item) => item.title === 'Weightlifting')!;
    expect(hobbies.sessions).toEqual([expect.objectContaining({ id: kit.entries[0].sessionId, hobbyId: lane.id, status: 'Done' })]);

    const records = screen.getByRole('heading', { name: /5RM/ }).closest('section')!;
    expect(within(records).getByText('135 kg')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Workout planner' }));
    expect(navigateView).toHaveBeenCalledWith('workout-planner');
  });

  it('keeps lists such as film rolls with a status filter', async () => {
    const user = userEvent.setup();
    render(<HobbyKitView kitId="hobby-film-photography" />);
    await settle();
    await user.click(screen.getAllByRole('button', { name: 'Add roll' })[0]);
    await user.type(screen.getByLabelText('Roll'), 'Roll 1');
    await user.type(screen.getByLabelText('Film stock'), 'HP5+');
    const buttons = screen.getAllByRole('button', { name: 'Add roll' });
    await user.click(buttons[buttons.length - 1]);
    await settle();
    const data = parseKitData(memory.current.value(HOBBY_KIT_NAMESPACE, 'hobby-film-photography'));
    expect(data.items).toEqual([expect.objectContaining({ collection: 'rolls', values: { name: 'Roll 1', stock: 'HP5+' } })]);
    expect(screen.getByText('Roll 1')).toBeInTheDocument();
  });
});

describe('hobby plugin catalog', () => {
  it('offers one plugin per hobby and places each tab under its stack', async () => {
    const manifests = CATALOG.filter((manifest) => HOBBY_KITS.some((kit) => kit.id === manifest.id));
    expect(manifests).toHaveLength(HOBBY_KITS.length);
    const views: ViewContribution[] = [];
    for (const manifest of manifests) {
      const module = await manifest.load!();
      const plugin = 'default' in module ? module.default : module;
      await plugin.activate({ addView: (view: ViewContribution) => views.push(view) } as never);
    }
    expect(views).toHaveLength(HOBBY_KITS.length);
    const tabs = hubTabs(views, 'hobbies');
    expect(tabs).toHaveLength(HOBBY_KITS.length);
    expect(tabs.slice(0, 2).map((view) => [viewSectionLabel(view), view.label])).toEqual([['Deep-Tech & Systems', 'Low-level programming'], ['Deep-Tech & Systems', 'Hardware design']]);
    // Audio DSP benchmarking sits with Electronics, after the stacks.
    expect([viewSectionLabel(tabs[tabs.length - 1]), tabs[tabs.length - 1].id]).toEqual(['Electronics', 'hobby-audio-dsp']);
    expect(viewSectionLabel(tabs[tabs.length - 2])).toBe('Repertory Cinema & Essay');
    expect(modeSectionLabel(STACK_SECTION_IDS['Ritual & Chemistry'])).toBe('Ritual & Chemistry');
  }, 30_000);
});
