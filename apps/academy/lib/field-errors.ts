import type { ZodError } from 'zod';

/**
 * Messages for single fields of a form, keyed by the field's name (audit UX-08). A form built from
 * a field list (`SpecForm`, `ActionForm`) shows each one under its field instead of one line under
 * the whole form.
 */
export type FieldErrors = Record<string, string>;

/**
 * The first message for each field a zod check refused, keyed by the field's name (the first part
 * of the issue's path). A problem with the form as a whole has no path and is left out: the form
 * shows that one under the form, as before.
 */
export function fieldErrorsOf(error: ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === 'string' && !(key in out)) out[key] = issue.message;
  }
  return out;
}

/**
 * `{ fieldErrors }` for an action's answer, spread into whatever the action returns:
 *
 *   if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };
 *
 * The action's own result type need not name it: a form reads it with `useFieldErrors().take()`
 * (components/ui/field-errors.tsx) or through SpecForm and ActionForm, and other callers ignore it.
 */
export function withFieldErrors(error: ZodError): { fieldErrors: FieldErrors } {
  return { fieldErrors: fieldErrorsOf(error) };
}

/**
 * The answer for a check made by hand that is about one field: its message, also under that field.
 *
 *   if (!nameEn) return onField('nameEn', 'Enter the name in English.');
 *
 * Like `withFieldErrors`, it fits whatever the action returns without naming `fieldErrors`.
 */
export function onField(name: string, message: string): { error: string; fieldErrors: FieldErrors } {
  return { error: message, fieldErrors: { [name]: message } };
}

/** "Collector CNIC is required." A note in brackets at the end of a label is left out. */
export function requiredMessage(label: string): string {
  const name = label.replace(/\s*\([^)]*\)\s*$/, '').trim() || label.trim();
  return `${name} is required.`;
}

type RequiredField = { name: string; label: string; type?: string; required?: boolean };

/**
 * The required fields left empty, checked in the browser before anything is sent. Hidden fields and
 * tick boxes are not checked: a hidden value is the page's own, and an unticked box is an answer.
 */
export function missingRequired(
  fields: readonly RequiredField[],
  values: Record<string, string>,
): FieldErrors {
  const out: FieldErrors = {};
  for (const f of fields) {
    if (!f.required || f.type === 'hidden' || f.type === 'checkbox') continue;
    if ((values[f.name] ?? '').trim() === '') out[f.name] = requiredMessage(f.label);
  }
  return out;
}

/**
 * Splits an action's answer between the fields shown and the form: a message for a field the form
 * shows goes under that field, and the form's own line keeps the error only when no shown field
 * carries it (a refusal from the database, a problem with the form as a whole, or a field the form
 * does not show).
 */
export function placeErrors(
  shown: readonly string[],
  error: string | null,
  fieldErrors: FieldErrors | undefined,
): { fields: FieldErrors; form: string | null } {
  const fields: FieldErrors = {};
  for (const [name, message] of Object.entries(fieldErrors ?? {})) {
    if (shown.includes(name)) fields[name] = message;
  }
  const onAField = error !== null && Object.values(fields).includes(error);
  return { fields, form: onAField ? null : error };
}
