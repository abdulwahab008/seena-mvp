'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { compressImage } from '@/lib/uploads/compress-image';
import { submitHomework, type SubmitResult } from './actions';
import { Button } from '@/components/ui/button';
import { t, type Lang } from '@/lib/i18n/messages';

const schemaFor = (lang: Lang) => z.object({ text: z.string().max(2000, t(lang, 'hw.form.textTooLong')).optional() });
type FormValues = z.infer<ReturnType<typeof schemaFor>>;
const MAX_BYTES = 5 * 1024 * 1024;

export function SubmitForm({ homeworkId, enrolmentId, locked, lang }: { homeworkId: string; enrolmentId: string; locked: boolean; lang: Lang }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<SubmitResult | null>(null);
  const form = useForm<FormValues>({ resolver: zodResolver(schemaFor(lang)), defaultValues: { text: '' } });

  const onSubmit = form.handleSubmit((v) =>
    startTransition(async () => {
      setResult(null);
      const picked = Array.from(fileRef.current?.files ?? []);
      const files = await Promise.all(picked.map((f) => compressImage(f)));
      const tooBig = files.find((f) => f.size > MAX_BYTES);
      if (tooBig) return setResult({ error: t(lang, 'hw.form.fileTooBig', { name: tooBig.name }) });
      if (files.length > 5) return setResult({ error: t(lang, 'hw.form.tooManyFiles') });
      const fd = new FormData();
      fd.set('homeworkId', homeworkId);
      fd.set('enrolmentId', enrolmentId);
      fd.set('text', v.text ?? '');
      for (const f of files) fd.append('files', f);
      const r = await submitHomework(fd);
      setResult(r);
      if (!r.error) {
        toast.success(t(lang, 'hw.form.submitted'));
        form.reset({ text: '' });
        if (fileRef.current) fileRef.current.value = '';
        router.refresh();
      }
    }),
  );

  if (locked) return <p className="text-sm text-muted-foreground">{t(lang, 'hw.form.locked')}</p>;
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <div className="space-y-1">
        <label htmlFor="hwText" className="text-sm font-medium">
          {t(lang, 'hw.form.answer')}
        </label>
        <textarea id="hwText" rows={4} dir="auto" className="w-full rounded-md border bg-background px-3 py-2 text-sm" {...form.register('text')} />
        {form.formState.errors.text && <p className="text-sm text-destructive">{form.formState.errors.text.message}</p>}
      </div>
      <div className="space-y-1">
        <label htmlFor="hwFiles" className="text-sm font-medium">
          {t(lang, 'hw.form.files')}
        </label>
        <input id="hwFiles" ref={fileRef} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="block text-sm" />
      </div>
      {result?.error && (
        <p role="alert" className="text-sm text-destructive" data-testid="submit-error">
          {result.error}
        </p>
      )}
      {result?.done && (
        <p role="status" className="text-sm text-emerald-700" data-testid="submit-done">
          {t(lang, 'hw.form.doneVersion', { version: String(result.done.version) })}
          {result.done.isLate ? t(lang, 'hw.form.doneLate', { minutes: String(result.done.lateByMinutes) }) : ''}.
        </p>
      )}
      <Button type="submit" disabled={pending} data-testid="submit-work">
        {pending ? t(lang, 'hw.form.uploading') : t(lang, 'hw.form.submit')}
      </Button>
    </form>
  );
}
