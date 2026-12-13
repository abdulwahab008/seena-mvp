'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ui/modal';

type Ask = { title: string; description?: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean };

/**
 * The app's own confirmation in place of window.confirm: `if (!(await ask({ title }))) return;`
 * and render `confirmDialog` anywhere in the component.
 */
export function useConfirm(): [(q: Ask) => Promise<boolean>, ReactNode] {
  const [open, setOpen] = useState<(Ask & { resolve: (ok: boolean) => void }) | null>(null);
  const ask = useCallback((q: Ask) => new Promise<boolean>((resolve) => setOpen({ ...q, resolve })), []);
  const close = (ok: boolean) => {
    open?.resolve(ok);
    setOpen(null);
  };
  const dialog = open ? (
    // Some callers sit in right-aligned table cells; the dialog must not inherit that.
    <span className="whitespace-normal text-start">
      <ConfirmDialog
        open
        onClose={() => close(false)}
        onConfirm={() => close(true)}
        title={open.title}
        description={open.description}
        confirmLabel={open.confirmLabel ?? 'Confirm'}
        cancelLabel={open.cancelLabel}
        destructive={open.destructive}
      />
    </span>
  ) : null;
  return [ask, dialog];
}
