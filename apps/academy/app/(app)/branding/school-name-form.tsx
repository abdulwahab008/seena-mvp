'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { saveSchoolName } from './school-name-actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter the school name').max(150, 'Keep it under 150 characters'),
  nameUr: z.string().trim().max(150, 'Keep it under 150 characters'),
});
type Values = z.infer<typeof schema>;

export function SchoolNameForm({ name, nameUr, canEdit }: { name: string; nameUr: string; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name, nameUr } });

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await saveSchoolName(v);
      if (r.error) return void toast.error(r.error);
      toast.success('School name saved.');
      router.refresh();
    }),
  );

  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate data-testid="school-name-form">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="school-name">School name</Label>
          <Input id="school-name" disabled={!canEdit} {...register('name')} />
          {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="school-name-ur">School name in Urdu (optional)</Label>
          <Input id="school-name-ur" dir="rtl" disabled={!canEdit} {...register('nameUr')} />
          {errors.nameUr && <p className="text-xs text-destructive">{errors.nameUr.message}</p>}
        </div>
      </div>
      {canEdit ? (
        <Button type="submit" size="sm" disabled={pending || !isDirty} data-testid="save-school-name">
          {pending ? 'Saving…' : 'Save name'}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">Only the owner can change the school name.</p>
      )}
    </form>
  );
}
