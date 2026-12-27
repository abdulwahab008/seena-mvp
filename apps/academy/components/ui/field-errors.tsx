'use client';

import * as React from 'react';
import { placeErrors, type FieldErrors } from '@/lib/field-errors';
import { FieldMessage, fieldProps } from './field-message';

/**
 * Messages under the fields of a form built on plain state (audit UX-08).
 *
 * The form keeps its own state and calls its action as before, and hands the answer to the scope:
 *
 *   const fields = useFieldErrors();
 *   const res = await saveVehicle({ registration_no: reg, capacity });
 *   const rest = fields.take(res);       // each field's message goes under that field
 *   if (rest) toast.error(rest);         // what is left is for the form as a whole
 *
 *   <FieldErrorsForm fields={fields} onSubmit={...}>     (or <FieldErrorsScope fields={fields}> around any element)
 *     <Input name="registration_no" value={reg} onChange={...} />
 *   </FieldErrorsForm>
 *
 * Inside a scope, the shared fields (Input, Textarea, Select, DatePicker, PersonPicker,
 * StudentGrInput) show the message for their `name` under themselves, mark themselves
 * `aria-invalid` with the message read alongside, and drop the message once they are changed.
 * The cursor goes to the first field with a message. A message for a field the form does not
 * show stays with the form. Any other element uses `<FieldError name forId />` beside it and
 * `fields.aria(name, id)` on it.
 */

type Scope = {
  errors: FieldErrors;
  register: (name: string, id: string) => () => void;
  clear: (name: string) => void;
};

const FieldErrorsContext = React.createContext<Scope | null>(null);

/** What an action answers: its error, and a message for each field it refused. */
export type FieldAnswer = { error?: string | null; fieldErrors?: { [name: string]: string | undefined } } | null | undefined;

export type FieldErrorsState = {
  errors: FieldErrors;
  /** Shows each field's message under its field; returns the message left for the form, if any. */
  take: (answer: FieldAnswer) => string | null;
  /** Shows messages found in the browser before anything is sent (for example a required field left empty). */
  show: (errors: FieldErrors) => void;
  clear: (name: string) => void;
  reset: () => void;
  /** `aria-invalid` and `aria-describedby` for an element that is not one of the shared fields. */
  aria: (name: string, id: string) => ReturnType<typeof fieldProps>;
  scope: Scope;
};

export function useFieldErrors(): FieldErrorsState {
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [focusTick, setFocusTick] = React.useState(0);
  const shown = React.useRef(new Map<string, string>());

  const register = React.useCallback((name: string, id: string) => {
    shown.current.set(name, id);
    return () => {
      if (shown.current.get(name) === id) shown.current.delete(name);
    };
  }, []);
  const clear = React.useCallback((name: string) => {
    setErrors((e) => {
      if (!(name in e)) return e;
      const next = { ...e };
      delete next[name];
      return next;
    });
  }, []);
  const show = React.useCallback((next: FieldErrors) => {
    const placed: FieldErrors = {};
    for (const [name, message] of Object.entries(next))
      if (shown.current.has(name)) placed[name] = message;
    setErrors(placed);
    if (Object.keys(placed).length > 0) setFocusTick((t) => t + 1);
  }, []);
  const take = React.useCallback(
    (answer: FieldAnswer) => {
      const given: FieldErrors = {};
      for (const [name, message] of Object.entries(answer?.fieldErrors ?? {})) if (message) given[name] = message;
      const { fields, form } = placeErrors([...shown.current.keys()], answer?.error ?? null, given);
      show(fields);
      return form;
    },
    [show],
  );
  const reset = React.useCallback(() => setErrors({}), []);

  // The cursor goes to the first field (in the order on screen) that has a message.
  React.useEffect(() => {
    if (focusTick === 0) return;
    const elements = Object.keys(errors)
      .map((name) => document.getElementById(shown.current.get(name) ?? ''))
      .filter((el): el is HTMLElement => el !== null);
    elements.sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    elements[0]?.focus();
    // only when a new set of messages arrives, not as each one is cleared
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick]);

  const scope = React.useMemo(() => ({ errors, register, clear }), [errors, register, clear]);
  const aria = React.useCallback(
    (name: string, id: string) => fieldProps(id, errors[name]),
    [errors],
  );
  return { errors, take, show, clear, reset, aria, scope };
}

