'use client';

import { useId, useTransition } from 'react';
import { useForm, useFieldArray, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createBellTemplate, replaceBellTemplate } from './actions';
import { KIND_LABELS, SHIFT_LABELS } from './labels';
import { createBellTemplateSchema, BELL_SEGMENT_KINDS, BELL_SHIFTS, type CreateBellTemplateInput } from '@/lib/validation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Segment = CreateBellTemplateInput['segments'][number];

// The browser's own clock icon is loud and sits mid-field; keep it small and at the end.
const TIME = 'tabular-nums [&::-webkit-calendar-picker-indicator]:ml-auto [&::-webkit-calendar-picker-indicator]:opacity-40 [&::-webkit-calendar-picker-indicator]:hover:opacity-80';

const STANDARD_DAY: Segment[] = [
  { kind: 'ASSEMBLY', startTime: '08:00', endTime: '08:15' },
  { kind: 'TEACHING', startTime: '08:15', endTime: '08:55' },
  { kind: 'TEACHING', startTime: '08:55', endTime: '09:35' },
  { kind: 'TEACHING', startTime: '09:35', endTime: '10:15' },
  { kind: 'BREAK', startTime: '10:15', endTime: '10:35' },
  { kind: 'TEACHING', startTime: '10:35', endTime: '11:15' },
  { kind: 'TEACHING', startTime: '11:15', endTime: '11:55' },
  { kind: 'TEACHING', startTime: '11:55', endTime: '12:35' },
  { kind: 'TEACHING', startTime: '12:35', endTime: '13:15' },
];

// The code is a database key nobody needs to type; it follows from the name.
function codeFromName(name: string) {
  const code = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
  // An Urdu name has no A–Z letters to build a code from.
  return code || (name.trim() ? `TIMING_${Date.now().toString(36).toUpperCase()}` : '');
}

function save(campusId: string, values: CreateBellTemplateInput) {
  const fd = new FormData();
  fd.set('shift', values.shift);
  fd.set('code', values.code);
  fd.set('name', values.name);
  fd.set('segments', JSON.stringify(values.segments));
  if (values.isDefault) fd.set('isDefault', 'on');
  return createBellTemplate(campusId, { error: null }, fd);
}

export function StandardTimingsCard({ campusId }: { campusId: string }) {
  const [pending, startTransition] = useTransition();
  let period = 0;

  const onClick = () =>
    startTransition(async () => {
      const result = await save(campusId, { shift: 'MORNING', code: 'REGULAR', name: 'Regular day', segments: STANDARD_DAY, isDefault: true });
      if (result.error) toast.error(result.error);
      else toast.success('School timings saved. You can change any time.');
    });

  return (
    <div className="space-y-4 rounded-lg border bg-card p-5" data-testid="standard-timings-card">
      <div className="space-y-1">
        <h2 className="font-semibold">Start with standard timings</h2>
        <p className="text-sm text-muted-foreground">8:00 to 1:15, seven periods and one break. You can change any time after saving.</p>
      </div>
      <ul className="divide-y rounded-md border text-sm">
        {STANDARD_DAY.map((s) => (
          <li key={s.startTime} className="flex justify-between px-3 py-1.5">
            <span>{s.kind === 'TEACHING' ? `Period ${++period}` : KIND_LABELS[s.kind]}</span>
            <span className="tabular-nums text-muted-foreground">
              {s.startTime} – {s.endTime}
            </span>
          </li>
        ))}
      </ul>
      <Button type="button" onClick={onClick} disabled={pending} data-testid="use-standard-timings">
        {pending ? 'Saving…' : 'Use these timings'}
      </Button>
    </div>
  );
}

type Editing = { id: string; name: string; segments: Segment[]; onDone: () => void };

