'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FieldMessage, fieldProps } from '@/components/ui/field-message';
import { ConfirmDialog } from '@/components/ui/modal';
import { StudentGrInput } from '@/components/ui/student-gr-input';
import { missingRequired, placeErrors, type FieldErrors } from '@/lib/field-errors';

export type SpecField = {
  name: string;
  label: string;
  /** 'student': a GR number box that names the student as the number is typed (StudentGrInput). */
  type?:
    | 'text'
    | 'number'
    | 'date'
    | 'time'
    | 'datetime-local'
    | 'textarea'
    | 'select'
    | 'checkbox'
    | 'hidden'
    | 'student';
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  step?: string;
  min?: string;
  dir?: 'rtl' | 'ltr';
};

/** `fieldErrors`: a message for a single field, shown under it (keyed by the field's name). */
export type SpecResult = { error: string | null; message?: string; fieldErrors?: FieldErrors };

const CONTROL = 'h-9 w-full rounded-md border bg-background px-2 text-sm';

/**
 * A small form driven by a field list. Values reach the server action as
 * strings (checkboxes as 'true' / 'false'); the action validates them with its
 * zod schema and calls the RPC, so every rule lives on the server.
 */
export function SpecForm({
  fields,
  action,
  submitLabel,
  testId,
  resetOnSuccess = true,
  columns = 3,
}: {
  fields: SpecField[];
  action: (values: Record<string, string>) => Promise<SpecResult>;
  submitLabel: string;
  testId: string;
  resetOnSuccess?: boolean;
  columns?: 1 | 2 | 3 | 4;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [nonce, setNonce] = useState(0);
  const grid = {
    1: 'sm:grid-cols-1',
    2: 'sm:grid-cols-2',
    3: 'sm:grid-cols-3',
    4: 'sm:grid-cols-4',
  }[columns];
  const shown = fields.filter((f) => f.type !== 'hidden').map((f) => f.name);

  // Shows each message under its field and puts the cursor in the first field that is wrong.
  const show = (
    form: HTMLFormElement,
    formError: string | null,
    perField: FieldErrors | undefined,
  ) => {
    const placed = placeErrors(shown, formError, perField);
    setError(placed.form);
    setFieldErrors(placed.fields);
    const first = fields.find((f) => placed.fields[f.name]);
    if (first) (form.elements.namedItem(first.name) as HTMLElement | null)?.focus();
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values: Record<string, string> = {};
    for (const f of fields) {
      const el = form.elements.namedItem(f.name) as
        | HTMLInputElement
        | HTMLSelectElement
        | HTMLTextAreaElement
        | null;
      if (!el) continue;
      values[f.name] = f.type === 'checkbox' ? String((el as HTMLInputElement).checked) : el.value;
    }
    // An empty required field is named at once, without a trip to the server.
    const missing = missingRequired(
      fields.filter((f) => f.name in values),
      values,
    );
    if (Object.keys(missing).length > 0) {
      show(form, null, missing);
      return;
    }
    startTransition(async () => {
      const r = await action(values);
      show(form, r.error, r.fieldErrors);
      if (!r.error) {
        toast.success(r.message ?? 'Saved.');
        if (resetOnSuccess) setNonce((n) => n + 1);
        // No router.refresh() here: the action refreshes its own page (revalidatePath), and the fresh
        // page comes back with the action's answer. See docs/architecture.md, "One save, one call".
      }
    });
  };

  return (
    <form
      key={nonce}
      onSubmit={onSubmit}
      // A field's message goes once the field is changed.
      onInput={(e) => {
        const name = (e.target as HTMLInputElement).name;
        if (name && fieldErrors[name]) setFieldErrors(({ [name]: _gone, ...rest }) => rest);
      }}
      className="space-y-3"
      data-testid={testId}
      noValidate
    >
      <div className={`grid gap-3 ${grid}`}>
        {fields.map((f) => {
          const id = `${testId}-${f.name}`;
          const message = fieldErrors[f.name];
          const aria = fieldProps(id, message);
          return f.type === 'hidden' ? (
            <input key={f.name} type="hidden" name={f.name} defaultValue={f.defaultValue} />
          ) : f.type === 'student' ? (
            // Not wrapped in the label: the line under the box (whose GR number it is) would become
            // part of the box's name.
            <div key={f.name} className="space-y-1 text-sm">
              <label htmlFor={id} className="block text-muted-foreground">
                {f.label}
                {f.required ? ' *' : ''}
              </label>
              <StudentGrInput
                id={id}
                name={f.name}
                defaultValue={f.defaultValue}
                placeholder={f.placeholder ?? 'GR number or name'}
                className="h-9 px-2"
                {...aria}
              />
              <FieldMessage forId={id} message={message} />
            </div>
          ) : (
            // The message sits outside the label, so it is not read as part of the field's name.
            <div
              key={f.name}
              className={`space-y-1 text-sm ${f.type === 'textarea' ? 'sm:col-span-full' : ''}`}
            >
              <label className="block space-y-1">
                <span className="block text-muted-foreground">
                  {f.label}
                  {f.required ? ' *' : ''}
                </span>
                {f.type === 'select' ? (
                  <select
                    name={f.name}
                    defaultValue={f.defaultValue ?? ''}
                    className={CONTROL}
                    required={f.required}
                    {...aria}
                  >
                    {!f.required && <option value="">-</option>}
                    {f.required && !f.defaultValue && <option value="">Select</option>}
                    {(f.options ?? []).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'textarea' ? (
                  <textarea
                    name={f.name}
                    defaultValue={f.defaultValue}
                    rows={3}
                    placeholder={f.placeholder}
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                    dir={f.dir}
                    {...aria}
                  />
                ) : f.type === 'checkbox' ? (
                  <input
                    type="checkbox"
                    name={f.name}
                    defaultChecked={f.defaultValue === 'true'}
                    className="block h-4 w-4"
                    {...aria}
                  />
                ) : (
                  <input
                    type={f.type ?? 'text'}
                    name={f.name}
                    defaultValue={f.defaultValue}
                    placeholder={f.placeholder}
                    step={f.step}
                    min={f.min}
                    dir={f.dir}
                    className={CONTROL}
                    {...aria}
                  />
                )}
              </label>
              <FieldMessage forId={id} message={message} />
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive" data-testid={`${testId}-error`}>
          {error}
        </p>
      )}
      <Button type="submit" size="sm" disabled={pending} data-testid={`${testId}-submit`}>
        {submitLabel}
      </Button>
    </form>
  );
}

/**
 * A one-click row action (move, close, approve) that reports failures inline.
 *
 * Server pages must hand this a server action reference plus its serialisable
 * `args` (`action={vacate} args={[row.id]}`): React cannot serialise an inline
 * arrow function across the server/client boundary. Client components may still
 * pass a closure (`action={() => moveStop(...)}`) with no `args`.
 */
export function ActionButton<A extends unknown[] = []>({
  label,
  action,
  args,
  variant = 'outline',
  testId,
  confirm,
}: {
  label: string;
  action: (...args: A) => Promise<SpecResult>;
  args?: A;
  variant?: 'outline' | 'default' | 'destructive' | 'ghost';
  testId?: string;
  confirm?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const run = () =>
    startTransition(async () => {
      const r = await action(...((args ?? []) as A));
      setAsking(false);
      setError(r.error);
      if (!r.error) {
        if (r.message) toast.success(r.message);
        router.refresh();
      }
    });
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        type="button"
        size="sm"
        variant={variant}
        disabled={pending}
        data-testid={testId}
        onClick={() => (confirm ? setAsking(true) : run())}
      >
        {label}
      </Button>
      {confirm && asking && (
        // The app's own dialog, not the browser's confirm box.
        <span className="whitespace-normal text-start">
          <ConfirmDialog
            open
            onClose={() => setAsking(false)}
            onConfirm={run}
            title={confirm}
            confirmLabel={label}
            destructive={/delete|remove/i.test(label)}
            pending={pending}
          />
        </span>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
