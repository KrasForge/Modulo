import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { TooltipProvider } from '@/ui';
import { defaultState, type CanvasState } from '../canvasStore';
import { CanvasView } from '../CanvasView';

vi.mock('../useCanvasState', () => ({
  useCanvasState: () => {
    const [state, setState] = useState<CanvasState>(() => defaultState());
    return {
      state,
      setState,
      ready: true,
      error: undefined,
      legacy: false,
      version: 1,
      status: 'ready' as const,
      conflict: undefined,
      retry: vi.fn(),
      resolve: vi.fn(),
      importLegacy: vi.fn(),
      exportRecovery: vi.fn(),
    };
  },
}));

const sampleNotes = [
  { id: 1, title: 'Architecture Notes', content: 'Spatial reasoning layout', tags: [{ id: 't1', name: 'design' }] },
  { id: 2, title: 'Research Links', content: 'Key references', tags: [] },
];

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const renderCanvas = () =>
  render(
    <TooltipProvider>
      <CanvasView notes={sampleNotes} onOpenNote={vi.fn()} />
    </TooltipProvider>,
  );

describe('CanvasView empty-canvas quick actions', () => {
  it('opens the note picker when clicking the empty-state Add note button', () => {
    renderCanvas();
    const buttons = screen.getAllByRole('button', { name: /Add note/i });
    // Second button is the primary CTA inside the empty canvas overlay
    const emptyAddNote = buttons[buttons.length - 1];
    fireEvent.pointerDown(emptyAddNote, { button: 0, pointerId: 1 });
    fireEvent.click(emptyAddNote);
    expect(screen.getByPlaceholderText(/Search notes to drop on board/i)).toBeTruthy();
  });

  it('creates a sticky text card when clicking New sticky card in an empty canvas', () => {
    renderCanvas();
    const btn = screen.getByRole('button', { name: /New sticky card/i });
    fireEvent.pointerDown(btn, { button: 0, pointerId: 1 });
    fireEvent.click(btn);
    expect(screen.getByPlaceholderText(/Write an idea, annotation, or checklist/i)).toBeTruthy();
    expect(screen.queryByText('Spatial canvas')).toBeNull();
  });

  it('creates a group frame when clicking Add group in an empty canvas', () => {
    renderCanvas();
    const btn = screen.getByRole('button', { name: /Add group/i });
    fireEvent.pointerDown(btn, { button: 0, pointerId: 1 });
    fireEvent.click(btn);
    expect(screen.getByDisplayValue('Group')).toBeTruthy();
    expect(screen.queryByText('Spatial canvas')).toBeNull();
  });
});
