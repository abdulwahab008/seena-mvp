'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { renameSection, deleteSection, updateSectionSetup } from './actions';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const schema = z.object({
  name: z.string().trim().min(1, 'Type a section name.').max(10, 'At most 10 characters.'),
});

type Setup = { shift: 'MORNING' | 'AFTERNOON'; medium: 'ENGLISH' | 'URDU'; homeRoomId: string };

export function SectionActions({
  section,
  className,
  rooms,
}: {
  section: { id: string; name: string; shift: string; medium: string; home_room_id: string | null };
  className: string;
  rooms: { id: string; code: string; name: string }[];
}) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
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

  const onSaveSetup = () =>
    startTransition(async () => {
      const r = await updateSectionSetup(section.id, {
        shift: setup!.shift,
        medium: setup!.medium,
        homeRoomId: setup!.homeRoomId || null,
        homeRoomChanged: (setup!.homeRoomId || null) !== section.home_room_id,
      });
      if (r.error) return void toast.error(r.error);
      toast.success(`Section ${section.name} saved.`);
      setSetup(null);
      router.refresh();
    });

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
        className="h-7 text-xs"
        onClick={() =>
          setSetup({
            shift: section.shift === 'AFTERNOON' ? 'AFTERNOON' : 'MORNING',
            medium: section.medium === 'URDU' ? 'URDU' : 'ENGLISH',
            homeRoomId: section.home_room_id ?? '',
          })
        }
        data-testid={`section-setup-${section.name}`}
      >
        Shift &amp; room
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

        {setup && (
          <Modal open onClose={() => setSetup(null)} title={`Section ${section.name}`} description={className}>
            <div className="space-y-4">
              {(
                [
                  ['shift', 'Shift', [['MORNING', 'Morning'], ['AFTERNOON', 'Afternoon']]],
                  ['medium', 'Medium', [['ENGLISH', 'English'], ['URDU', 'Urdu']]],
                  ['homeRoomId', 'Home room', [['', 'No home room'], ...rooms.map((r) => [r.id, `${r.name} (${r.code})`])]],
                ] as const
              ).map(([key, label, options]) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`section-${key}-${section.id}`}>{label}</Label>
                  <select
                    id={`section-${key}-${section.id}`}
                    data-testid={`section-${key}`}
                    className="h-9 w-full rounded-md border px-3 text-sm"
                    value={setup[key]}
                    onChange={(e) => setSetup({ ...setup, [key]: e.target.value })}
                  >
                    {options.map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              {rooms.length === 0 && <p className="text-xs text-muted-foreground">Add rooms on the Rooms page to pick a home room.</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setSetup(null)}>
                  Cancel
                </Button>
                <Button type="button" onClick={onSaveSetup} disabled={pending} data-testid="save-section-setup">
                  {pending ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </div>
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
