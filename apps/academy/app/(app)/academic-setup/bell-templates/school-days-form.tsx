'use client';

import { useTransition } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { setWorkingDays } from './actions';
import { setWorkingDaysSchema, type SetWorkingDaysInput } from '@/lib/validation/academic-setup';
import { ALL_DAYS, dayName } from '@/lib/school-days';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function SchoolDaysForm({ campusId, days, canEdit }: { campusId: string; days: number[]; canEdit: boolean }) {
  const [pending, startTransition] = useTransition();
  const {
    control,
    handleSubmit,
    formState: { errors, isDirty },
    reset,
  } = useForm<SetWorkingDaysInput>({ resolver: zodResolver(setWorkingDaysSchema), defaultValues: { days } });

  const onSubmit = handleSubmit((values) =>
    startTransition(async () => {
      const r = await setWorkingDays(campusId, values.days);
      if (r.error) return void toast.error(r.error);
      toast.success('School days saved. The timetable and periods now use them.');
      reset(values);
    }),
  );

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border bg-card p-4" data-testid="school-days">
      <div>
        <h2 className="font-semibold">School days</h2>
        <p className="text-sm text-muted-foreground">The days your school teaches. The timetable, periods a week and attendance follow these.</p>
      </div>
      <Controller
        control={control}
        name="days"
        render={({ field }) => (
          <div className="flex flex-wrap gap-2" role="group" aria-label="School days">
            {ALL_DAYS.map((d) => {
              const on = field.value.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  disabled={!canEdit || pending}
                  onClick={() => field.onChange(on ? field.value.filter((x) => x !== d) : [...field.value, d].sort((a, b) => a - b))}
                  className={cn('rounded-full border px-3 py-1.5 text-sm', on ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
                >
                  {dayName(d)}
                </button>
              );
            })}
          </div>
        )}
      />
      {errors.days && <p className="text-xs text-destructive">{errors.days.message}</p>}
      {canEdit && (
        <Button type="submit" size="sm" disabled={pending || !isDirty} data-testid="save-school-days">
          {pending ? 'Saving…' : 'Save school days'}
        </Button>
      )}
    </form>
  );
}
