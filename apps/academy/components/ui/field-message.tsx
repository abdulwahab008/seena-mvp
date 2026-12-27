/**
 * The message under a field that is wrong (audit UX-08): red, small, and tied to the field so a
 * screen reader reads it with the field. Use with `fieldProps(id, message)` on the field:
 *
 *   <Input id="staff-cnic" {...fieldProps('staff-cnic', errors.cnic)} />
 *   <FieldMessage forId="staff-cnic" message={errors.cnic} />
 *
 * The message's id (and test id) is `<field id>-error`.
 */
export function FieldMessage({ forId, message }: { forId: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p id={`${forId}-error`} data-testid={`${forId}-error`} className="text-xs text-destructive">
      {message}
    </p>
  );
}

/** `aria-invalid` and `aria-describedby` for a field, when it has a message. */
export function fieldProps(forId: string, message?: string | null): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  return message ? { 'aria-invalid': true, 'aria-describedby': `${forId}-error` } : {};
}
