'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { PROVINCES } from '@/lib/pakistan-boards';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { addStandardStreams, setCampusBoardByName, setHomeworkLoad, setHomeworkNotificationCap, setMarkPrecision, setSectionStreamTo } from './actions';

const SELECT = 'h-9 w-full rounded-md border bg-background px-2 text-sm';
const boardSchema = z.object({ province: z.string().min(1, 'Choose a province.'), board: z.string().min(1, 'Choose a board.') });

export function BoardPicker({ campusId, campusName, currentCode }: { campusId: string; campusName: string; currentCode: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const currentProvince = PROVINCES.find((p) => p.boards.some((b) => b.code === currentCode))?.name ?? '';
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = useForm<z.infer<typeof boardSchema>>({ resolver: zodResolver(boardSchema), defaultValues: { province: currentProvince, board: currentCode ?? '' } });
  const province = PROVINCES.find((p) => p.name === watch('province'));
  const chosen = province?.boards.find((b) => b.code === watch('board'));

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await setCampusBoardByName(campusId, v.board);
      if (r.error) return void toast.error(r.error);
      toast.success(r.message ?? 'Board saved.');
      router.refresh();
    }),
  );

  return (
    <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end" noValidate data-testid={`board-picker-${campusName}`}>
      <div className="space-y-1">
        <Label htmlFor={`province-${campusId}`}>Province</Label>
        <select
          id={`province-${campusId}`}
          className={SELECT}
          {...register('province', { onChange: () => setValue('board', '', { shouldDirty: true }) })}
        >
          <option value="">Choose province</option>
          {PROVINCES.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        {errors.province && <p className="text-xs text-destructive">{errors.province.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`board-${campusId}`}>Board</Label>
        <select id={`board-${campusId}`} className={SELECT} disabled={!province} {...register('board')}>
          <option value="">{province ? 'Choose board' : 'Choose a province first'}</option>
          {province?.boards.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name}
            </option>
          ))}
        </select>
        {errors.board && <p className="text-xs text-destructive">{errors.board.message}</p>}
      </div>
      <Button type="submit" disabled={pending || !isDirty}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
      {chosen?.borrowedRules && (
        <p className="text-xs text-amber-700 sm:col-span-3">
          This board&apos;s own grading scale is not in the app yet, so results use the Federal Board scale for now.
        </p>
      )}
    </form>
  );
}

export function StandardGroupButtons({ family }: { family: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const add = (kind: 'matric' | 'inter') =>
    startTransition(async () => {
      const r = await addStandardStreams(kind, family);
      if (r.error) return void toast.error(r.error);
      toast.success(r.message ?? 'Groups added.');
      router.refresh();
    });
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => add('matric')} data-testid="add-matric-groups">
        Add Science and Arts (from Class 9)
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => add('inter')} data-testid="add-inter-groups">
        Add Pre-Medical, Pre-Engineering, ICS, I.Com (from Class 11)
      </Button>
    </div>
  );
}

