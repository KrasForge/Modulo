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
vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => memory.current.api }));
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

  it('renders bespoke Running, Urbex, and Fermentation views without the noisy Hobby Studio empty banner', async () => {
    const { unmount } = render(<HobbyKitView kitId="hobby-running" />);
    await settle();
    expect(screen.getByText('Race Pace Splits')).toBeInTheDocument();
    expect(screen.queryByText(/Not in Hobby Studio yet/i)).not.toBeInTheDocument();
    unmount();

    const urbex = render(<HobbyKitView kitId="hobby-urbex" />);
    await settle();
    expect(screen.getByRole('heading', { name: /Field Expeditions/i })).toBeInTheDocument();
    urbex.unmount();

    render(<HobbyKitView kitId="hobby-fermentation" />);
    await settle();
    expect(screen.getByText(/Brine & Salt Calculator/i)).toBeInTheDocument();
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
    // Producing is work, studying is knowledge, consuming is media, and the body and the kitchen are life.
    const tabs = hubTabs(views, 'work');
    const sections = (hub: string) => [...new Set(hubTabs(views, hub).map((view) => viewSectionLabel(view)))];
    expect(sections('work')).toEqual(['Engineering & Lab', 'Music Studio']);
    expect(sections('knowledge')).toEqual(['Study & Practice']);
    expect(sections('media')).toEqual([]);
    expect(sections('life')).toEqual(['Body & Outdoors', 'Kitchen', 'Wardrobe & Style', 'Hobby Studio']);
    expect(['work', 'knowledge', 'media', 'life'].flatMap((hub) => hubTabs(views, hub))).toHaveLength(HOBBY_KITS.length - 2);
    // Hardware design and Audio DSP open as a lens of a tab in Electronics & Silicon and Bench Lab & Test Ops, so they have no tab of their own.
    expect(tabs.filter((view) => viewSectionLabel(view) === 'Engineering & Lab').map((view) => view.id)).not.toContain('hobby-hardware-design');
    expect(tabs[0].id).toBe('hobby-full-stack');
    expect(modeSectionLabel(STACK_SECTION_IDS['Ritual & Chemistry'])).toBe('Kitchen');
  }, 30_000);
});
