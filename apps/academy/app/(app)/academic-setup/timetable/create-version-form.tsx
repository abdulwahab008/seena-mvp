'use client';

import { useTransition } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createTimetableVersion } from './actions';
import { createTimetableVersionSchema, BELL_SHIFTS, type CreateTimetableVersionInput } from '@/lib/validation/academic-setup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export function CreateVersionForm({ campusId, sessionId, showShift }: { campusId: string; sessionId: string; showShift: boolean }) {
  const [pending, startTransition] = useTransition();
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateTimetableVersionInput>({ resolver: zodResolver(createTimetableVersionSchema), defaultValues: { shift: 'MORNING', name: 'Timetable' } });

  const onSubmit = handleSubmit((values) => {
    const fd = new FormData();
    fd.set('shift', values.shift);
    fd.set('name', values.name);

    startTransition(async () => {
      const result = await createTimetableVersion(campusId, sessionId, { error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success(`${values.name} started.`);
        reset({ shift: 'MORNING', name: 'Timetable' });
      }
    });
  });

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3" data-testid="create-version-form" noValidate>
      {showShift && (
      <div className="space-y-1">
        <Label htmlFor="version-shift">Shift</Label>
        <Controller
          control={control}
          name="shift"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="version-shift" data-testid="version-shift-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BELL_SHIFTS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s === 'MORNING' ? 'Morning' : 'Afternoon'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </div>
      )}
      <div className="min-w-56 flex-1 space-y-1">
        <Label htmlFor="version-name">Name</Label>
        <Input id="version-name" placeholder="e.g. Main timetable" {...register('name')} />
        {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
      </div>
      <Button type="submit" disabled={pending} data-testid="create-version-button" >
        {pending ? 'Starting…' : 'Start timetable'}
      </Button>
    </form>
  );
}
