'use client';
import { useEffect, useRef, useState } from 'react';
import { findOptions, type FinderOption } from '@/lib/select-finder';

const SHOWN = 6;

/**
 * A "type to find" box for a long dropdown.
 *
 * Put it directly after a `<select>` that lists people (staff, students, books…). When the
 * list is short it draws nothing. Past `minOptions` entries it shows a small search box under
 * the dropdown: type part of a name or a GR number, and the matches appear as buttons; press
 * Enter for the first or click any of them, and the dropdown is set to it. The dropdown itself
 * is untouched, so it still works on its own and is still what the form sends.
 *
 * It finds its dropdown by `htmlFor` (an id), or else takes the nearest one before itself (then
 * after). It goes after the dropdown, not before: inside a `<label>` the first field is the one
 * the label names, and that must stay the dropdown.
 */
export function SelectFinder({ htmlFor, minOptions = 12, placeholder = 'Long list? Type a name to find…' }: { htmlFor?: string; minOptions?: number; placeholder?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const select = useRef<HTMLSelectElement | null>(null);
  const [options, setOptions] = useState<FinderOption[]>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const start = anchor.current;
    if (!start) return;
    let found: HTMLSelectElement | null = htmlFor ? (document.getElementById(htmlFor) as HTMLSelectElement | null) : null;
    for (let el = start.previousElementSibling; !found && el; el = el.previousElementSibling) {
      found = el instanceof HTMLSelectElement ? el : el.querySelector('select');
    }
    for (let el = start.nextElementSibling; !found && el; el = el.nextElementSibling) {
      found = el instanceof HTMLSelectElement ? el : el.querySelector('select');
    }
    if (!(found instanceof HTMLSelectElement)) return;
    select.current = found;
    const read = () => setOptions([...found.options].map((o) => ({ value: o.value, label: o.text.trim(), disabled: o.disabled })));
    read();
    // The list can change under us (a class is picked and its students arrive).
    const watcher = new MutationObserver(read);
    watcher.observe(found, { childList: true, subtree: true, characterData: true });
    return () => watcher.disconnect();
  }, [htmlFor]);

  const choose = (value: string) => {
    const el = select.current;
    if (!el) return;
    // Set through the element's own setter so the form library sees a real change.
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    setQuery('');
    el.focus();
  };

  const real = options.filter((o) => o.value !== '' && !o.disabled);
  const matches = findOptions(options, query);
  const show = real.length > minOptions;

  return (
    <span ref={anchor} className={show ? 'block space-y-1' : 'hidden'} data-not-work data-testid="select-finder">
      {show && (
        <>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // Enter here picks a name; it must not send the form.
              e.preventDefault();
              if (matches[0]) choose(matches[0].value);
            }}
            placeholder={placeholder}
            aria-label="Quick find in the list above"
            autoComplete="off"
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {query.trim() !== '' && (
            <span className="flex flex-wrap items-center gap-1 text-xs" role="group" aria-label="Matches">
              {matches.slice(0, SHOWN).map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => choose(o.value)}
                  className="rounded-full border bg-background px-2 py-0.5 hover:bg-accent"
                  data-testid="select-finder-match"
                >
                  {o.label}
                </button>
              ))}
              {matches.length > SHOWN && <span className="text-muted-foreground">and {matches.length - SHOWN} more — keep typing</span>}
              {matches.length === 0 && <span className="text-muted-foreground">No one by that name in this list.</span>}
            </span>
          )}
        </>
      )}
    </span>
  );
}
