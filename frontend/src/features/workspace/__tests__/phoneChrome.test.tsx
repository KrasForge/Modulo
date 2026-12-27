import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhoneBottomNav } from '../mobile/PhoneChrome';
import { PHONE_HUBS } from '../mobile/phoneNav';
import { startMobileViewport } from '../../../services/mobileViewport';

describe('PhoneBottomNav', () => {
  it('holds five of the six hubs with the inbox in the middle, and marks the open one', async () => {
    const onSelect = vi.fn();
    render(<PhoneBottomNav items={PHONE_HUBS} activeId="knowledge" onSelect={onSelect} counts={{ inbox: 3 }} />);
    // Icons alone are unreadable without hover to explain them.
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent))
      .toEqual(['Time & Tasks', 'Knowledge', 'Inbox, 3 waiting', 'Media', 'Life']);
    expect(screen.getByRole('button', { name: 'Knowledge' })).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByRole('button', { name: 'Life' }));
    expect(onSelect).toHaveBeenCalledWith('life');
  });

  it('is hidden while the soft keyboard is up', () => {
    render(<PhoneBottomNav items={PHONE_HUBS} activeId="work" onSelect={vi.fn()} />);
    // The CSS rule keys off this attribute; losing it silently parks the bar
    // on top of the keyboard.
    expect(screen.getByRole('navigation', { name: 'Primary' })).toHaveAttribute('data-hide-on-keyboard');
  });
});

describe('startMobileViewport', () => {
  const listeners = new Map<string, Set<() => void>>();
  let stop: (() => void) | undefined;

  const stubViewport = (height: number, offsetTop = 0) => {
    const viewport = {
      height,
      offsetTop,
      addEventListener: (type: string, handler: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(handler);
      },
      removeEventListener: (type: string, handler: () => void) => {
        listeners.get(type)?.delete(handler);
      },
    };
    vi.stubGlobal('visualViewport', viewport);
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true, writable: true });
    return viewport;
  };

  const emit = (type: string) => {
    for (const handler of listeners.get(type) ?? []) handler();
  };

  afterEach(() => {
    stop?.();
    stop = undefined;
    listeners.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.removeAttribute('data-keyboard');
    document.documentElement.removeAttribute('style');
  });

  it('publishes the visible height, not the 100vh the browser claims', () => {
    window.innerHeight = 800;
    stubViewport(800);
    // Run the frame inline. Returning 0 mirrors the real contract closely
    // enough: the service clears its pending handle when the frame runs.
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });

    stop = startMobileViewport();

    expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('800px');
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
  });

  it('reports the keyboard inset once the viewport shrinks past browser chrome', () => {
    window.innerHeight = 800;
    const viewport = stubViewport(800);
    // Run the frame inline. Returning 0 mirrors the real contract closely
    // enough: the service clears its pending handle when the frame runs.
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
    stop = startMobileViewport();

    act(() => {
      viewport.height = 480;
      emit('resize');
    });

    expect(document.documentElement.dataset.keyboard).toBe('open');
    // In a browser the layout viewport does not move, so fixed chrome has to
    // be lifted by the full covered height.
    expect(document.documentElement.style.getPropertyValue('--keyboard-inset')).toBe('320px');

    // A 40px change is a toolbar collapsing, not a keyboard.
    act(() => {
      viewport.height = 760;
      emit('resize');
    });
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--keyboard-inset')).toBe('0px');
  });
  it('scrolls the focused field above the keyboard when it opens and when focus moves', () => {
    window.innerHeight = 800;
    const viewport = stubViewport(800);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
    const first = document.createElement('textarea');
    const second = document.createElement('input');
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    document.body.append(first, second, toggle);
    const reveals: Element[] = [];
    for (const field of [first, second, toggle]) field.scrollIntoView = function (this: Element) { reveals.push(this); };
    stop = startMobileViewport();

    first.focus();
    expect(reveals).toEqual([]);
    act(() => {
      viewport.height = 480;
      emit('resize');
    });
    expect(reveals).toEqual([first]);

    second.focus();
    toggle.focus();
    expect(reveals).toEqual([first, second]);
    first.remove(); second.remove(); toggle.remove();
  });

  it('shrinks --app-viewport-height on window resize even if visualViewport lags', () => {
    window.innerHeight = 1080;
    stubViewport(1080);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });

    stop = startMobileViewport();
    expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('1080px');

    act(() => {
      window.innerHeight = 720;
      window.dispatchEvent(new Event('resize'));
    });

    expect(document.documentElement.style.getPropertyValue('--app-viewport-height')).toBe('720px');
  });
});
