'use client';

import { useId, useState, useTransition } from 'react';
import { useForm, useFieldArray, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createBellTemplate, replaceBellTemplate } from './actions';
import { KIND_LABELS, SHIFT_LABELS } from './labels';
import { createBellTemplateSchema, BELL_SEGMENT_KINDS, BELL_SHIFTS, type CreateBellTemplateInput } from '@/lib/validation/academic-setup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Segment = CreateBellTemplateInput['segments'][number];

// The browser's own clock icon is loud and sits mid-field; keep it small and at the end.
const TIME = 'min-w-0 tabular-nums [&::-webkit-calendar-picker-indicator]:ms-auto [&::-webkit-calendar-picker-indicator]:opacity-40 [&::-webkit-calendar-picker-indicator]:hover:opacity-80';

const day = (rows: [Segment['kind'], string, string][]): Segment[] => rows.map(([kind, startTime, endTime]) => ({ kind, startTime, endTime }));

// Common Pakistani school days: assembly, eight 40-minute periods and one break, or a shorter seven-period day.
type Preset = { name: string; note: string; segments: Segment[] };

const AFTERNOON_PRESETS: Preset[] = [
  {
    name: '12:30 to 5:30',
    note: 'Seven 40-minute periods and a 20-minute break.',
    segments: day([
      ['TEACHING', '12:30', '13:10'],
      ['TEACHING', '13:10', '13:50'],
      ['TEACHING', '13:50', '14:30'],
      ['TEACHING', '14:30', '15:10'],
      ['BREAK', '15:10', '15:30'],
      ['TEACHING', '15:30', '16:10'],
      ['TEACHING', '16:10', '16:50'],
      ['TEACHING', '16:50', '17:30'],
    ]),
  },
  {
    name: '1:00 to 5:30',
    note: 'Six 40-minute periods and a 30-minute break.',
    segments: day([
      ['TEACHING', '13:00', '13:40'],
      ['TEACHING', '13:40', '14:20'],
      ['TEACHING', '14:20', '15:00'],
      ['BREAK', '15:00', '15:30'],
      ['TEACHING', '15:30', '16:10'],
      ['TEACHING', '16:10', '16:50'],
      ['TEACHING', '16:50', '17:30'],
    ]),
  },
];

