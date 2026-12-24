import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { EMPTY_PARA, type ParaData } from '../../para';
import { emptyElectronicsData, type ElectronicsData } from '../../electronicsWorkbench';
import { emptyFinance, type FinanceData, type Transaction } from '../../finance';

const box = vi.hoisted(() => ({ para: null as unknown, notes: null as unknown, parts: null as unknown, money: null as unknown, toast: vi.fn(), add: vi.fn(), waiting: [] as unknown[], views: new Set<() => void>() }));
const useBox = (key: 'para' | 'notes' | 'parts' | 'money') => {
  const [, draw] = useState(0);
  // Every part of the page sees a change, as with the shared record.
  useEffect(() => { const redraw = () => draw((n) => n + 1); box.views.add(redraw); return () => { box.views.delete(redraw); }; }, []);
  const set = (next: unknown) => { box[key] = typeof next === 'function' ? next(box[key]) : next; box.views.forEach((redraw) => redraw()); return true; };
  return [box[key], set] as const;
};
vi.mock('../../useParaStore', () => ({ useParaStore: () => [...useBox('para'), true] }));
vi.mock('../../useElectronicsStore', () => ({ useElectronicsStore: () => [...useBox('parts'), true] }));
vi.mock('../../useFinance', () => ({ useFinance: () => { const [data, persist] = useBox('money'); return { status: 'open', data, persist }; } }));
vi.mock('../../plugins/useDurableRecord', () => ({ useDurableRecord: () => { const [value, set] = useBox('notes'); return { value, set }; } }));
vi.mock('../captureQueue', () => ({ CAPTURES_EVENT: 'captures', captureQueue: () => ({ add: box.add, waiting: box.waiting }) }));
vi.mock('@/ui', async () => ({ ...await vi.importActual<object>('@/ui'), useToast: () => ({ toast: box.toast }) }));
import { TriageView } from '../TriageView';
import { findPart, readPartCode, stockPart, unstockPart } from '../partCode';
import { amountsIn, paymentsFor } from '../receiptMatch';

const para = () => box.para as ParaData;
const money = () => box.money as FinanceData;
const parts = () => box.parts as ElectronicsData;
const tx = (id: string, amount: number, date: string, more: Partial<Transaction> = {}): Transaction =>
  ({ id, accountId: 'a', date, amount, counterparty: `Shop ${id}`, purpose: '', hash: id, business: false, receiptIds: [], ...more });
const note = { id: 9, title: 'Note nine', content: 'Total 12,90 EUR', tags: [] };
const show = () => render(<TriageView data={{ notes: [note] } as never} openNote={vi.fn()} />);
const undo = () => box.toast.mock.calls.at(-1)![0].action.props.onClick();
const row = (title: string) => screen.getByRole('group', { name: `Next step for “${title}”` });

beforeEach(() => {
  box.para = { ...EMPTY_PARA, inbox: [] };
  box.notes = { version: 1, data: { items: [] } };
  box.parts = emptyElectronicsData();
  box.money = emptyFinance();
  box.toast.mockReset(); box.add.mockReset().mockResolvedValue(undefined); box.waiting = [];
});

