'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { useFieldError } from './field-errors';

// A number box bound to numeric state snaps an emptied box back to "0", and the next keystroke then
// reads "030"; React leaves "030" on screen because it equals 30. Dropping the leading zero as the
// user types keeps every such box showing what was meant.
export function stripLeadingZeros(e: React.ChangeEvent<HTMLInputElement>) {
  const v = e.target.value;
  if (/^-?0\d/.test(v)) e.target.value = v.replace(/^(-?)0+(?=\d)/, '$1');
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type, onChange, name, id, 'aria-describedby': describedBy, ...props }, ref) => {
  // Inside a FieldErrorsScope, the message for this field's name goes under it (audit UX-08).
  const field = useFieldError(name, id);
  return (
    <>
      <input
        type={type}
        name={name}
        id={field.id}
        className={cn(
          'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        ref={ref}
        aria-invalid={field.invalid}
        aria-describedby={field.describedBy(describedBy)}
        onChange={(e) => {
          if (type === 'number' && onChange) stripLeadingZeros(e);
          field.clear();
          onChange?.(e);
        }}
        {...props}
      />
      {field.node}
    </>
  );
});
Input.displayName = 'Input';