const PRESETS: Preset[] = [
  {
    name: '7:30 to 1:30',
    note: 'Assembly, eight 40-minute periods and a 25-minute break.',
    segments: day([
      ['ASSEMBLY', '07:30', '07:45'],
      ['TEACHING', '07:45', '08:25'],
      ['TEACHING', '08:25', '09:05'],
      ['TEACHING', '09:05', '09:45'],
      ['TEACHING', '09:45', '10:25'],
      ['BREAK', '10:25', '10:50'],
      ['TEACHING', '10:50', '11:30'],
      ['TEACHING', '11:30', '12:10'],
      ['TEACHING', '12:10', '12:50'],
      ['TEACHING', '12:50', '13:30'],
    ]),
  },
  {
    name: '8:00 to 2:00',
    note: 'Assembly, eight 40-minute periods and a 25-minute break.',
    segments: day([
      ['ASSEMBLY', '08:00', '08:15'],
      ['TEACHING', '08:15', '08:55'],
      ['TEACHING', '08:55', '09:35'],
      ['TEACHING', '09:35', '10:15'],
      ['TEACHING', '10:15', '10:55'],
      ['BREAK', '10:55', '11:20'],
      ['TEACHING', '11:20', '12:00'],
      ['TEACHING', '12:00', '12:40'],
      ['TEACHING', '12:40', '13:20'],
      ['TEACHING', '13:20', '14:00'],
    ]),
  },
  {
    name: '8:00 to 1:15',
    note: 'Assembly, seven 40-minute periods and a 20-minute break.',
    segments: day([
      ['ASSEMBLY', '08:00', '08:15'],
      ['TEACHING', '08:15', '08:55'],
      ['TEACHING', '08:55', '09:35'],
      ['TEACHING', '09:35', '10:15'],
      ['BREAK', '10:15', '10:35'],
      ['TEACHING', '10:35', '11:15'],
      ['TEACHING', '11:15', '11:55'],
      ['TEACHING', '11:55', '12:35'],
      ['TEACHING', '12:35', '13:15'],
    ]),
  },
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

/**
 * Ready-made school days. The first one a school picks becomes its main timing (code REGULAR); picked
 * later from "Add another timing", a preset is saved under its own name.
 */
export function StandardTimingsCard({
  campusId,
  first = true,
  defaultShifts = ['MORNING', 'AFTERNOON'],
  afternoon = false,
}: {
  campusId: string;
  first?: boolean;
  /** Shifts that have no main timing yet: a ready-made timing saved for one becomes its main timing. */
  defaultShifts?: string[];
  /** The campus runs an afternoon shift, so offer afternoon timings too. */
  afternoon?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [shift, setShift] = useState<'MORNING' | 'AFTERNOON'>('MORNING');
  const [chosen, setChosen] = useState(0);
  const presets = shift === 'AFTERNOON' ? AFTERNOON_PRESETS : PRESETS;
  const preset = presets[chosen] ?? presets[0]!;
  let period = 0;

  const onClick = () =>
    startTransition(async () => {
      const code = shift === 'AFTERNOON' ? `PM_${codeFromName(preset.name)}` : first ? 'REGULAR' : codeFromName(preset.name);
      const result = await save(campusId, { shift, code, name: preset.name, segments: preset.segments, isDefault: defaultShifts.includes(shift) });
      if (result.error) toast.error(result.error);
      else toast.success(`${preset.name} saved. You can change it any time.`);
    });

  return (
    <div className={first ? 'space-y-4 rounded-lg border bg-card p-5' : 'space-y-4'} data-testid="standard-timings-card">
      <div className="space-y-1">
        <h2 className="font-semibold">{first ? 'Start with standard timings' : 'Ready-made timings'}</h2>
        <p className="text-sm text-muted-foreground">Pick the school day closest to yours. You can change it any time later.</p>
      </div>
      {afternoon && (
        <div className="flex gap-2" role="radiogroup" aria-label="Shift">
          {(['MORNING', 'AFTERNOON'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={s === shift}
              onClick={() => {
                setShift(s);
                setChosen(0);
              }}
              className={`rounded-md border px-3 py-1 text-xs ${s === shift ? 'border-primary bg-primary/5 text-primary' : 'hover:bg-muted'}`}
            >
              {SHIFT_LABELS[s]} shift
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Standard timings">
        {presets.map((p, i) => (
          <button
            key={p.name}
            type="button"
            role="radio"
            aria-checked={i === chosen}
            onClick={() => setChosen(i)}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium ${i === chosen ? 'border-primary bg-primary/5 text-primary' : 'hover:bg-muted'}`}
          >
            {p.name}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{preset.note}</p>
      <ul className="divide-y rounded-md border text-sm">
        {preset.segments.map((s) => (
          <li key={s.startTime} className="flex justify-between px-3 py-1.5">
            <span>{s.kind === 'TEACHING' ? `Period ${++period}` : KIND_LABELS[s.kind]}</span>
            <span className="tabular-nums text-muted-foreground">
              {s.startTime} – {s.endTime}
            </span>
          </li>
        ))}
      </ul>
      <Button type="button" onClick={onClick} disabled={pending} data-testid="use-standard-timings">
        {pending ? 'Saving…' : `Use ${preset.name}`}
      </Button>
    </div>
  );
}

type Editing = { id: string; name: string; segments: Segment[]; onDone: () => void };

type CreateProps = {
  campusId: string;
  makeDefault: boolean;
  editing?: Editing;
  /** Opened from the date-range form: the shift to start on, and who to tell about the new timing. */
  shift?: CreateBellTemplateInput['shift'];
  onCreated?: (id: string, shift: CreateBellTemplateInput['shift']) => void;
};

export function CreateBellTemplateForm({ campusId, makeDefault, editing, shift = 'MORNING', onCreated }: CreateProps) {
  const [pending, startTransition] = useTransition();
  const nameId = useId();
  const defaults: CreateBellTemplateInput = {
    shift,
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
        if (result.id) onCreated?.(result.id, values.shift);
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
                <SelectTrigger aria-label="Shift" data-testid="bell-shift-trigger">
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
        <div className="hidden gap-2 sm:grid sm:grid-cols-[1fr_1.1fr_1.1fr_5rem] text-xs font-medium text-muted-foreground">
          <span>What</span>
          <span>Starts</span>
          <span>Ends</span>
        </div>
        {fields.map((field, i) => (
          <div key={field.id} className="grid min-w-0 grid-cols-1 items-center gap-2 rounded-lg border p-3 min-[420px]:grid-cols-2 sm:grid-cols-[1fr_1.1fr_1.1fr_5rem] sm:border-0 sm:p-0">
            <Controller
              control={control}
              name={`segments.${i}.kind`}
              render={({ field: kindField }) => (
                <Select value={kindField.value} onValueChange={kindField.onChange}>
                  <SelectTrigger className="min-w-0 min-[420px]:max-sm:col-span-2" data-testid={`segment-kind-trigger-${i}`} aria-label={`Row ${i + 1} type`}>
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
            <label className="min-w-0 text-sm">
              <span className="mb-1 block sm:hidden">Starts</span>
              <Input type="time" step={300} className={TIME} aria-label={`Row ${i + 1} starts`} data-testid={`segment-start-${i}`} {...register(`segments.${i}.startTime`)} />
            </label>
            <label className="min-w-0 text-sm">
              <span className="mb-1 block sm:hidden">Ends</span>
              <Input type="time" step={300} className={TIME} aria-label={`Row ${i + 1} ends`} data-testid={`segment-end-${i}`} {...register(`segments.${i}.endTime`)} />
            </label>
            <Button type="button" variant="ghost" size="sm" className="min-[420px]:max-sm:col-span-2" aria-label={`Remove row ${i + 1}`} onClick={() => remove(i)} disabled={fields.length <= 1}>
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

      {!editing && !onCreated && (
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
