'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { addStaffQualification, verifyStaffQualification, getStaffDocumentSignedUrl } from './actions';
import { addStaffQualificationSchema, QUALIFICATION_LEVELS, type AddStaffQualificationInput } from '@/lib/validation/staff';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export type StaffOption = { id: string; name: string };
export type QualificationRow = {
  id: string;
  staffName: string;
  level: (typeof QUALIFICATION_LEVELS)[number];
  discipline: string;
  institution: string;
  year_completed: number;
  verification_status: 'pending' | 'verified' | 'rejected';
  document_id: string | null;
};

const LEVEL_LABEL: Record<(typeof QUALIFICATION_LEVELS)[number], string> = {
  matric: 'Matric',
  intermediate: 'Intermediate (FA / FSc)',
  diploma: 'Diploma',
  certification: 'Certificate',
  bachelor: "Bachelor's",
  master: "Master's",
  mphil: 'MPhil',
  phd: 'PhD',
};
const STATUS: Record<QualificationRow['verification_status'], { label: string; className: string }> = {
  pending: { label: 'Not checked yet', className: 'text-muted-foreground' },
  verified: { label: 'Verified', className: 'text-emerald-700' },
  rejected: { label: 'Rejected', className: 'text-destructive' },
};

export function QualificationRegistry({ staff, qualifications, canVerify }: { staff: StaffOption[]; qualifications: QualificationRow[]; canVerify: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const {
    handleSubmit,
    control,
    register,
    reset,
    formState: { errors },
  } = useForm<AddStaffQualificationInput>({
    resolver: zodResolver(addStaffQualificationSchema),
    defaultValues: staff.length === 1 ? { staffId: staff[0]!.id } : undefined,
  });

  const onAdd = handleSubmit((v) => {
    const fd = new FormData();
    fd.set('staffId', v.staffId);
    fd.set('level', v.level);
    fd.set('discipline', v.discipline);
    fd.set('institution', v.institution);
    fd.set('yearCompleted', String(v.yearCompleted));
    if (file) fd.set('document', file);
    startTransition(async () => {
      const r = await addStaffQualification({ error: null }, fd);
      if (r.error) return void toast.error(r.error);
      toast.success('Qualification saved.');
      reset({ staffId: v.staffId, discipline: '', institution: '' });
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      router.refresh();
    });
  });

  const decide = (id: string, status: 'verified' | 'rejected') => {
    const fd = new FormData();
    fd.set('qualificationId', id);
    fd.set('status', status);
    startTransition(async () => {
      const r = await verifyStaffQualification({ error: null }, fd);
      if (r.error) return void toast.error(r.error);
      toast.success(status === 'verified' ? 'Qualification verified.' : 'Qualification rejected.');
      router.refresh();
    });
  };

  const openFile = (documentId: string) =>
    startTransition(async () => {
      const r = await getStaffDocumentSignedUrl(documentId);
      if (r.error || !r.url) return void toast.error(r.error ?? 'Could not open the file.');
      window.open(r.url, '_blank', 'noopener');
    });

  return (
    <div className="space-y-6">
      <form onSubmit={onAdd} className="space-y-4 rounded-lg border bg-card p-5" noValidate>
        <h2 className="font-semibold">Add a qualification</h2>
        {staff.length === 0 ? (
          <p className="text-sm text-muted-foreground">No staff yet. Register staff first, then record their qualifications here.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Staff member</Label>
                <Controller
                  control={control}
                  name="staffId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger aria-label="Staff member" data-testid="qualification-staff-trigger">
                        <SelectValue placeholder="Choose staff member" />
                      </SelectTrigger>
                      <SelectContent>
                        {staff.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.staffId && <p className="text-xs text-destructive">Choose a staff member.</p>}
              </div>
              <div className="space-y-1">
                <Label>Qualification</Label>
                <Controller
                  control={control}
                  name="level"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger aria-label="Qualification" data-testid="qualification-level-trigger">
                        <SelectValue placeholder="Choose level" />
                      </SelectTrigger>
                      <SelectContent>
                        {QUALIFICATION_LEVELS.map((l) => (
                          <SelectItem key={l} value={l}>
                            {LEVEL_LABEL[l]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.level && <p className="text-xs text-destructive">Choose a level.</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-discipline">Subject</Label>
                <Input id="q-discipline" placeholder="e.g. Chemistry" data-testid="qualification-discipline-input" {...register('discipline')} />
                {errors.discipline && <p className="text-xs text-destructive">{errors.discipline.message}</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-institution">University or board</Label>
                <Input id="q-institution" placeholder="e.g. University of the Punjab" data-testid="qualification-institution-input" {...register('institution')} />
                {errors.institution && <p className="text-xs text-destructive">{errors.institution.message}</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-year">Year passed</Label>
                <Input id="q-year" type="number" placeholder="e.g. 2018" data-testid="qualification-year-input" {...register('yearCompleted')} />
                {errors.yearCompleted && <p className="text-xs text-destructive">{errors.yearCompleted.message}</p>}
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-file">Copy of the degree (optional)</Label>
                <input
                  id="q-file"
                  ref={fileRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  className="block w-full text-sm"
                  data-testid="qualification-file-input"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                <p className="text-xs text-muted-foreground">PDF, JPG or PNG, up to 10 MB.</p>
              </div>
            </div>
            <Button type="submit" disabled={pending}>
              {pending ? 'Saving…' : 'Add qualification'}
            </Button>
          </>
        )}
      </form>

      <div className="rounded-lg border bg-card">
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 className="font-semibold">On file</h2>
          <span className="text-sm text-muted-foreground">{qualifications.length}</span>
        </div>
        {qualifications.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">No qualifications recorded yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-5 py-2 font-medium">Staff</th>
                <th scope="col" className="px-3 py-2 font-medium">Qualification</th>
                <th scope="col" className="px-3 py-2 font-medium">From</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-5 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {qualifications.map((q) => (
                <tr key={q.id} data-testid={`qualification-row-${q.id}`}>
                  <td className="px-5 py-3 font-medium">{q.staffName}</td>
                  <td className="px-3 py-3">
                    {LEVEL_LABEL[q.level]}, {q.discipline}
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">
                    {q.institution}, {q.year_completed}
                  </td>
                  <td className={`px-3 py-3 ${STATUS[q.verification_status].className}`} data-testid={`qualification-status-${q.id}`}>
                    {STATUS[q.verification_status].label}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    {q.document_id && (
                      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => openFile(q.document_id!)} data-testid={`qualification-view-doc-${q.id}`}>
                        View copy
                      </Button>
                    )}
                    {canVerify && q.verification_status === 'pending' && (
                      <>
                        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => decide(q.id, 'verified')} data-testid={`qualification-verify-${q.id}`}>
                          Verify
                        </Button>
                        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => decide(q.id, 'rejected')} data-testid={`qualification-reject-${q.id}`}>
                          Reject
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
