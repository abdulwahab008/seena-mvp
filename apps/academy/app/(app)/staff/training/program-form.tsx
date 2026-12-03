'use client';

import { useState, useTransition } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { saveProgram } from './actions';
import { todayPk } from '@/lib/dates';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';

const schema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(200),
  provider: z.string().max(200),
  heldOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  hours: z.string().regex(/^\d+(\.\d)?$/, 'Enter the hours'),
  isMandatory: z.boolean(),
  staffIds: z.array(z.string()),
});
type Values = z.infer<typeof schema>;

export function ProgramForm({ campusId, staff }: { campusId: string; staff: { id: string; name: string }[] }) {
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const shown = staff.filter((s) => s.name.toLowerCase().includes(search.trim().toLowerCase()));
  const blank: Values = { title: '', provider: '', heldOn: todayPk(), hours: '', isMandatory: false, staffIds: [] };
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: blank });
  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await saveProgram({ ...v, campusId });
      if (r.error) return void toast.error(r.error);
      toast.success('Training recorded.');
      reset(blank);
    }),
  );
  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="text-base">Record a training session</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-3" noValidate>
          <div className="space-y-1">
            <Label htmlFor="tp-title">Program name</Label>
            <Input id="tp-title" placeholder="e.g. Child safeguarding workshop" {...register('title')} />
            {errors.title && <p className="text-sm text-destructive">{errors.title.message}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="tp-provider">Run by (optional)</Label>
            <Input id="tp-provider" placeholder="e.g. Punjab Education Department" {...register('provider')} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="tp-date">Date</Label>
              <Controller control={control} name="heldOn" render={({ field }) => <DatePicker id="tp-date" value={field.value ?? ''} onChange={field.onChange} onBlur={field.onBlur} />} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tp-hours">Hours</Label>
              <Input id="tp-hours" inputMode="decimal" placeholder="e.g. 3" {...register('hours')} />
              {errors.hours && <p className="text-sm text-destructive">{errors.hours.message}</p>}
            </div>
          </div>
          <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" className="mt-0.5" {...register('isMandatory')} />
            <span>
              Everyone must attend
              <span className="block text-xs text-muted-foreground">Anyone who misses it is flagged in the table.</span>
            </span>
          </label>
          <Controller
            control={control}
            name="staffIds"
            render={({ field }) => (
              <fieldset className="space-y-2">
                <div className="flex items-center justify-between">
                  <legend className="text-sm font-medium">Who attended ({field.value.length})</legend>
                  <span className="flex gap-1">
                    <Button type="button" variant="ghost" size="sm" onClick={() => field.onChange(Array.from(new Set([...field.value, ...shown.map((s) => s.id)])))}>
                      Select all
                    </Button>
                    <Button type="button" variant="ghost" size="sm" disabled={field.value.length === 0} onClick={() => field.onChange([])}>
                      Clear
                    </Button>
                  </span>
                </div>
                {staff.length > 8 && <Input aria-label="Find staff" placeholder="Find staff…" value={search} onChange={(e) => setSearch(e.target.value)} />}
                <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
                  {shown.map((s) => (
                    <span key={s.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`tp-staff-${s.id}`}
                        checked={field.value.includes(s.id)}
                        onCheckedChange={(on) => field.onChange(on ? [...field.value, s.id] : field.value.filter((x) => x !== s.id))}
                      />
                      <label htmlFor={`tp-staff-${s.id}`}>{s.name}</label>
                    </span>
                  ))}
                  {staff.length === 0 && <p className="text-sm text-muted-foreground">No staff on this campus.</p>}
                  {staff.length > 0 && shown.length === 0 && <p className="text-sm text-muted-foreground">No one matches.</p>}
                </div>
              </fieldset>
            )}
          />
          <Button type="submit" disabled={pending} className="w-full">
            {pending ? 'Saving…' : 'Save training'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
