'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { assignTicket, logComplaint } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Textarea } from '@/components/ui/textarea';
import { SelectFinder } from '@/components/ui/select-finder';

type Option = { id: string; name: string };
const selectCls = 'h-10 w-full rounded-md border bg-background px-2 text-sm';

const schema = z.object({
  campusId: z.string().min(1, 'Choose a campus.'),
  studentId: z.string(),
  category: z.enum(['fee', 'transport', 'teaching', 'discipline', 'other']),
  channel: z.enum(['phone', 'in_person', 'letter', 'other']),
  from: z.string().max(120),
  subject: z.string().trim().min(3, 'Write a short subject.').max(200),
  details: z.string().trim().min(1, 'Write what the complaint is about.').max(4000),
});
type Values = z.infer<typeof schema>;

/** For complaints that arrive by phone, in person or on paper, so they are tracked like the ones parents raise in the app. */
export function LogComplaintButton({ campuses, students }: { campuses: Option[]; students: (Option & { campusId: string })[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const blank: Values = { campusId: campuses[0]?.id ?? '', studentId: '', category: 'other', channel: 'phone', from: '', subject: '', details: '' };
  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: blank });
  const campusId = watch('campusId');
  const q = search.trim().toLowerCase();
  const shown = students.filter((s) => s.campusId === campusId && (!q || s.name.toLowerCase().includes(q)));

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await logComplaint({ ...v, studentId: v.studentId || undefined });
      if (r.error) return void toast.error(r.error);
      toast.success('Complaint logged.');
      reset(blank);
      setOpen(false);
      if (r.id) router.push(`/staff/tickets/${r.id}`);
      else router.refresh();
    }),
  );

  return (
    <>
      <Button onClick={() => setOpen(true)}>Log a complaint</Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Log a complaint"
        description="For a complaint that came by phone, in person or on paper. It gets a number and a reply deadline like one raised in the parent app."
        size="lg"
      >
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
          {campuses.length > 1 && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="lc-campus">Campus</Label>
              <select id="lc-campus" className={selectCls} {...register('campusId')}>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="lc-channel">How did it come in?</Label>
            <select id="lc-channel" className={selectCls} {...register('channel')}>
              <option value="phone">Phone call</option>
              <option value="in_person">In person</option>
              <option value="letter">Letter or application</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lc-from">From (optional)</Label>
            <Input id="lc-from" placeholder="e.g. Ali's father, 0300-1234567" {...register('from')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lc-category">About</Label>
            <select id="lc-category" className={selectCls} {...register('category')}>
              <option value="fee">Fees</option>
              <option value="transport">Transport</option>
              <option value="teaching">Teaching</option>
              <option value="discipline">Discipline</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lc-student">Student (optional)</Label>
            {students.length > 15 && <Input aria-label="Find a student" placeholder="Type a name…" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-1.5" />}
            <select id="lc-student" className={selectCls} {...register('studentId')}>
              <option value="">Not about one student</option>
              {shown.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="lc-subject">Subject</Label>
            <Input id="lc-subject" placeholder="e.g. Van came late three days this week" {...register('subject')} />
            {errors.subject && <p className="text-sm text-destructive">{errors.subject.message}</p>}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="lc-details">What did they say?</Label>
            <Textarea id="lc-details" rows={4} {...register('details')} />
            {errors.details && <p className="text-sm text-destructive">{errors.details.message}</p>}
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? 'Saving…' : 'Log complaint'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function AssignControl({ ticketId, assignedTo, staff }: { ticketId: string; assignedTo: string | null; staff: Option[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const change = (value: string) =>
    startTransition(async () => {
      const r = await assignTicket(ticketId, value || null);
      if (r.error) return void toast.error(r.error);
      toast.success(value ? 'Assigned. They have been notified.' : 'Unassigned.');
      router.refresh();
    });
  return (
    <div className="flex items-center gap-2 text-sm">
      <Label htmlFor="ticket-assignee" className="shrink-0">
        Assigned to
      </Label>
      <select id="ticket-assignee" value={assignedTo ?? ''} disabled={pending} onChange={(e) => change(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
        <option value="">No one yet</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <SelectFinder />
    </div>
  );
}
