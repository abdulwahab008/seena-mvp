import * as React from 'react';
import { cn } from '@/lib/utils';

// A number box bound to numeric state snaps an emptied box back to "0", and the next keystroke then
// reads "030"; React leaves "030" on screen because it equals 30. Dropping the leading zero as the
// user types keeps every such box showing what was meant.
export function stripLeadingZeros(e: React.ChangeEvent<HTMLInputElement>) {
  const v = e.target.value;
  if (/^-?0\d/.test(v)) e.target.value = v.replace(/^(-?)0+(?=\d)/, '$1');
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, onChange, ...props }, ref) => (
    <input
      type={type}
      className={cn(
        'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      ref={ref}
      onChange={
        type === 'number' && onChange
          ? (e) => {
              stripLeadingZeros(e);
              onChange(e);
            }
          : onChange
      }
      {...props}
    />
  ),
);
Input.displayName = 'Input';