export function FieldErrorsScope({
  fields,
  children,
}: {
  fields: FieldErrorsState;
  children: React.ReactNode;
}) {
  return <FieldErrorsContext.Provider value={fields.scope}>{children}</FieldErrorsContext.Provider>;
}

/** A `<form>` with the scope around it, so a form changes only its opening and closing tags. */
export function FieldErrorsForm({ fields, ...props }: React.ComponentProps<'form'> & { fields: FieldErrorsState }) {
  return (
    <FieldErrorsScope fields={fields}>
      <form {...props} />
    </FieldErrorsScope>
  );
}

/**
 * For a shared field: its message in the nearest scope, under its `name`. Outside a scope, or
 * without a name, it changes nothing (the field keeps the id it was given).
 */
export function useFieldError(name: string | undefined, id: string | undefined) {
  const scope = React.useContext(FieldErrorsContext);
  const generated = React.useId();
  const active = scope !== null && !!name;
  const fieldId = active ? (id ?? `field-${generated.replace(/[^a-zA-Z0-9_-]/g, '')}`) : id;
  React.useEffect(
    () => (active && fieldId ? scope.register(name!, fieldId) : undefined),
    [active, scope, name, fieldId],
  );
  const message = active ? scope.errors[name!] : undefined;
  return {
    id: fieldId,
    message,
    /** Joins the field's own description (if it has one) with its message. */
    describedBy: (own?: string) =>
      [own, message ? `${fieldId}-error` : undefined].filter(Boolean).join(' ') || undefined,
    invalid: message ? (true as const) : undefined,
    clear: () => {
      if (active && message) scope.clear(name!);
    },
    node: message && fieldId ? <FieldMessage forId={fieldId} message={message} /> : null,
  };
}

/** Drops a field's message when its value changes, for a field that renders its message elsewhere. */
export function useClearFieldError(name: string | undefined) {
  const scope = React.useContext(FieldErrorsContext);
  return React.useCallback(() => {
    if (scope && name && name in scope.errors) scope.clear(name);
  }, [scope, name]);
}

type FieldChildProps = {
  id?: string;
  name?: string;
  onChange?: (e: React.ChangeEvent<HTMLElement>) => void;
  'aria-invalid'?: React.AriaAttributes['aria-invalid'];
  'aria-describedby'?: string;
};

/**
 * Gives one element that is not a shared field (a native select, input or textarea) the same
 * treatment: its message under it by its `name`, `aria-invalid`, and the message dropped once it
 * changes.
 *
 *   <Field><select name="vehicleId" ...>...</select></Field>
 */
export function Field({
  name,
  children,
}: {
  name?: string;
  children: React.ReactElement<FieldChildProps>;
}) {
  const child = React.Children.only(children);
  const own = child.props;
  const field = useFieldError(name ?? own.name, own.id);
  return (
    <>
      {React.cloneElement(child, {
        id: field.id,
        'aria-invalid': own['aria-invalid'] ?? field.invalid,
        'aria-describedby': field.describedBy(own['aria-describedby']),
        onChange: (e: React.ChangeEvent<HTMLElement>) => {
          field.clear();
          own.onChange?.(e);
        },
      })}
      {field.node}
    </>
  );
}

/** The message for a field that is not one of the shared fields, placed by the form beside it. */
export function FieldError({ name, forId }: { name: string; forId: string }) {
  const field = useFieldError(name, forId);
  return field.node;
}
