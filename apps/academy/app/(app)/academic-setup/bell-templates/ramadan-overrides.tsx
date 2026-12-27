'use client';

import { useEffect, useState, useTransition } from 'react';
import { useForm, Controller } from 'react-hook-form';
import type { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createDateRangeBellRule, updateBellRuleDates, deleteBellCalendarRule } from './actions';
import {
  createDateRangeBellRuleSchema,
  updateBellRuleDatesSchema,
  BELL_SHIFTS,
  type CreateDateRangeBellRuleInput,
  type UpdateBellRuleDatesInput,
} from '@/lib/validation/academic-setup';
import { WEEKDAY_LABELS } from '@/lib/validation/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { Modal } from '@/components/ui/modal';
import { CreateBellTemplateForm } from './create-bell-template-form';

export type DateRangeRuleRow = {
  id: string;
  shift: string;
  weekday: number | null;
  date_from: string;
  date_to: string | null;
  precedence: number;
  note: string | null;
  bell_template: { code: string; name: string } | null;
};

const DEFAULT_VALUES: Partial<CreateDateRangeBellRuleInput> = { shift: 'MORNING', precedence: 100 };

// AC2: the Ruet-e-Hilal sighting is announced around 21:00 the night
// before, so an already-active window routinely has to move by a day.
function CorrectDatesForm({ rule }: { rule: DateRangeRuleRow }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<z.input<typeof updateBellRuleDatesSchema>, unknown, UpdateBellRuleDatesInput>({
    resolver: zodResolver(updateBellRuleDatesSchema),
    defaultValues: { dateFrom: rule.date_from, dateTo: rule.date_to ?? '' },
  });

  const onSubmit = handleSubmit((values) => {
    const fd = new FormData();
    fd.set('dateFrom', values.dateFrom);
    if (values.dateTo) fd.set('dateTo', values.dateTo);
    startTransition(async () => {
      const result = await updateBellRuleDates(rule.id, { error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Dates corrected.');
        setOpen(false);
      }
    });
  });

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`correct-dates-${rule.id}`}>
        Correct dates
      </Button>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2" data-testid={`correct-dates-form-${rule.id}`} noValidate>
      <div className="space-y-1">
        <Label htmlFor={`from-${rule.id}`}>New start</Label>
        <Controller
          control={control}
          name="dateFrom"
          render={({ field }) => (
            <DatePicker
              id={`from-${rule.id}`}
              name="dateFrom"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              placeholder="Start date"
              data-testid={`correct-date-from-${rule.id}`}
            />
          )}
        />
        {errors.dateFrom && <p className="text-xs text-destructive">{errors.dateFrom.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`to-${rule.id}`}>New end</Label>
        <Controller
          control={control}
          name="dateTo"
          render={({ field }) => (
            <DatePicker
              id={`to-${rule.id}`}
              name="dateTo"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              placeholder="End date"
              data-testid={`correct-date-to-${rule.id}`}
            />
          )}
        />
        {errors.dateTo && <p className="text-xs text-destructive">{errors.dateTo.message}</p>}
      </div>
      <Button type="submit" size="sm" disabled={pending} data-testid={`save-dates-${rule.id}`}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}

function RemoveOverrideButton({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  const onClick = () => {
    startTransition(async () => {
      const result = await deleteBellCalendarRule(id, { error: null }, new FormData());
      if (result.error) toast.error(result.error);
      else toast.success('Date range removed.');
    });
  };
  return (
    <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onClick} data-testid={`delete-override-${id}`}>
      Remove
    </Button>
  );
}

export function RamadanOverrides({
  campusId,
  templates,
  rules,
}: {
  campusId: string;
  templates: { id: string; shift: string; code: string; name: string }[];
  rules: DateRangeRuleRow[];
}) {
  const [pending, startTransition] = useTransition();
  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<z.input<typeof createDateRangeBellRuleSchema>, unknown, CreateDateRangeBellRuleInput>({
    resolver: zodResolver(createDateRangeBellRuleSchema),
    defaultValues: DEFAULT_VALUES,
  });
  const selectedShift = watch('shift');
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  // The dropdown drops a value it has no option for, so a new timing is chosen once the list has it.
  useEffect(() => {
    if (!created || !templates.some((t) => t.id === created)) return;
    setValue('bellTemplateId', created, { shouldValidate: true });
    setCreated(null);
  }, [created, templates, setValue]);
  const shiftTemplates = templates.filter((t) => t.shift === selectedShift);

  const onSubmit = handleSubmit((values) => {
    const fd = new FormData();
    fd.set('shift', values.shift);
    fd.set('bellTemplateId', values.bellTemplateId);
    if (values.weekday !== undefined) fd.set('weekday', String(values.weekday));
    fd.set('dateFrom', values.dateFrom);
    if (values.dateTo) fd.set('dateTo', values.dateTo);
    // Above the weekday timings (50); a weekday-only range sits above the every-day range around it.
    fd.set('precedence', values.weekday !== undefined ? '110' : '100');
    if (values.note) fd.set('note', values.note);

    startTransition(async () => {
      const result = await createDateRangeBellRule(campusId, { error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Timing set for those dates.');
        reset(DEFAULT_VALUES);
      }
    });
  });

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Use a different timing between two dates, for example during Ramadan. It goes back to normal on its own the day
        after. Choose a day to use it only on that day, for example a shorter Ramadan Friday.
      </p>
      <form
        onSubmit={onSubmit}
        className="grid grid-cols-2 gap-3 rounded-lg border p-4 md:grid-cols-4"
        data-testid="create-date-rule-form"
        noValidate
      >
        <div className="space-y-1">
          <Label htmlFor="override-shift">Shift</Label>
          <Controller
            control={control}
            name="shift"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="override-shift" data-testid="override-shift-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BELL_SHIFTS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="override-template">Timing</Label>
          <Controller
            control={control}
            name="bellTemplateId"
            render={({ field }) => (
              <Select value={field.value ?? ''} onValueChange={field.onChange}>
                <SelectTrigger id="override-template" data-testid="override-template-trigger">
                  <SelectValue placeholder="Choose timing" />
                </SelectTrigger>
                <SelectContent>
                  {shiftTemplates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {errors.bellTemplateId && <p className="text-xs text-destructive">{errors.bellTemplateId.message}</p>}
          <button type="button" onClick={() => setAdding(true)} className="text-xs text-primary underline" data-testid="add-override-timing">
            Set new times
          </button>
        </div>
        <div className="space-y-1">
          <Label htmlFor="override-date-from">From</Label>
          <Controller
            control={control}
            name="dateFrom"
            render={({ field }) => (
              <DatePicker
                id="override-date-from"
                name="dateFrom"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="From date"
                data-testid="override-date-from"
              />
            )}
          />
          {errors.dateFrom && <p className="text-xs text-destructive">{errors.dateFrom.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="override-date-to">To</Label>
          <Controller
            control={control}
            name="dateTo"
            render={({ field }) => (
              <DatePicker
                id="override-date-to"
                name="dateTo"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="To date"
                data-testid="override-date-to"
              />
            )}
          />
          {errors.dateTo && <p className="text-xs text-destructive">{errors.dateTo.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="override-weekday">Day (optional)</Label>
          <Controller
            control={control}
            name="weekday"
            render={({ field }) => (
              <Select
                value={field.value !== undefined ? String(field.value) : 'ANY'}
                onValueChange={(v) => field.onChange(v === 'ANY' ? undefined : Number(v))}
              >
                <SelectTrigger id="override-weekday" data-testid="override-weekday-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ANY">Every day</SelectItem>
                  {WEEKDAY_LABELS.map((label, i) => (
                    <SelectItem key={label} value={String(i)}>
                      {label} only
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="override-note">Note (optional)</Label>
          <Input id="override-note" placeholder="Ramadan 1448" {...register('note')} />
        </div>
        <Button type="submit" disabled={pending} data-testid="create-date-rule-button" className="col-span-full w-fit">
          {pending ? 'Saving…' : 'Use this timing'}
        </Button>
      </form>
      <Modal open={adding} onClose={() => setAdding(false)} title="New timing" description="Name it, for example Ramadan, then set when each period starts and ends." size="xl">
        {adding && (
          <CreateBellTemplateForm
            campusId={campusId}
            makeDefault={false}
            shift={selectedShift}
            onCreated={(id, shift) => {
              setValue('shift', shift);
              setCreated(id);
              setAdding(false);
            }}
          />
        )}
      </Modal>

      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="no-date-rules">
          No date ranges yet. Add one above.
        </p>
      ) : (
        <div className="space-y-2">
          {rules.map((r) => (
            <Card key={r.id} data-testid={`date-rule-row-${r.id}`}>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-medium">
                    {r.date_from} → {r.date_to ?? r.date_from}{' '}
                    <span className="text-muted-foreground">
                      ({r.shift}
                      {r.weekday !== null ? `, ${WEEKDAY_LABELS[r.weekday]} only` : ''})
                    </span>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {r.bell_template?.name}
                    {r.note ? ` · ${r.note}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <CorrectDatesForm rule={r} />
                  <RemoveOverrideButton id={r.id} />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
