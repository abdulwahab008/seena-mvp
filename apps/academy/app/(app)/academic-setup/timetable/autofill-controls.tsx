'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { autofillSection, clearTimetable, copySection, fillOrder } from './autofill-actions';

const SELECT = 'h-9 rounded-md border bg-background px-2 text-sm';
const schema = z.object({ fromSectionId: z.string().min(1, 'Choose a class') });

const teachersNote = (n: number) => (n ? ` Added teachers to ${n} ${n === 1 ? 'lesson' : 'lessons'} that had none.` : '');

type SectionOption = { id: string; label: string };

export function AutofillControls({ versionId, sectionId, sections }: { versionId: string; sectionId: string; sections: SectionOption[] }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<'class' | 'all' | null>(null);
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
      toast.success(`Placed ${r.placed} ${r.placed === 1 ? 'period' : 'periods'}.${teachersNote(r.teachersAdded ?? 0)}${r.short ? ` Could not place: ${r.short}.` : ''}`);
    });
  const fillEvery = async () => {
      let placed = 0;
      let teachersAdded = 0;
      const short: string[] = [];
      const failed: string[] = [];
      const order = await fillOrder(versionId);
      const rank = (id: string) => (order.indexOf(id) + 1 || order.length + 1);
      for (const s of [...sections].sort((x, y) => rank(x.id) - rank(y.id))) {
        const r = await autofillSection(versionId, s.id);
        if (r.error) {
          failed.push(`${s.label} (${r.error})`);
          continue;
        }
        placed += r.placed ?? 0;
        teachersAdded += r.teachersAdded ?? 0;
        if (r.short) short.push(`${s.label}: ${r.short}`);
      }
      const done = sections.length - failed.length;
      const summary =
        `Placed ${placed} ${placed === 1 ? 'period' : 'periods'} across ${done} ${done === 1 ? 'class' : 'classes'}.${teachersNote(teachersAdded)}` +
        (short.length ? ` Some periods did not fit. ${short.join('. ')}.` : '');
      if (failed.length) toast.error(`${summary} Not filled: ${failed.join('; ')}`);
      else toast.success(summary);
  };
  const fillAll = () => startTransition(fillEvery);
  const clear = (all: boolean) =>
    startTransition(async () => {
      setConfirming(null);
      const r = await clearTimetable(versionId, all ? null : sectionId);
      if (r.error) return void toast.error(r.error);
      if (all) await fillEvery();
      else toast.success(`Cleared ${r.cleared} ${r.cleared === 1 ? 'period' : 'periods'} from this class.`);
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
      <Button variant="outline" onClick={() => setConfirming('class')} disabled={pending} data-testid="clear-class">
        Clear this class
      </Button>
      <Button variant="outline" onClick={() => setConfirming('all')} disabled={pending} data-testid="clear-and-refill">
        Clear all and fill again
      </Button>
      {confirming && (
        <Modal
          open
          onClose={() => setConfirming(null)}
          title={confirming === 'all' ? 'Clear every class and fill again?' : 'Clear this class?'}
          description={
            confirming === 'all'
              ? 'All lessons in this draft are removed, even ones you placed. Then every class is filled again.'
              : "Every lesson in this class's week is removed from this draft."
          }
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => clear(confirming === 'all')} data-testid="confirm-clear">
              {confirming === 'all' ? 'Clear and fill again' : 'Clear this class'}
            </Button>
          </div>
        </Modal>
      )}
      <p className="w-full text-xs text-muted-foreground">Uses each class&apos;s subjects, periods and teachers. Only empty periods are filled. A teacher or room is never in two places at once.</p>
    </div>
  );
}
