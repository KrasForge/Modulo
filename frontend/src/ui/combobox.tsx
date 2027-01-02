import * as React from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from './command';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

export interface ComboboxOption {
  value: string;
  label: string;
  keywords?: string[];
  disabled?: boolean;
}

export interface ComboboxProps {
  options: readonly ComboboxOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Show the search input inside the popover. Defaults to true when there are more than 6 options. */
  searchable?: boolean;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'data-testid'?: string;
  className?: string;
  contentClassName?: string;
  align?: 'start' | 'center' | 'end';
}

/**
 * Canonical shadcn/ui Combobox built on Popover + Command.
 * Replaces raw OS-native `<select>` elements with a themed, keyboard-accessible,
 * optionally searchable picker that handles empty-string option values cleanly.
 */
export const Combobox = React.forwardRef<HTMLButtonElement, ComboboxProps>(
  (
    {
      options,
      value,
      onValueChange,
      placeholder = 'Select…',
      searchPlaceholder = 'Search…',
      emptyText = 'No matches.',
      searchable,
      disabled,
      id,
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
      'aria-describedby': ariaDescribedBy,
      'data-testid': dataTestId,
      className,
      contentClassName,
      align = 'start',
    },
    ref,
  ) => {
    const [open, setOpen] = React.useState(false);
    const list = React.useRef<HTMLDivElement>(null);
    const selected = options.find((opt) => opt.value === value);
    const showSearch = searchable ?? options.length > 6;

    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={ref}
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            aria-describedby={ariaDescribedBy}
            data-testid={dataTestId}
            disabled={disabled}
            className={cn(
              'h-9 justify-between gap-2 border-border-strong bg-surface-2 px-3 font-normal text-foreground hover:bg-surface-2/80',
              'coarse:h-12 coarse:text-[15px]',
              !selected && 'text-muted-foreground',
              className,
            )}
          >
            <span className="min-w-0 truncate">{selected ? selected.label : placeholder}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align={align}
          className={cn('w-[--radix-popover-trigger-width] min-w-[12rem] p-0', contentClassName)}
          onOpenAutoFocus={(event) => {
            if (showSearch) return;
            // Without a search field nothing in the list takes the focus, and the arrow keys would do nothing.
            event.preventDefault();
            list.current?.focus();
          }}
        >
          <Command
            ref={list}
            className="outline-none"
            defaultValue={selected ? `${selected.label} ${selected.value}` : undefined}
          >
            {showSearch && <CommandInput placeholder={searchPlaceholder} className="h-8 text-xs" />}
            <CommandList>
              <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                {emptyText}
              </CommandEmpty>
              <CommandGroup>
                {options.map((option) => {
                  const isSelected = option.value === value;
                  return (
                    <CommandItem
                      key={option.value === '' ? '__empty__' : option.value}
                      value={`${option.label} ${option.value}`}
                      keywords={option.keywords}
                      disabled={option.disabled}
                      onSelect={() => {
                        onValueChange(option.value);
                        setOpen(false);
                      }}
                      className="text-xs"
                    >
                      <Check
                        className={cn('size-3.5 shrink-0', isSelected ? 'opacity-100 text-primary' : 'opacity-0')}
                        aria-hidden="true"
                      />
                      <span className="truncate">{option.label}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    );
  },
);
Combobox.displayName = 'Combobox';
