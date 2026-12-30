import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { EntryPopover, EntryPopoverBody } from '../EntryPopover';

it('limits the height of the element that scrolls, not only of its frame', () => {
  render(<EntryPopover open onOpenChange={() => {}} title="Entry"><EntryPopoverBody>Long content</EntryPopoverBody></EntryPopover>);
  const viewport = screen.getByText('Long content').closest('[data-radix-scroll-area-viewport]');
  expect(viewport?.parentElement).toHaveClass('max-h-[calc(88vh-3.5rem)]', '[&>[data-radix-scroll-area-viewport]]:max-h-[inherit]');
});
