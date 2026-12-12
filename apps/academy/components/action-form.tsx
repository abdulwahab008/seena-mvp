'use client';

import { useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FieldMessage, fieldProps } from '@/components/ui/field-message';
import { Label } from '@/components/ui/label';
import { missingRequired, placeErrors, type FieldErrors } from '@/lib/field-errors';

export type FieldDef = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'textarea' | 'select' | 'checkbox' | 'hidden';
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
  step?: string;
  defaultValue?: string;
};

export type ActionValues = Record<string, string>;
/** `fieldErrors`: a message for a single field, shown under it (keyed by the field's name). */
export type ActionResult = { error: string | null; message?: string; fieldErrors?: FieldErrors };

const control = 'h-9 w-full rounded-md border bg-background px-2 text-sm';

/**
 * A small form validated on the server. Fields are declared, values go to a
 * server action as strings, and the action parses them with the zod schema
 * for that FR (lib/validation/) before calling the RPC.
 */
export function ActionForm({
  fields,
  submitLabel,
  action,
  testId,
  successMessage = 'Saved.',
  resetOnSuccess = true,
  columns = 2,
}: {
  fields: FieldDef[];
  submitLabel: string;
  action: (values: ActionValues) => Promise<ActionResult>;
  testId: string;
  successMessage?: string;
  resetOnSuccess?: boolean;
  /** Fields per row on wide screens. */
  columns?: 2 | 3 | 4;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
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
    const fd = new FormData(form);
    const values: ActionValues = {};
    for (const f of fields) {
      values[f.name] =
        f.type === 'checkbox' ? (fd.get(f.name) ? 'true' : 'false') : String(fd.get(f.name) ?? '');
    }
    // An empty required field is named at once, without a trip to the server.
    const missing = missingRequired(fields, values);
    if (Object.keys(missing).length > 0) {
      show(form, null, missing);
      return;
    }
    startTransition(async () => {
      const r = await action(values);
      show(form, r.error, r.fieldErrors);
      if (!r.error) {
        toast.success(r.message ?? successMessage);
        if (resetOnSuccess) formRef.current?.reset();
        // No router.refresh() here: the action refreshes its own page (revalidatePath), and the fresh
        // page comes back with the action's answer. See docs/architecture.md, "One save, one call".
      }
    });
  };

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      // A field's message goes once the field is changed.
      onInput={(e) => {
        const name = (e.target as HTMLInputElement).name;
        if (name && fieldErrors[name]) setFieldErrors(({ [name]: _gone, ...rest }) => rest);
      }}
      className="space-y-3"
      noValidate
      data-testid={testId}
    >
      <div
        className={`grid gap-3 sm:grid-cols-2 ${columns === 4 ? 'lg:grid-cols-4' : columns === 3 ? 'lg:grid-cols-3' : ''}`}
      >
        {fields.map((f) => {
          const id = `${testId}-${f.name}`;
          const message = fieldErrors[f.name];
          const aria = fieldProps(id, message);
          if (f.type === 'hidden')
            return <input key={f.name} type="hidden" name={f.name} defaultValue={f.defaultValue} />;
          return (
            <div
              key={f.name}
              className={f.type === 'textarea' ? 'space-y-1 sm:col-span-2' : 'space-y-1'}
            >
              {f.type === 'checkbox' ? (
                <label className="flex items-center gap-2 text-sm" htmlFor={id}>
                  <input
                    id={id}
                    type="checkbox"
                    name={f.name}
                    defaultChecked={f.defaultValue === 'true'}
                    {...aria}
                  />
                  {f.label}
                </label>
              ) : (
                <>
                  <Label htmlFor={id}>{f.label}</Label>
                  {f.type === 'textarea' ? (
                    <textarea
                      id={id}
                      name={f.name}
                      rows={3}
                      defaultValue={f.defaultValue}
                      placeholder={f.placeholder}
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                      {...aria}
                    />
                  ) : f.type === 'select' ? (
                    <select
                      id={id}
                      name={f.name}
                      defaultValue={f.defaultValue ?? ''}
                      className={control}
                      {...aria}
                    >
                      {!f.required && <option value="">None</option>}
                      {f.required && !f.defaultValue && <option value="">Choose</option>}
                      {(f.options ?? []).map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={id}
                      name={f.name}
                      type={f.type ?? 'text'}
                      step={f.type === 'number' ? (f.step ?? 'any') : undefined}
                      defaultValue={f.defaultValue}
                      placeholder={f.placeholder}
                      className={control}
                      {...aria}
                    />
                  )}
                </>
              )}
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
      <Button type="submit" disabled={pending} data-testid={`${testId}-submit`}>
        {submitLabel}
      </Button>
    </form>
  );
}
