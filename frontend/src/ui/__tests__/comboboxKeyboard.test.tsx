import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, expect, it, vi } from 'vitest';
import { Combobox } from '../combobox';

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});

it('a short list without a search field is chosen from with the arrow keys', async () => {
  const user = userEvent.setup();
  const onValueChange = vi.fn();
  render(<Combobox aria-label="Status" value="b" onValueChange={onValueChange}
    options={['a', 'b', 'c'].map((value) => ({ value, label: value.toUpperCase() }))} />);
  await user.tab();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('option', { name: 'C' })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}'); // from the value that is set
  expect(onValueChange).toHaveBeenCalledWith('c');
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveFocus();
});
