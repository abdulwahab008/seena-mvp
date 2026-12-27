'use client';
import * as React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useClearFieldError, useFieldError } from './field-errors';

// The open state is mirrored so SelectContent can look for an open <dialog> at the moment
// it opens. Radix mounts SelectContent at page load (into a fragment), long before any
// Modal opens, so resolving the container once on mount left the list in <body>, under
// the modal's top layer: visible to nobody and unclickable.
const SelectOpenContext = React.createContext(false);
// The dropdown's name, for its trigger to show the field's message under it (audit UX-08).
const SelectNameContext = React.createContext<string | undefined>(undefined);

export function Select({ open, defaultOpen, onOpenChange, onValueChange, name, ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen ?? false);
  const clearMessage = useClearFieldError(name);
  return (
    <SelectOpenContext.Provider value={open ?? innerOpen}>
      <SelectNameContext.Provider value={name}>
        <SelectPrimitive.Root
          open={open}
          defaultOpen={defaultOpen}
          name={name}
          onValueChange={(value) => {
            clearMessage();
            onValueChange?.(value);
          }}
          onOpenChange={(next) => {
            setInnerOpen(next);
            onOpenChange?.(next);
          }}
          {...props}
        />
      </SelectNameContext.Provider>
    </SelectOpenContext.Provider>
  );
}
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, id, 'aria-describedby': describedBy, ...props }, ref) => {
  const field = useFieldError(React.useContext(SelectNameContext), id);
  return (
    <>
      <SelectPrimitive.Trigger
        ref={ref}
        id={field.id}
        aria-invalid={field.invalid}
        aria-describedby={field.describedBy(describedBy)}
        className={cn(
          'flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1',
          className,
        )}
        {...props}
      >
        {children}
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-4 w-4 opacity-50" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      {field.node}
    </>
  );
});
SelectTrigger.displayName = 'SelectTrigger';

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & {
    container?: HTMLElement | null;
  }
>(({ className, children, position = 'popper', container, ...props }, ref) => {
  const open = React.useContext(SelectOpenContext);
  const openDialog = open && typeof document !== 'undefined' ? document.querySelector<HTMLElement>('dialog[open]') : null;
  const portalContainer = container !== undefined ? container : (openDialog ?? undefined);

  return (
    <SelectPrimitive.Portal container={portalContainer}>
      <SelectPrimitive.Content
        ref={ref}
        className={cn(
          'relative z-50 max-h-96 min-w-[8rem] overflow-hidden rounded-md border bg-card text-card-foreground shadow-md',
          position === 'popper' && 'translate-y-1',
          className,
        )}
        position={position}
        {...props}
      >
        <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});
SelectContent.displayName = 'SelectContent';

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      'relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 ps-8 pe-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
      className,
    )}
    {...props}
  >
    <span className="absolute start-2 flex h-3.5 w-3.5 items-center justify-center">
      <SelectPrimitive.ItemIndicator>
        <Check className="h-4 w-4" />
      </SelectPrimitive.ItemIndicator>
    </span>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
));
SelectItem.displayName = 'SelectItem';