describe('Personal Triage', () => {
  it('shows what either page captured in one list, each once', () => {
    box.para = { ...EMPTY_PARA, inbox: [{ id: 'c1', title: 'Call the bank', kind: 'Task', capturedAt: '2026-12-02T10:00:00Z' }, { id: 'c2', title: 'Memo', kind: 'Voice', capturedAt: '2026-12-01T10:00:00Z', sourceId: 'note:8' }] };
    box.notes = { version: 1, data: { items: [{ noteId: 9, kind: 'URL', capturedAt: '2026-12-03T10:00:00Z', filed: false }, { noteId: 8, kind: 'Voice memo', capturedAt: '2026-12-01T10:00:00Z', filed: false }, { noteId: 7, kind: 'Text', capturedAt: '2026-12-01T10:00:00Z', filed: true }] } };
    show();
    expect(screen.getAllByRole('group', { name: /^Next step/ }).map((group) => group.getAttribute('aria-label'))).toEqual(['Next step for “Note nine”', 'Next step for “Call the bank”', 'Next step for “Memo”']);
  });

  it('files a capture and takes back only what that made', () => {
    box.para = { ...EMPTY_PARA, inbox: [{ id: 'c1', title: 'Call the bank', kind: 'Task', capturedAt: '2026-12-02T10:00:00Z' }] };
    show();
    fireEvent.click(within(row('Call the bank')).getByRole('button', { name: 'Task' }));
    expect(para().inbox).toEqual([]);
    expect(para().tasks.map((task) => task.title)).toEqual(['Call the bank']);
    box.para = { ...para(), tasks: [...para().tasks, { ...para().tasks[0], id: 'later', title: 'Later' }] };
    undo();
    expect(para().tasks.map((task) => task.title)).toEqual(['Later']);
    expect(para().inbox.map((item) => item.id)).toEqual(['c1']);
  });

  it('keeps the note of a capture with the resource it becomes, and marks it filed', () => {
    box.notes = { version: 1, data: { items: [{ noteId: 9, kind: 'URL', capturedAt: '2026-12-03T10:00:00Z', filed: false }] } };
    show();
    fireEvent.click(within(row('Note nine')).getByRole('button', { name: 'Resource' }));
    expect(para().resources[0]).toMatchObject({ title: 'Note nine', noteId: 9 });
    expect(box.notes).toMatchObject({ data: { items: [{ filed: true }] } });
    undo();
    expect(para().resources).toEqual([]);
    expect(box.notes).toMatchObject({ data: { items: [{ filed: false }] } });
  });

  it('photographs a receipt and adds it to the payment with the same amount', async () => {
    box.money = { ...emptyFinance(), transactions: [tx('new', -40, '2026-12-20'), tx('fits', -12.9, '2026-12-01'), tx('has', -12.9, '2026-12-02', { receiptIds: [3] }), tx('in', 12.9, '2026-12-03')] };
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Receipt' }));
    const photo = new File(['x'], 'receipt.jpg', { type: 'image/jpeg' });
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [photo] } });
    fireEvent.change(screen.getByLabelText('What is it?'), { target: { value: 'Lunch' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Capture' }));
    await waitFor(() => expect(box.add).toHaveBeenCalledWith(expect.objectContaining({ title: 'Lunch', text: 'Lunch', kind: 'Receipt' }), photo));
    // What the queue does once the server has it.
    cleanup();
    box.para = { ...EMPTY_PARA, inbox: [{ id: 'c1', title: 'Lunch', kind: 'Receipt', capturedAt: '2026-12-20T10:00:00Z', sourceId: 'note:9' }] };
    show();
    fireEvent.click(within(row('Lunch')).getByRole('button', { name: 'Add to a payment' }));
    const offered = within(screen.getByRole('group', { name: 'Payments without a receipt' })).getAllByRole('button');
    expect(offered.map((button) => button.textContent)).toEqual(['2026-12-01 · Shop fits12.90 · same amount', '2026-12-20 · Shop new40.00']);
    fireEvent.click(offered[0]);
    expect(money().transactions[1].receiptNoteIds).toEqual([9]);
    expect(para().inbox).toEqual([]);
    undo();
    expect(money().transactions[1].receiptNoteIds).toEqual([]);
    expect(para().inbox).toHaveLength(1);
  });

  it('counts a bag of parts into the stock, and out again on undo', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Part' }));
    fireEvent.change(screen.getByLabelText('Part number or code'), { target: { value: '{pbn:X,pm:NE5532DR,qty:25}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Capture' }));
    fireEvent.click(within(row('{pbn:X,pm:NE5532DR,qty:25}')).getByRole('button', { name: 'Put in stock' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(parts().parts).toMatchObject([{ manufacturerPart: 'NE5532DR', quantity: 25 }]);
    expect(para().inbox).toEqual([]);
    undo();
    expect(parts().parts).toEqual([]);
    expect(para().inbox).toHaveLength(1);
  });

  it('keeps the file in the form when the device cannot save it', async () => {
    box.add.mockRejectedValue(new Error('No space left.'));
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Receipt' }));
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'r.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Capture' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No space left.');
    expect(screen.getByText('r.jpg is ready.')).toBeInTheDocument();
    expect(para().inbox).toEqual([]);
  });

  it('tells what still waits on this device and why something was refused', () => {
    const waiting = { text: '', kind: 'Receipt', capturedAt: '2026-12-20T10:00:00Z', file: {} };
    box.waiting = [{ ...waiting, id: 'a', title: 'Lunch' }, { ...waiting, id: 'b', title: 'Taxi', refused: 'File type not allowed: image/x' }];
    show();
    expect(screen.getByText('Waits for the server')).toBeInTheDocument();
    expect(screen.getByText('File type not allowed: image/x')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '“Taxi” was refused' })).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('labels and amounts', () => {
  it('reads the codes of the usual distributors', () => {
    expect(readPartCode('[)>\x1e06\x1dPUSER\x1d1PLM358DR\x1dQ100\x1d11K1\x1e\x04')).toEqual({ mpn: 'LM358DR', quantity: 100 });
    expect(readPartCode('{pbn:P1,pc:C7426,pm:NE5532DR,qty:20}')).toEqual({ mpn: 'NE5532DR', quantity: 20 });
    expect(readPartCode(' TL072 ')).toEqual({ mpn: 'TL072' });
    expect(readPartCode('[)>\x1e06\x1dbroken').mpn).toContain('broken');
  });
  it('adds to a known part, and never takes out more than there is', () => {
    const once = stockPart(emptyElectronicsData(), 'TL072', 3);
    const twice = stockPart(once, 'tl072', 2);
    expect(twice.parts).toHaveLength(1);
    expect(findPart(twice, 'TL072')?.quantity).toBe(5);
    expect(unstockPart(twice, 'TL072', 9, false).parts[0].quantity).toBe(0);
    expect(unstockPart(twice, 'TL072', 3, true).parts[0].quantity).toBe(2);
  });
  it('finds amounts in both notations', () => {
    expect([...amountsIn('a 1.299,00 b 12.90 c 3 d 2026')]).toEqual([1299, 12.9]);
    expect(paymentsFor([tx('a', -5, '2026-01-01'), tx('b', -6, '2026-01-02')], '', 'shop a').map((one) => one.id)).toEqual(['a']);
  });
});
