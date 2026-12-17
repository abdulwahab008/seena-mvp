'use client';
import { useEffect, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { filterUrl, shouldApplyOnChange, shouldApplyOnClear } from '@/lib/list-controls';

/**
 * Put this inside a filter bar (`<form method="get">`) and the list follows the filters as they
 * are changed: picking a class, ticking a box or choosing a date applies at once, with no
 * second press on Show, and emptying a search box brings the whole list back. The form's own button stays, so typing in a search box and pressing
 * Enter works as before, and so does a browser without scripts.
 *
 * The page is not reloaded: the list is fetched again and swapped in, so what has been typed
 * in the other fields and the place on the page are kept.
 */
export function AutoSubmit() {
  const ref = useRef<HTMLSpanElement>(null);
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const onEdit = (event: Event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement)) return;
      const field = {
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type'),
        value: 'value' in el ? String((el as HTMLInputElement).value) : '',
        dateField: el.hasAttribute('data-date-field'),
        optedOut: el.hasAttribute('data-no-auto-submit'),
      };
      const applied = new URLSearchParams(window.location.search).get(el.getAttribute('name') ?? '');
      if (event.type === 'input' ? !shouldApplyOnClear(field, applied) : !shouldApplyOnChange(field)) return;
      // A filter bar that still needs something filled in waits for it, as its button would.
      if (!form.checkValidity()) return;
      const entries: [string, string][] = [];
      new FormData(form).forEach((value, key) => {
        if (typeof value === 'string') entries.push([key, value]);
      });
      const href = filterUrl(form.getAttribute('action'), window.location.href, entries);
      startTransition(() => router.push(href, { scroll: false }));
    };
    form.addEventListener('change', onEdit);
    form.addEventListener('input', onEdit);
    return () => {
      form.removeEventListener('change', onEdit);
      form.removeEventListener('input', onEdit);
    };
  }, [router]);

  return (
    <span ref={ref} role="status" aria-live="polite" data-testid="filters-updating" className="self-center text-xs text-muted-foreground">
      {pending ? 'Updating…' : ''}
    </span>
  );
}
