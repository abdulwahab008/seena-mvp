'use client';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { findOptions } from '@/lib/select-finder';
import { useFieldError } from './field-errors';

export type PickerOption = {
  value: string;
  /** What is shown and searched: a name, with a GR number or role after it where that helps. */
  label: string;
  /** Extra words shown after the label in the list only (for example "busy: 9-A"). Not searched. */
  hint?: ReactNode;
  testId?: string;
  disabled?: boolean;
};

/**
 * A dropdown of people that can be searched (audit UX-08).
 *
 * It looks and opens like the other dropdowns, but the open list has a search box on top:
 * type part of a name or a GR number and only the matches stay, Enter takes the first (or the
 * one the arrow keys moved to), Escape closes it. A letter typed on the closed dropdown opens
 * it with that letter already in the box. The list keeps every entry when nothing is typed,
 * so a short list works exactly as before.
 *
 * Use it in place of `<Select>` wherever the list is of people (staff, students, sign-ins),
 * which can run to hundreds. A plain `<select>` gets the same help from `<SelectFinder>`.
 *
 * The entries are `role="option"` with the label as their name, and the button carries
 * `data-testid`, so a test drives it as it drove the Radix dropdown: click the button, click
 * the option. With `name`, a hidden field carries the value in a plain form post.
 */
export function PersonPicker({
  id,
  value,
  onValueChange,
  options,
  placeholder = 'Choose…',
  searchPlaceholder = 'Type a name to find…',
  disabled = false,
  className,
  name,
  'aria-label': ariaLabel,
  'data-testid': testId,
}: {
  id?: string;
  value: string | undefined;
  onValueChange: (value: string) => void;
  options: readonly PickerOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  /** Width and spacing of the whole control (for example `w-72`); the button fills it. */
  className?: string;
  name?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}) {
  const listId = useId();
  // Inside a FieldErrorsScope, the message for this field's name goes under it (audit UX-08).
  const field = useFieldError(name, id);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const selected = options.find((o) => o.value === value);
  const shown = useMemo(() => (query.trim() ? findOptions(options, query) : options.filter((o) => !o.disabled)), [options, query]);

  const openWith = (typed: string) => {
    if (disabled) return;
    setQuery(typed);
    const at = typed ? 0 : Math.max(0, options.filter((o) => !o.disabled).findIndex((o) => o.value === value));
    setActive(at);
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (refocus) button.current?.focus();
  };
  const choose = (option: PickerOption | undefined) => {
    if (!option || option.disabled) return;
    field.clear();
    onValueChange(option.value);
    close(true);
  };

  // Focus the box when the list opens; keep the entry the arrows are on in view.
  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, shown]);

  // A press anywhere else closes the list, as with any dropdown.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (wrapper.current?.contains(e.target as Node)) return;
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openWith('');
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openWith(e.key);
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Inside a dialog, Escape and Enter belong to this list and not to the dialog or its form.
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setActive(e.key === 'Home' ? 0 : shown.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      choose(shown[active] ?? shown[0]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  return (
    <div ref={wrapper} className={cn('relative', className)}>
      <button
        ref={button}
        id={field.id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-invalid={field.invalid}
        aria-describedby={field.describedBy()}
        data-testid={testId}
        data-value={value ?? ''}
        disabled={disabled}
        onClick={() => (open ? close(false) : openWith(''))}
        onKeyDown={onButtonKey}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-start text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={cn('line-clamp-1', !selected && 'text-muted-foreground')}>{selected ? selected.label : placeholder}</span>
        <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
      </button>
      {name !== undefined && <input type="hidden" name={name} value={value ?? ''} />}
      {field.node}
      {open && (
        <div className="absolute start-0 top-full z-50 mt-1 w-full min-w-[16rem] rounded-md border bg-card text-card-foreground shadow-md">
          <div className="border-b p-1.5">
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onSearchKey}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              aria-controls={listId}
              aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
              autoComplete="off"
              className="h-9 w-full rounded-sm border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              data-testid={testId ? `${testId}-search` : undefined}
            />
          </div>
          <ul ref={list} id={listId} role="listbox" aria-label={ariaLabel ?? placeholder} className="max-h-72 overflow-y-auto p-1">
            {shown.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">Nothing matches “{query.trim()}”.</li>}
            {shown.map((o, i) => (
              <li
                key={o.value}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={o.value === value}
                data-testid={o.testId}
                // Keep the focus in the search box; the choice is made on click.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(o)}
                className={cn(
                  'relative flex cursor-default select-none items-center rounded-sm py-1.5 ps-8 pe-2 text-sm outline-none',
                  i === active && 'bg-muted',
                )}
              >
                {o.value === value && (
                  <span className="absolute start-2 flex h-3.5 w-3.5 items-center justify-center">
                    <Check className="h-4 w-4" aria-hidden />
                  </span>
                )}
                <span>
                  {o.label}
                  {o.hint}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
