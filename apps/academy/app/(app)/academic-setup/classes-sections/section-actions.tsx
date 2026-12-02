'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { renameSection, deleteSection } from './actions';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const schema = z.object({
  name: z.string().trim().min(1, 'Type a section name.').max(10, 'At most 10 characters.'),
});

export function SectionActions({
  section,
  className,
}: {
  section: { id: string; name: string };
  className: string;
}) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: section.name },
  });

  const onRename = handleSubmit((v) =>
    startTransition(async () => {
      const r = await renameSection(section.id, v.name);
      if (r.error) return void toast.error(r.error);
      toast.success(`Section renamed to ${v.name.trim().toUpperCase()}.`);
      setRenaming(false);
      router.refresh();
    }),
  );

  const onDelete = () =>
    startTransition(async () => {
      const r = await deleteSection(section.id);
      setDeleting(false);
      if (r.error) return void toast.error(r.error);
      toast.success(`Section ${section.name} deleted.`);
      router.refresh();
    });

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={() => {
          reset({ name: section.name });
          setRenaming(true);
        }}
        data-testid={`rename-section-${section.name}`}
      >
        Rename
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs text-muted-foreground hover:text-destructive"
        onClick={() => setDeleting(true)}
        data-testid={`delete-section-${section.name}`}
      >
        Delete
      </Button>

      {/* The buttons sit in a right-aligned table cell; the dialogs must not inherit that. */}
      <div className="whitespace-normal text-left">
        {renaming && (
          <Modal
            open
            onClose={() => setRenaming(false)}
            title={`Rename section ${section.name}`}
            description={className}
          >
            <form onSubmit={onRename} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor={`section-name-${section.id}`}>Section name</Label>
                <Input
                  id={`section-name-${section.id}`}
                  maxLength={10}
                  autoFocus
                  {...register('name')}
                />
                {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setRenaming(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending} data-testid="save-section-name">
                  {pending ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </form>
          </Modal>
        )}

        {deleting && (
          <ConfirmDialog
            open
            onClose={() => setDeleting(false)}
            onConfirm={onDelete}
            title={`Delete section ${section.name}?`}
            description={`${className}. This cannot be undone. A section that has had students cannot be deleted.`}
            confirmLabel="Delete section"
            destructive
            pending={pending}
            confirmTestId="confirm-delete-section"
          />
        )}
      </div>
    </>
  );
}
