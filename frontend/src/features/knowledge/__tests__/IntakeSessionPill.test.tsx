import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IntakeSessionPill } from '../IntakeSessionPill';
import { createIntakeSession } from '../intakeModes';
import { getIntakeSessionById, resetIntakeSessionStore, startIntakeSession } from '../useIntakeSession';

beforeEach(() => {
  resetIntakeSessionStore();
});

afterEach(() => {
  cleanup();
  resetIntakeSessionStore();
});

describe('IntakeSessionPill', () => {
  it('renders a calm, non-blinking pill with mode, remaining time, and active d<NNN> packs', () => {
    const session = {
      ...createIntakeSession({
        mode: 'exploration',
        durationMinutes: 90,
        decimalPacks: ['d330', 'd340'],
        sessionId: 'sess-exp-1',
      }),
      remainingSeconds: 52 * 60,
    };

    render(<IntakeSessionPill session={session} />);
    const pill = screen.getByTestId('intake-session-pill');
    expect(pill).toHaveTextContent('Exploration · 52m left · d330, d340');
    // Calm styling: never uses blinking / pulse animations.
    expect(pill.className).not.toMatch(/animate-(pulse|ping|bounce)/);
    expect(pill.innerHTML).not.toMatch(/animate-(pulse|ping|bounce)/);
  });

  it('supports 1-click Pause / Resume, Promote to Deep Research (child via originSessionId), and Park to Context (Alt+Shift+S)', () => {
    const parent = startIntakeSession({
      mode: 'awareness',
      durationMinutes: 30, // clamped to 15m hard cap
      decimalPacks: ['d070', 'd330'],
      sessionId: 'sess-aware-parent',
    });
    expect(parent.durationMinutes).toBe(15);

    const keydownSpy = vi.fn();
    window.addEventListener('keydown', keydownSpy);

    render(<IntakeSessionPill />);
    const pill = screen.getByTestId('intake-session-pill');
    expect(pill).toHaveTextContent('Awareness · 15m left · d070, d330');
    expect(pill).toHaveTextContent('15m cap');

    // 1. Pause -> Resume
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('Paused');
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();

    // 2. Promote to Deep Research spawns child linked via originSessionId without mutating parent
    fireEvent.click(screen.getByRole('button', { name: 'Promote to Deep Research' }));
    const childPill = screen.getByTestId('intake-session-pill');
    expect(childPill).toHaveTextContent('Deep Research · 120m left · d070, d330');
    expect(childPill).toHaveAttribute('data-origin-session-id', 'sess-aware-parent');
    expect(childPill).toHaveTextContent('from Awareness');

    const storedParent = getIntakeSessionById('sess-aware-parent');
    expect(storedParent?.mode).toBe('awareness');
    expect(storedParent?.durationMinutes).toBe(15);
    expect(storedParent?.hardCapMinutes).toBe(15);

    // 3. Park to Context dispatches Alt+Shift+S and marks session parked
    fireEvent.click(screen.getByRole('button', { name: 'Park to Context' }));
    expect(screen.getByTestId('intake-session-pill')).toHaveTextContent('Parked');
    expect(keydownSpy).toHaveBeenCalled();
    const lastEvent = keydownSpy.mock.calls.at(-1)![0] as KeyboardEvent;
    expect(lastEvent.altKey).toBe(true);
    expect(lastEvent.shiftKey).toBe(true);
    expect(lastEvent.code).toBe('KeyS');

    window.removeEventListener('keydown', keydownSpy);
  });

  it('launches an auto-routed session from the idle /intake switcher', () => {
    render(<IntakeSessionPill />);
    fireEvent.change(screen.getByLabelText('Quick /intake prompt'), {
      target: { value: 'Morning brief across d330 macro watches' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start intake' }));

    const pill = screen.getByTestId('intake-session-pill');
    expect(pill).toHaveTextContent('Awareness · 15m left · d330');
    expect(pill).toHaveTextContent('15m cap');
  });
});
