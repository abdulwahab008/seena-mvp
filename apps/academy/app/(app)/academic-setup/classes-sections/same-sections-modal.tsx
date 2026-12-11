'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { createSameSections } from './actions';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const PRESETS = ['A, B', 'A, B, C', 'A, B, C, D'];

const schema = z.object({
  names: z.string().refine((v) => splitNames(v).length > 0, 'Type the section names, e.g. A, B, C.'),
  capacity: z.coerce.number().int().min(1, 'Seats must be between 1 and 200.').max(200, 'Seats must be between 1 and 200.'),
  shift: z.enum(['MORNING', 'AFTERNOON']),
  classLevelIds: z.array(z.string()).min(1, 'Choose at least one class.'),
});
type FormValues = z.input<typeof schema>;

function splitNames(text: string) {
  return Array.from(new Set(text.split(/[,\s]+/).map((n) => n.trim().toUpperCase()).filter(Boolean)));
}

export function SameSectionsModal({
  open,
  onClose,
  campusId,
  sessionId,
  classLevels,
  sections,
}: {
  open: boolean;
  onClose: () => void;
  campusId: string;
  sessionId: string;
  classLevels: { id: string; name_en: string }[];
  sections: { name: string; class_level_id: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const allIds = classLevels.map((c) => c.id);
  const {
    register,
    control,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { names: 'A, B, C', capacity: 40, shift: 'MORNING', classLevelIds: allIds },
  });
  const chosen = watch('classLevelIds');
  const names = splitNames(watch('names'));
  const existing = (classId: string) => sections.filter((s) => s.class_level_id === classId).map((s) => s.name);
  const toCreate = chosen.reduce((sum, id) => sum + names.filter((n) => !existing(id).includes(n)).length, 0);

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await createSameSections({ campusId, sessionId, classLevelIds: v.classLevelIds, names: splitNames(v.names), capacity: v.capacity, shift: v.shift });
      if (r.error) return void toast.error(r.error);
      toast.success(
        `Created ${r.created} ${r.created === 1 ? 'section' : 'sections'}.` +
          (r.skipped ? ` ${r.skipped} already existed and were left as they were.` : ''),
      );
      onClose();
      router.refresh();
    }),
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Same sections for many classes"
      description="Type the sections once, and every class you tick gets them. Sections a class already has are left as they are."
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate data-testid="same-sections-form">
        <div className="space-y-1.5">
          <Label htmlFor="same-names">Sections</Label>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <Button key={p} type="button" size="sm" variant="outline" onClick={() => setValue('names', p, { shouldValidate: true })}>
                {p}
              </Button>
            ))}
          </div>
          <Input id="same-names" placeholder="A, B, C" {...register('names')} data-testid="same-sections-names" />
          {errors.names && <p className="text-xs text-destructive">{errors.names.message}</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="same-capacity">Seats in each section</Label>
            <Input id="same-capacity" type="number" min={1} max={200} {...register('capacity')} />
            {errors.capacity && <p className="text-xs text-destructive">{errors.capacity.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label>Shift</Label>
            <Controller
              control={control}
              name="shift"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label="Shift">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MORNING">Morning</SelectItem>
                    <SelectItem value="AFTERNOON">Afternoon</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label>Classes</Label>
            <div className="flex gap-2 text-xs">
              <button type="button" className="underline" onClick={() => setValue('classLevelIds', allIds, { shouldValidate: true })}>
                All
              </button>
              <button type="button" className="underline" onClick={() => setValue('classLevelIds', [], { shouldValidate: true })}>
                None
              </button>
            </div>
          </div>
          <div className="grid max-h-56 grid-cols-2 gap-1 overflow-y-auto rounded-md border p-2 text-sm">
            {classLevels.map((c) => {
              const has = existing(c.id);
              return (
                <label key={c.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-muted">
                  <input type="checkbox" value={c.id} {...register('classLevelIds')} />
                  <span className="truncate">{c.name_en}</span>
                  {has.length > 0 && <span className="ml-auto shrink-0 text-xs text-muted-foreground">has {has.join(', ')}</span>}
                </label>
              );
            })}
          </div>
          {errors.classLevelIds && <p className="text-xs text-destructive">{errors.classLevelIds.message}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <p className="text-xs text-muted-foreground" data-testid="same-sections-summary">
            {toCreate} new {toCreate === 1 ? 'section' : 'sections'} across {chosen.length} {chosen.length === 1 ? 'class' : 'classes'}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || toCreate === 0} data-testid="same-sections-submit">
              {pending ? 'Creating…' : `Create ${toCreate} ${toCreate === 1 ? 'section' : 'sections'}`}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
