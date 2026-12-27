'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { useFieldError } from './field-errors';

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, name, id, onChange, 'aria-describedby': describedBy, ...props }, ref) => {
    // Inside a FieldErrorsScope, the message for this field's name goes under it (audit UX-08).
    const field = useFieldError(name, id);
    return (
      <>
        <textarea
          name={name}
          id={field.id}
          className={cn(
            'flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
            className,
          )}
          ref={ref}
          aria-invalid={field.invalid}
          aria-describedby={field.describedBy(describedBy)}
          onChange={(e) => {
            field.clear();
            onChange?.(e);
          }}
          {...props}
        />
        {field.node}
      </>
    );
  },
);
Textarea.displayName = 'Textarea';
