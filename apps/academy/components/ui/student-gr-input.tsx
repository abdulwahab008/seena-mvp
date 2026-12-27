'use client';
import { forwardRef, useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFieldError } from './field-errors';
import { describeStudent, grQuery, NO_LOOKUP, type GrLookup, type GrStudent } from '@/lib/students/gr-lookup';
import { lookupStudentByGr } from '@/lib/students/gr-lookup-actions';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'> & { 'data-testid'?: string };

/** Sets the box's value the way typing does, so react-hook-form and controlled inputs both hear it. */
function typeInto(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * A GR number box that says whose number it is (audit UX-08).
 *
 * It is a plain text box with a name, so it drops into react-hook-form (`{...register('grNumber')}`),
 * a controlled form or `<SpecForm>` (`type: 'student'`) without changing what the form sends. As the
 * number is typed, the line under it names the student and class, or says that no student has
 * that number, before the form is sent. When nothing matches exactly, students whose GR number
 * starts with the text or whose name contains it are listed under the box: the arrows and Enter
 * (or a click) put that student's GR number in the box, Escape closes the list. So a name can be
 * typed where the number is not known.
 *
 * The lookup reads with the signed-in person's own access, with the rule the forms' actions use
 * (exact GR number, not deleted), so the line and the save agree.
 */
export const StudentGrInput = forwardRef<HTMLInputElement, Props>(function StudentGrInput(
  { id: idProp, className, onChange, onKeyDown, onFocus, onBlur, 'aria-describedby': describedBy, 'data-testid': testIdProp, autoComplete = 'off', ...rest },
  forwarded,
) {
  const autoId = useId();
  const id = idProp ?? `gr-${autoId.replace(/:/g, '')}`;
  const testId = testIdProp ?? id;
  // Inside a FieldErrorsScope, the message for this field's name goes under it (audit UX-08).
  const field = useFieldError(rest.name, id);
  const whoId = `${id}-who`;
  const listId = `${id}-list`;

  const inner = useRef<HTMLInputElement | null>(null);
  const setRefs = useCallback(
    (el: HTMLInputElement | null) => {
      inner.current = el;
      if (typeof forwarded === 'function') forwarded(el);
      else if (forwarded) forwarded.current = el;
    },
    [forwarded],
  );

  const initial = String(rest.value ?? rest.defaultValue ?? '');
  const [text, setText] = useState(initial);
  const [answer, setAnswer] = useState<{ q: string; result: GrLookup }>({ q: '', result: NO_LOOKUP });
  const [focused, setFocused] = useState(false);
  const [listShut, setListShut] = useState(false);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);

  // A form can set the box without a keystroke: react-hook-form's reset() writes the value
  // straight in and re-renders, and a native form reset re-renders nothing. Both are caught here.
  // No dependency list on purpose: the box's value is not React state, so the check runs after
  // every render, and it sets state only when the two differ.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const v = inner.current?.value ?? '';
    if (v !== text) setText(v);
  });
  useEffect(() => {
    const form = inner.current?.form;
    if (!form) return;
    const onReset = () => window.setTimeout(() => setText(inner.current?.value ?? ''), 0);
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, []);

  const q = grQuery(text);
  useEffect(() => {
    if (!q) return;
    const n = ++seq.current;
    const t = window.setTimeout(() => {
      lookupStudentByGr(q).then(
        (result) => {
          if (n !== seq.current) return;
          setAnswer({ q, result });
          setActive(-1);
        },
        () => {
          if (n === seq.current) setAnswer({ q, result: NO_LOOKUP });
        },
      );
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const settled = q !== null && answer.q === q;
  const exact = settled ? answer.result.exact : null;
  const matches = settled && !exact ? answer.result.matches : [];
  const listOpen = focused && !listShut && matches.length > 0;

  const choose = (s: GrStudent) => {
    const el = inner.current;
    if (!el) return;
    typeInto(el, s.gr);
    setText(s.gr);
    setAnswer({ q: s.gr, result: { exact: s, matches: [] } });
    setActive(-1);
    el.focus();
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    setText(e.target.value);
    setListShut(false);
    field.clear();
    onChange?.(e);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || matches.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setListShut(false);
      const last = matches.length - 1;
      setActive((a) => (e.key === 'ArrowDown' ? (a >= last ? 0 : a + 1) : a <= 0 ? last : a - 1));
    } else if (e.key === 'Enter' && listOpen) {
      // The text is not anyone's GR number, so sending the form would only bring back "No student
      // has that GR number". Enter takes the student the arrows chose, or the first.
      e.preventDefault();
      const pick = matches[active >= 0 ? active : 0];
      if (pick) choose(pick);
    } else if (e.key === 'Escape' && listOpen) {
      // Close the list, not the dialog the form may be in.
      e.preventDefault();
      e.stopPropagation();
      setListShut(true);
      setActive(-1);
    }
  };

  let line: ReactNode = null;
  if (exact) {
    line = (
      <span className="inline-flex items-center gap-1 text-success" data-testid={`${testId}-who`} data-gr={exact.gr}>
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {describeStudent(exact)}
      </span>
    );
  } else if (settled) {
    line = (
      <span className={matches.length ? 'text-muted-foreground' : 'text-destructive'} data-testid={`${testId}-none`}>
        {matches.length
          ? `No student has GR number “${q}”. ${matches.length === 1 ? 'One student matches' : `${matches.length} students match`}: choose below.`
          : `No student has GR number “${q}”, and no name matches it.`}
      </span>
    );
  }

  return (
    <div className="relative">
      <input
        {...rest}
        ref={setRefs}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listOpen}
        aria-controls={listOpen ? listId : undefined}
        aria-activedescendant={listOpen && active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={[describedBy, whoId, field.message ? `${id}-error` : undefined].filter(Boolean).join(' ')}
        aria-invalid={rest['aria-invalid'] ?? field.invalid}
        autoComplete={autoComplete}
        data-testid={testIdProp}
        className={cn(
          'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          setActive(-1);
          onBlur?.(e);
        }}
      />
      {listOpen && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Students who match"
          className="absolute start-0 top-full z-50 mt-1 max-h-64 w-full min-w-[16rem] overflow-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
        >
          {matches.map((s, i) => (
            <li
              key={s.gr}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              data-testid={`${testId}-option-${s.gr}`}
              className={cn('cursor-pointer rounded-sm px-2 py-1.5', i === active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60')}
              // Keep the focus in the box, so its blur does not close the list before the click lands.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
            >
              <span className="font-medium">{s.name}</span>
              <span className="text-muted-foreground">
                {' '}
                · GR {s.gr}
                {s.className ? ` · ${s.className}` : ''}
                {s.status !== 'active' ? ` · ${s.status.replace(/_/g, ' ')}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p id={whoId} aria-live="polite" className="mt-1 min-h-4 text-xs">
        {line}
      </p>
      {field.node}
    </div>
  );
});