export function SectionGroupSelect({
  sectionId,
  label,
  streamId,
  options,
}: {
  sectionId: string;
  label: string;
  streamId: string | null;
  options: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const change = (value: string) =>
    startTransition(async () => {
      const r = await setSectionStreamTo(sectionId, value);
      if (r.error) return void toast.error(r.error);
      toast.success(value ? `${label}: group saved.` : `${label}: no group.`);
      router.refresh();
    });
  return (
    <select
      aria-label={`Group for ${label}`}
      className={`${SELECT} max-w-56`}
      value={streamId ?? ''}
      disabled={pending}
      onChange={(e) => change(e.target.value)}
      data-testid={`section-group-${label}`}
    >
      <option value="">No group</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

type CampusRules = { precision: '0' | '1' | '2'; maxAssignments: string; maxMinutes: string };
const rulesSchema = z.object({
  campusId: z.string().min(1, 'Choose a campus.'),
  precision: z.enum(['0', '1', '2']),
  maxAssignments: z.string().refine((v) => v === '' || (/^\d+$/.test(v) && +v >= 1 && +v <= 20), 'Enter 1 to 20, or leave empty.'),
  maxMinutes: z.string().refine((v) => v === '' || (/^\d+$/.test(v) && +v >= 1 && +v <= 600), 'Enter 1 to 600, or leave empty.'),
  cap: z.string().refine((v) => /^\d+$/.test(v) && +v <= 5000, 'Enter 0 to 5000.'),
});
type RulesValues = z.infer<typeof rulesSchema>;

/** Marks and homework rules as one short list with one Save, instead of three small forms. */
export function RulesForm({
  campuses,
  initialCampusId,
  rulesByCampus,
  cap,
}: {
  campuses: { value: string; label: string }[];
  initialCampusId: string;
  rulesByCampus: Record<string, CampusRules>;
  cap: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const blank: CampusRules = { precision: '0', maxAssignments: '', maxMinutes: '' };
  const {
    register,
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<RulesValues>({ resolver: zodResolver(rulesSchema), defaultValues: { campusId: initialCampusId, cap, ...(rulesByCampus[initialCampusId] ?? blank) } });

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      if (dirtyFields.precision) {
        const r = await setMarkPrecision({ campusId: v.campusId, precision: v.precision });
        if (r.error) return void toast.error(r.error);
      }
      if ((dirtyFields.maxAssignments || dirtyFields.maxMinutes) && (v.maxAssignments || v.maxMinutes)) {
        const r = await setHomeworkLoad({ campusId: v.campusId, maxAssignments: v.maxAssignments, maxMinutes: v.maxMinutes });
        if (r.error) return void toast.error(r.error);
      }
      if (dirtyFields.cap) {
        const r = await setHomeworkNotificationCap({ cap: v.cap });
        if (r.error) return void toast.error(r.error);
      }
      toast.success('Rules saved.');
      reset(v);
      router.refresh();
    }),
  );

  const row = 'grid gap-1 py-3 sm:grid-cols-[1fr_14rem] sm:items-center sm:gap-6';
  const field = 'h-9 w-full rounded-md border bg-background px-2 text-sm';
  return (
    <form onSubmit={onSubmit} className="space-y-1" noValidate data-testid="rules-form">
      {campuses.length > 1 && (
        <div className={row}>
          <Label htmlFor="rules-campus">Campus</Label>
          <select
            id="rules-campus"
            className={field}
            {...register('campusId', {
              onChange: (e) => reset({ ...getValues(), campusId: e.target.value, ...(rulesByCampus[e.target.value] ?? blank) }),
            })}
          >
            {campuses.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="divide-y">
        <div className={row}>
          <Label htmlFor="rules-precision">How marks are typed</Label>
          <select id="rules-precision" className={field} {...register('precision')}>
            <option value="0">Whole marks only (45)</option>
            <option value="1">One decimal (45.5)</option>
            <option value="2">Two decimals (45.25)</option>
          </select>
        </div>
        <div className={row}>
          <div>
            <Label htmlFor="rules-assignments">Most homework a section gets in a day</Label>
            <p className="text-xs text-muted-foreground">Number of assignments. Empty means no limit.</p>
          </div>
          <div>
            <input id="rules-assignments" type="number" min={1} max={20} placeholder="No limit" className={field} {...register('maxAssignments')} />
            {errors.maxAssignments && <p className="text-xs text-destructive">{errors.maxAssignments.message}</p>}
          </div>
        </div>
        <div className={row}>
          <div>
            <Label htmlFor="rules-minutes">Most homework time in a day</Label>
            <p className="text-xs text-muted-foreground">In minutes. Empty means no limit.</p>
          </div>
          <div>
            <input id="rules-minutes" type="number" min={1} max={600} placeholder="No limit" className={field} {...register('maxMinutes')} />
            {errors.maxMinutes && <p className="text-xs text-destructive">{errors.maxMinutes.message}</p>}
          </div>
        </div>
        <div className={row}>
          <div>
            <Label htmlFor="rules-cap">Most homework messages to parents in a day</Label>
            <p className="text-xs text-muted-foreground">For the whole school, so a busy day cannot use up your SMS credit.</p>
          </div>
          <div>
            <input id="rules-cap" type="number" min={0} max={5000} className={field} {...register('cap')} />
            {errors.cap && <p className="text-xs text-destructive">{errors.cap.message}</p>}
          </div>
        </div>
      </div>
      <div className="pt-3">
        <Button type="submit" disabled={pending || !isDirty} data-testid="rules-save">
          {pending ? 'Saving…' : 'Save rules'}
        </Button>
      </div>
    </form>
  );
}
