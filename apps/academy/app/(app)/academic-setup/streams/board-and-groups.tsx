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
import { addStandardStreams, setCampusBoardByName, setSectionStreamTo } from './actions';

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
