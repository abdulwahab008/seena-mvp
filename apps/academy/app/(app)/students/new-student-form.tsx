'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createStudent } from './actions';
import { createStudentSchema, type CreateStudentInput } from '@/lib/validation/students';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';

type Campus = { id: string; code: string; name: string };
type Section = { id: string; campusId: string; label: string };

export function NewStudentForm({ campuses, sections }: { campuses: Campus[]; sections: Section[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    setError,
    formState: { errors },
  } = useForm<CreateStudentInput>({
    resolver: zodResolver(createStudentSchema),
    defaultValues: { campusId: campuses[0]?.id ?? '' },
  });

  const campusId = watch('campusId');
  const campusSections = sections.filter((s) => s.campusId === campusId);

  const onSubmit = handleSubmit((values) => {
    if (!values.sectionId && campusSections.length > 0) return setError('sectionId', { message: 'Choose a class' }, { shouldFocus: true });
    const fd = new FormData();
    fd.set('campusId', values.campusId);
    fd.set('nameEn', values.nameEn);
    if (values.nameUr) fd.set('nameUr', values.nameUr);
    fd.set('dob', values.dob);
    fd.set('gender', values.gender);
    if (values.fatherNameEn) fd.set('fatherNameEn', values.fatherNameEn);
    if (values.fatherNameUr) fd.set('fatherNameUr', values.fatherNameUr);
    if (values.bFormNo) fd.set('bFormNo', values.bFormNo);
    if (values.sectionId) fd.set('sectionId', values.sectionId);

    startTransition(async () => {
      const result = await createStudent({ error: null, studentId: null }, fd);
      if (result.error || !result.studentId) {
        toast.error(result.error ?? 'Could not save the student.');
        return;
      }
      if (result.enrolError) toast.warning(`${values.nameEn} admitted, but not placed in the class: ${result.enrolError}`);
      else toast.success(`${values.nameEn} admitted.`);
      router.push(`/students/${result.studentId}`);
    });
  });

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 rounded-lg border p-4 md:grid-cols-3" noValidate>
      <div className="space-y-1">
        <Label htmlFor="campusId">Campus</Label>
        <Controller
          control={control}
          name="campusId"
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={(v) => {
                field.onChange(v);
                setValue('sectionId', '');
              }}
            >
              <SelectTrigger id="campusId" data-testid="student-campus-trigger">
                <SelectValue placeholder="Choose a campus" />
              </SelectTrigger>
              <SelectContent>
                {campuses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.campusId && <p className="text-xs text-destructive">{errors.campusId.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="nameEn">Name</Label>
        <Input id="nameEn" {...register('nameEn')} />
        {errors.nameEn && <p className="text-xs text-destructive">{errors.nameEn.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="nameUr">Name (Urdu)</Label>
        <Input id="nameUr" {...register('nameUr')} />
        {errors.nameUr && <p className="text-xs text-destructive">{errors.nameUr.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="dob">Date of birth</Label>
        <Controller
          control={control}
          name="dob"
          render={({ field }) => (
            <DatePicker
              id="dob"
              value={field.value}
              onChange={field.onChange}
              placeholder="Choose date of birth"
              data-testid="student-dob-picker"
            />
          )}
        />
        {errors.dob && <p className="text-xs text-destructive">{errors.dob.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="gender">Gender</Label>
        <Controller
          control={control}
          name="gender"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="gender" data-testid="student-gender-trigger">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="male">Male</SelectItem>
                <SelectItem value="female">Female</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          )}
        />
        {errors.gender && <p className="text-xs text-destructive">Choose a gender.</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="fatherNameEn">Father's name</Label>
        <Input id="fatherNameEn" {...register('fatherNameEn')} />
        {errors.fatherNameEn && <p className="text-xs text-destructive">{errors.fatherNameEn.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="bFormNo">B-Form number (optional)</Label>
        <Input id="bFormNo" placeholder="3520212345678" {...register('bFormNo')} />
        {errors.bFormNo && <p className="text-xs text-destructive">{errors.bFormNo.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="sectionId">Class</Label>
        <Controller
          control={control}
          name="sectionId"
          render={({ field }) => (
            <Select value={field.value ?? ''} onValueChange={field.onChange}>
              <SelectTrigger id="sectionId" data-testid="student-section-trigger">
                <SelectValue placeholder={campusSections.length ? 'Choose a class' : 'No classes yet'} />
              </SelectTrigger>
              <SelectContent>
                {campusSections.map((sec) => (
                  <SelectItem key={sec.id} value={sec.id}>
                    {sec.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.sectionId && <p className="text-xs text-destructive">{errors.sectionId.message}</p>}
      </div>

      <Button type="submit" disabled={pending} className="col-span-full w-fit">
        {pending ? 'Saving…' : 'Admit student'}
      </Button>
    </form>
  );
}
