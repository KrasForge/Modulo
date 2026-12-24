import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { park, start, NO_CONTEXTS, type FocusContexts, type Place } from '../../contexts/focusContexts';
import type { ContextActions } from '../../contexts/useFocusContexts';
import { useHubNavigation } from '../hubNavigation';
import { hostTone, type HostStatus } from '../hostStatus';
import { addressPath, commandsOf, matchingCommands, readCommand } from '../omnibar';
import { LensSwitch, WorkPill } from '../RailStatus';
import type { ViewContribution } from '../../plugins/types';

const press = (code: string, target: Element = document.body, more = {}) => fireEvent.keyDown(target, { code, key: '1', altKey: true, ...more });

function Shell() {
  const root = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState('/app/life');
  const hub = path.split('/')[2].split('?')[0];
  useHubNavigation({ root, hub, where: { path, label: hub, noteId: null, editMode: false, search: '' }, open: (place) => setPath(place.path), openHub: (id) => setPath(`/app/${id}`) });
  return <><output>{path}</output><button onClick={() => setPath('/app/life?month=5')}>May</button>
    <div ref={root}>{hub === 'life' ? <div key="life" data-testid="page" style={{ overflow: 'auto' }}><input id="amount" aria-label="Amount" /></div> : <p key={hub}>{hub}</p>}</div></>;
}

describe('hub keys', () => {
  it('come back to the address, scroll position, text and selection that were left', async () => {
    render(<Shell />);
    fireEvent.click(screen.getByText('May'));
    const amount = screen.getByLabelText<HTMLInputElement>('Amount');
    fireEvent.change(amount, { target: { value: '12.50 lunch' } });
    amount.focus();
    amount.setSelectionRange(6, 11);
    screen.getByTestId('page').scrollTop = 340;
    press('Digit4');
    expect(screen.getByRole('status')).toHaveTextContent('/app/knowledge');
    press('Digit6');
    expect(screen.getByRole('status')).toHaveTextContent('/app/life?month=5');
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Amount')));
    const back = screen.getByLabelText<HTMLInputElement>('Amount');
    expect([back.value, back.selectionStart, back.selectionEnd]).toEqual(['12.50 lunch', 6, 11]);
    await vi.waitFor(() => expect(screen.getByTestId('page').scrollTop).toBe(340));
  });

  it('never fire while typing, nor with another modifier', () => {
    render(<Shell />);
    press('Digit4', screen.getByLabelText('Amount'));
    press('Digit4', document.body, { shiftKey: true });
    press('Digit4', document.body, { ctrlKey: true });
    press('Digit7');
    expect(screen.getByRole('status')).toHaveTextContent('/app/life');
    press('Digit1');
    expect(screen.getByRole('status')).toHaveTextContent('/app/time-tasks');
  });
});

const place = (path: string): Place => ({ path, label: path, noteId: null, editMode: false, search: '', scroll: [], focus: null, drafts: [] });
const two = (): FocusContexts => start(start({ ...NO_CONTEXTS, limit: 2 }, 'Acme', place('/app/a'), 't1')!, 'Radian', place('/app/b'), 't2')!;

describe('status in the rail', () => {
  it('shows work in progress against the limit, and parks with one click', () => {
    const parkContext = vi.fn();
    const contexts = { state: two(), parkContext } as unknown as ContextActions;
    render(<WorkPill contexts={contexts} host={null} onOpen={() => undefined} />);
    expect(screen.getByRole('button', { name: /^Work in progress: 2 of 2/ })).toHaveTextContent('2/2');
    fireEvent.click(screen.getByRole('button', { name: 'Park Radian' }));
    expect(parkContext).toHaveBeenCalledWith(2);
  });

  it('parked work leaves room for other work', () => {
    const full = two();
    expect(start(full, 'Third', place('/app/c'), 't3')).toBeNull();
    const parked = park(full, 2, place('/app/b?x=1'), 't3');
    expect(parked).toMatchObject({ active: null, contexts: [{ slot: 1 }, { slot: 2, parked: 't3', place: { path: '/app/b?x=1' } }] });
    expect(start(parked, 'Third', place('/app/c'), 't4')).toMatchObject({ active: 3 });
  });

  it('calls a host full when memory runs out', () => {
    const host = (free: number, load: number | null): HostStatus => ({ profile: 'compact', processors: 4, load, memoryTotalBytes: 100, memoryAvailableBytes: free });
    expect([hostTone(host(60, 1)), hostTone(host(20, 1)), hostTone(host(5, 0)), hostTone(host(60, 8)), hostTone(host(60, null))]).toEqual(['calm', 'busy', 'full', 'full', 'calm']);
  });

  it('switches the lens', () => {
    const change = vi.fn();
    render(<LensSwitch lens="standard" onChange={change} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Off-Hours' }));
    expect(change).toHaveBeenCalledWith('off-hours');
  });
});

describe('omnibar', () => {
  const view = (id: string, more = {}) => ({ id, label: id, order: 1, component: () => null, ...more }) as unknown as ViewContribution;
  const commands = commandsOf([view('para-tasks'), view('wealth-cashflow'), view('mine', { commands: [{ verb: 'find scope', shortcut: 'fs', does: 'find' }] })]);

  it('reads a verb or its short form and the text after it', () => {
    expect(readCommand('> add expense 12.50 lunch', commands)).toMatchObject({ command: { view: 'wealth-cashflow' }, rest: '12.50 lunch' });
    expect(readCommand('fs probe', commands)).toMatchObject({ command: { view: 'mine', does: 'find' }, rest: 'probe' });
    expect(readCommand('add expenses', commands)).toBeNull();
    expect(readCommand('atlas', commands)).toBeNull();
    expect(matchingCommands('add', commands).map((one) => one.verb)).toEqual(['add task', 'add expense']);
  });

  it('knows addresses of other systems', () => {
    expect(addressPath('audit://acme/F-12')).toBe('approvals?artifact=audit%3A%2F%2Facme%2FF-12');
    expect(addressPath(' noesis://span/d3c0#24-51 ')).toBe('dossiers?span=noesis%3A%2F%2Fspan%2Fd3c0%2324-51');
    for (const wrong of ['noesis://span/d3c0', 'noesis://span/d3c0#51-24', 'noesis://span/#1-2', 'noesis://span/%E0%A4%A#1-2']) expect(addressPath(wrong)).toBeNull();
    expect(addressPath('https://example.org')).toBeNull();
  });
});