export function CreateBellTemplateForm({ campusId, makeDefault, editing }: { campusId: string; makeDefault: boolean; editing?: Editing }) {
  const [pending, startTransition] = useTransition();
  const nameId = useId();
  const defaults: CreateBellTemplateInput = {
    shift: 'MORNING',
    // Editing keeps the stored code; this value only satisfies the shared schema.
    code: editing ? 'EDIT' : '',
    name: editing?.name ?? '',
    segments: editing?.segments ?? [{ kind: 'TEACHING', startTime: '', endTime: '' }],
    isDefault: makeDefault,
  };
  const {
    register,
    control,
    handleSubmit,
    reset,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<CreateBellTemplateInput>({ resolver: zodResolver(createBellTemplateSchema), defaultValues: defaults });
  const { fields, append, remove } = useFieldArray({ control, name: 'segments' });

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      if (editing) {
        const result = await replaceBellTemplate(editing.id, { name: values.name, segments: values.segments });
        if (result.error) return void toast.error(result.error);
        toast.success(`${values.name} saved.`);
        return editing.onDone();
      }
      const result = await save(campusId, values);
      if (result.error) toast.error(result.error);
      else {
        toast.success(`${values.name} created.`);
        reset({ ...defaults, isDefault: false });
      }
    });
  });

  const addRow = () => {
    const rows = getValues('segments');
    append({ kind: 'TEACHING', startTime: rows[rows.length - 1]?.endTime ?? '', endTime: '' });
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4" data-testid="create-bell-template-form" noValidate>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <div className="space-y-1">
          <Label htmlFor={nameId}>Name</Label>
          <Input
            id={nameId}
            placeholder="e.g. Friday"
            {...register('name', { onChange: (e) => !editing && setValue('code', codeFromName(e.target.value)) })}
          />
          {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
        </div>
        {!editing && (
        <div className="space-y-1">
          <Label>Shift</Label>
          <Controller
            control={control}
            name="shift"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger data-testid="bell-shift-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BELL_SHIFTS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SHIFT_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-[minmax(7rem,1fr)_minmax(8.5rem,1fr)_minmax(8.5rem,1fr)_4.5rem] gap-2 text-xs font-medium text-muted-foreground">
          <span>What</span>
          <span>Starts</span>
          <span>Ends</span>
        </div>
        {fields.map((field, i) => (
          <div key={field.id} className="grid grid-cols-[minmax(7rem,1fr)_minmax(8.5rem,1fr)_minmax(8.5rem,1fr)_4.5rem] items-center gap-2">
            <Controller
              control={control}
              name={`segments.${i}.kind`}
              render={({ field: kindField }) => (
                <Select value={kindField.value} onValueChange={kindField.onChange}>
                  <SelectTrigger data-testid={`segment-kind-trigger-${i}`} aria-label={`Row ${i + 1} type`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BELL_SEGMENT_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {KIND_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <Input type="time" step={300} className={TIME} aria-label={`Row ${i + 1} starts`} data-testid={`segment-start-${i}`} {...register(`segments.${i}.startTime`)} />
            <Input type="time" step={300} className={TIME} aria-label={`Row ${i + 1} ends`} data-testid={`segment-end-${i}`} {...register(`segments.${i}.endTime`)} />
            <Button type="button" variant="ghost" size="sm" onClick={() => remove(i)} disabled={fields.length <= 1}>
              Remove
            </Button>
          </div>
        ))}
        {fields.map((field, i) => {
          const e = errors.segments?.[i];
          const msg = e?.startTime?.message ?? e?.endTime?.message;
          return msg ? <p key={field.id} className="text-sm text-destructive">Row {i + 1}: {msg}</p> : null;
        })}
        {errors.segments?.root?.message && <p className="text-sm text-destructive">{errors.segments.root.message}</p>}
        <Button type="button" variant="outline" size="sm" data-testid="add-segment-button" onClick={addRow}>
          Add row
        </Button>
      </div>

      {!editing && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" {...register('isDefault')} />
          Use as the main timing for this shift
        </label>
      )}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending} data-testid={editing ? 'save-timing-edit' : 'create-bell-template-button'}>
          {pending ? 'Saving…' : editing ? 'Save changes' : 'Save timing'}
        </Button>
        {editing && (
          <Button type="button" variant="ghost" onClick={editing.onDone} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
