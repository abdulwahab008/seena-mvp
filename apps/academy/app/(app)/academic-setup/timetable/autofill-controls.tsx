'use client';

import { useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { autofillSection, copySection } from './autofill-actions';

const SELECT = 'h-9 rounded-md border bg-background px-2 text-sm';
const schema = z.object({ fromSectionId: z.string().min(1, 'Choose a section') });

type SectionOption = { id: string; label: string };

export function AutofillControls({ versionId, sectionId, sections }: { versionId: string; sectionId: string; sections: SectionOption[] }) {
  const [pending, startTransition] = useTransition();
  const otherSections = sections.filter((s) => s.id !== sectionId);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { fromSectionId: '' } });
  const fill = () =>
    startTransition(async () => {
      const r = await autofillSection(versionId, sectionId);
      if (r.error) return void toast.error(r.error);
      const short = (r.unplaced ?? []).map((u) => `${u.subject} (${u.missing})`).join(', ');
      toast.success(`Placed ${r.placed} ${r.placed === 1 ? 'period' : 'periods'}.${short ? ` Could not place: ${short}.` : ''}`);
    });
  const fillAll = () =>
    startTransition(async () => {
      let placed = 0;
      const short: string[] = [];
      const failed: string[] = [];
      for (const s of sections) {
        const r = await autofillSection(versionId, s.id);
        if (r.error) {
          failed.push(`${s.label} (${r.error})`);
          continue;
        }
        placed += r.placed ?? 0;
        if (r.unplaced?.length) short.push(s.label);
      }
      const done = sections.length - failed.length;
      const summary =
        `Placed ${placed} ${placed === 1 ? 'period' : 'periods'} across ${done} ${done === 1 ? 'class' : 'classes'}.` +
        (short.length ? ` Some periods did not fit in: ${short.join(', ')}. Open those classes to see what is missing.` : '');
      if (failed.length) toast.error(`${summary} Not filled: ${failed.join('; ')}`);
      else toast.success(summary);
    });
  const copy = handleSubmit((v) =>
    startTransition(async () => {
      const r = await copySection(versionId, v.fromSectionId, sectionId);
      if (r.error) return void toast.error(r.error);
      toast.success(`Copied ${r.copied} ${r.copied === 1 ? 'period' : 'periods'}${r.skipped ? `; ${r.skipped} skipped where a teacher or room was already busy` : ''}.`);
    }),
  );
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border p-3" data-testid="autofill-controls">
      <Button onClick={fillAll} disabled={pending} data-testid="fill-all-classes">
        {pending ? 'Filling…' : 'Fill all classes automatically'}
      </Button>
      <Button variant="outline" onClick={fill} disabled={pending}>
        Fill this class only
      </Button>
      {otherSections.length > 0 && (
        <form onSubmit={copy} className="flex items-end gap-2" noValidate>
          <div className="space-y-1">
            <Label htmlFor="tt-copy-from">Copy another class's week</Label>
            <select id="tt-copy-from" className={SELECT} {...register('fromSectionId')}>
              <option value="">Choose…</option>
              {otherSections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            {errors.fromSectionId && <p className="text-xs text-destructive">{errors.fromSectionId.message}</p>}
          </div>
          <Button type="submit" variant="outline" disabled={pending}>
            Copy
          </Button>
        </form>
      )}
      <p className="w-full text-xs text-muted-foreground">Uses each class&apos;s subjects, periods per week and teachers. Only empty periods are filled, and a teacher or room is never put in two places at once.</p>
    </div>
  );
}
