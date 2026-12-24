import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Shaders, Theme } from '@/vendor/chora';
import { message, simulator } from './simulator';

const DARK = new Set(['dark', 'bart']);
const currentTheme = (): Theme => (DARK.has(document.documentElement.dataset.theme ?? '') ? 'dark' : 'light');

interface View { setTheme(theme: Theme): void; dispose(): void; painter: { request(): void } }

/** Makes the view once the engine runs, repaints it when its size or the theme changes, and frees it. */
export function useStage<V extends View>(canvas: RefObject<HTMLCanvasElement>, make: (canvas: HTMLCanvasElement, shaders: Shaders, theme: Theme) => V) {
  const [view, setView] = useState<V>();
  const [error, setError] = useState<string>();
  const maker = useRef(make);
  useEffect(() => {
    let disposed = false;
    let made: V | undefined;
    const theme = new MutationObserver(() => made?.setTheme(currentTheme()));
    const size = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => made?.painter.request());
    simulator().then(({ shaders }) => {
      if (disposed || !canvas.current) return;
      made = maker.current(canvas.current, shaders, currentTheme());
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      size?.observe(canvas.current);
      setView(made);
    }).catch((reason: unknown) => { if (!disposed) setError(message(reason)); });
    return () => {
      disposed = true;
      theme.disconnect();
      size?.disconnect();
      made?.dispose();
    };
  }, [canvas]);
  return { view, error };
}

export interface Gestures {
  /** Moved by one finger or the mouse; `x` is where it is now. */
  drag(dx: number, dy: number, x: number, shift: boolean): void;
  zoom(factor: number, x: number, y: number): void;
  tap?(x: number, y: number): void;
  hover?(x: number, y: number): void;
}

/** Mouse, pen and touch: drag, wheel, pinch and tap, in CSS pixels from the upper left of the canvas. */
export function useGestures(canvas: RefObject<HTMLCanvasElement>, gestures: Gestures) {
  const current = useRef(gestures);
  current.current = gestures;
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const down = new Map<number, { x: number; y: number }>();
    let moved = 0;
    const place = (event: { clientX: number; clientY: number }) => {
      const box = element.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const spread = () => {
      const [a, b] = [...down.values()];
      return { size: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (!down.size) moved = 0;
      down.set(event.pointerId, place(event));
      element.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      const at = place(event);
      const before = down.get(event.pointerId);
      if (!before) { current.current.hover?.(at.x, at.y); return; }
      moved += Math.hypot(at.x - before.x, at.y - before.y);
      if (down.size === 2) {
        const was = spread();
        down.set(event.pointerId, at);
        const is = spread();
        current.current.zoom(is.size / was.size, is.x, is.y);
        return;
      }
      down.set(event.pointerId, at);
      if (down.size === 1 && moved > 4) current.current.drag(at.x - before.x, at.y - before.y, at.x, event.shiftKey);
    };
    const onUp = (event: PointerEvent) => {
      const at = down.get(event.pointerId);
      if (at && event.type === 'pointerup' && down.size === 1 && moved <= 4) current.current.tap?.(at.x, at.y);
      down.delete(event.pointerId);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = place(event);
      const lines = event.deltaMode === 1 ? 16 : 1;
      current.current.zoom(Math.exp(-Math.max(-200, Math.min(200, event.deltaY * lines)) / 400), at.x, at.y);
    };
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('wheel', onWheel);
    };
  }, [canvas]);
}
