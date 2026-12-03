'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { addApplicant, moveApplicant, saveOpening } from './actions';
import { HireModal, OfferModal, ScoreModal } from './hiring-modals';
import { formatDateTimePk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/ui/date-picker';

const openingSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(150),
  positions: z.string().regex(/^\d+$/, 'Enter a number'),
  salaryRange: z.string().max(100),
  closesOn: z.string(),
  description: z.string().max(4000),
});

export type OpeningValues = { id: string; title: string; positions: number; salaryRange: string; closesOn: string; description: string; status: string };

export function OpeningForm({ campusId, opening, onDone }: { campusId: string; opening?: OpeningValues; onDone?: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const blank = opening
    ? { title: opening.title, positions: String(opening.positions), salaryRange: opening.salaryRange, closesOn: opening.closesOn, description: opening.description }
    : { title: '', positions: '1', salaryRange: '', closesOn: '', description: '' };
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof openingSchema>>({ resolver: zodResolver(openingSchema), defaultValues: blank });
  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await saveOpening({ ...v, campusId, openingId: opening?.id, status: opening?.status });
      if (r.error) return void toast.error(r.error);
      toast.success(opening ? 'Opening updated.' : 'Opening posted.');
      onDone?.();
      if (opening) return void router.refresh();
      reset(blank);
      router.push(`/staff/recruitment?job=${r.id}`);
    }),
  );
  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${uid}job-title`}>Job title</Label>
        <Input id={`${uid}job-title`} placeholder="e.g. Maths Teacher" {...register('title')} />
        {errors.title && <p className="text-sm text-destructive">{errors.title.message}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${uid}job-positions`}>Number of posts</Label>
        <Input id={`${uid}job-positions`} type="number" min={1} {...register('positions')} />
        {errors.positions && <p className="text-sm text-destructive">{errors.positions.message}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${uid}job-closes`}>Applications close on (optional)</Label>
        <Controller control={control} name="closesOn" render={({ field }) => <DatePicker id={`${uid}job-closes`} placeholder="Pick a date" value={field.value ?? ''} onChange={field.onChange} onBlur={field.onBlur} />} />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${uid}job-salary`}>Salary range (optional)</Label>
        <Input id={`${uid}job-salary`} placeholder="e.g. PKR 60,000 – 80,000" {...register('salaryRange')} />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${uid}job-description`}>Requirements (optional)</Label>
        <Textarea id={`${uid}job-description`} rows={4} placeholder="Qualification, experience, subjects…" {...register('description')} />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : opening ? 'Save changes' : 'Post opening'}
        </Button>
      </div>
    </form>
  );
}

export function NewOpeningButton({ campusId }: { campusId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>New opening</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="New job opening" size="lg">
        <OpeningForm campusId={campusId} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

const OPENING_STATUS: [string, string][] = [
  ['open', 'Open'],
  ['on_hold', 'On hold'],
  ['closed', 'Closed'],
];

export function OpeningActions({ campusId, opening }: { campusId: string; opening: OpeningValues }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const setStatus = (status: string) =>
    startTransition(async () => {
      const r = await saveOpening({ ...opening, positions: String(opening.positions), campusId, openingId: opening.id, status });
      if (r.error) return void toast.error(r.error);
      toast.success(status === 'closed' ? 'Opening closed.' : status === 'on_hold' ? 'Opening put on hold.' : 'Opening reopened.');
      router.refresh();
    });
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Opening status"
        className="h-10 rounded-md border bg-background px-2 text-sm"
        value={opening.status}
        disabled={pending}
        onChange={(e) => setStatus(e.target.value)}
        data-testid="opening-status"
      >
        {OPENING_STATUS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <Button variant="outline" onClick={() => setEditing(true)}>
        Edit
      </Button>
      <Modal open={editing} onClose={() => setEditing(false)} title="Edit job opening" size="lg">
        <OpeningForm campusId={campusId} opening={opening} onDone={() => setEditing(false)} />
      </Modal>
    </div>
  );
}

const applicantSchema = z.object({
  candidateName: z.string().trim().min(1, 'Enter a name').max(200),
  phone: z.string().max(30),
  email: z.string().max(200),
  cnic: z.string().max(15),
  qualification: z.string().max(300),
  experienceYrs: z.string(),
  source: z.string().max(100),
});

function ApplicantForm({ jobOpeningId, onDone }: { jobOpeningId: string; onDone: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const blank = { candidateName: '', phone: '', email: '', cnic: '', qualification: '', experienceYrs: '', source: '' };
  const { register, handleSubmit, formState: { errors } } = useForm<z.infer<typeof applicantSchema>>({ resolver: zodResolver(applicantSchema), defaultValues: blank });
  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await addApplicant({ ...v, jobOpeningId });
      if (r.error) return void toast.error(r.error);
      toast.success('Applicant added.');
      onDone();
      router.refresh();
    }),
  );
  const field = (id: string, label: string, name: keyof z.infer<typeof applicantSchema>, type = 'text', placeholder?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} placeholder={placeholder} {...register(name)} />
    </div>
  );
  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="app-name">Candidate name</Label>
        <Input id="app-name" {...register('candidateName')} />
        {errors.candidateName && <p className="text-sm text-destructive">{errors.candidateName.message}</p>}
      </div>
      {field('app-phone', 'Mobile', 'phone', 'tel', '03xx-xxxxxxx')}
      {field('app-email', 'Email', 'email', 'email')}
      {field('app-cnic', 'CNIC', 'cnic', 'text', '35202-1234567-1')}
      {field('app-experience', 'Experience (years)', 'experienceYrs', 'number')}
      {field('app-qualification', 'Qualification', 'qualification', 'text', 'e.g. MSc Mathematics')}
      {field('app-source', 'How they heard of the job', 'source', 'text', 'e.g. Newspaper, referral')}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Adding…' : 'Add applicant'}
        </Button>
      </div>
    </form>
  );
}

export function AddApplicantButton({ jobOpeningId }: { jobOpeningId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>New applicant</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="New applicant" size="lg">
        <ApplicantForm jobOpeningId={jobOpeningId} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

type Applicant = { id: string; name: string; contact: string; profile: string; stage: string; interviewAt: string | null; lastNote: string | null; score: string | null; offer: string | null };
type Stage = 'shortlisted' | 'interview' | 'offered' | 'hired' | 'rejected' | 'withdrawn';

const NEXT: Record<string, Stage[]> = {
  applied: ['shortlisted', 'rejected'],
  shortlisted: ['interview', 'rejected'],
  interview: ['offered', 'rejected'],
  offered: ['hired', 'withdrawn'],
};
const LABEL: Record<string, string> = {
  applied: 'Applied', shortlisted: 'Shortlisted', interview: 'Interview', offered: 'Offered', hired: 'Hired', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
const ACTION: Record<Stage, string> = { shortlisted: 'Shortlist', interview: 'Schedule interview', offered: 'Make offer', hired: 'Mark hired', rejected: 'Reject', withdrawn: 'Withdrew' };
const ORDER = ['applied', 'shortlisted', 'interview', 'offered', 'hired', 'rejected', 'withdrawn'];

const moveSchema = z.object({ note: z.string().max(1000), interviewAt: z.string() });

function MoveModal({ applicant, stage, onClose }: { applicant: Applicant; stage: Stage; onClose: () => void }) {
  const [pending, startTransition] = useTransition();
  const { register, handleSubmit } = useForm<z.infer<typeof moveSchema>>({ resolver: zodResolver(moveSchema), defaultValues: { note: '', interviewAt: '' } });
  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await moveApplicant({
        applicationId: applicant.id,
        stage,
        note: v.note || undefined,
        interviewAt: v.interviewAt ? new Date(v.interviewAt).toISOString() : undefined,
      });
      if (r.error) return void toast.error(r.error);
      toast.success(`${applicant.name}: ${LABEL[stage]?.toLowerCase()}.`);
      onClose();
    }),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`${ACTION[stage]}: ${applicant.name}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="submit" form="move-form" disabled={pending}>Save</Button>
        </>
      }
    >
      <form id="move-form" onSubmit={onSubmit} className="space-y-2" noValidate>
        {stage === 'interview' && (
          <>
            <Label htmlFor="move-when">Interview time</Label>
            <Input id="move-when" type="datetime-local" {...register('interviewAt')} />
          </>
        )}
        <Label htmlFor="move-note">Note (optional)</Label>
        <Textarea id="move-note" {...register('note')} />
      </form>
    </Modal>
  );
}

export function ApplicantBoard({ applicants }: { applicants: Applicant[] }) {
  const [moving, setMoving] = useState<{ applicant: Applicant; stage: Stage } | null>(null);
  const [scoring, setScoring] = useState<Applicant | null>(null);
  if (applicants.length === 0)
    return (
      <div className="rounded-lg border border-dashed bg-card px-5 py-10 text-center text-sm text-muted-foreground">
        No applicants yet. Click <span className="font-medium text-foreground">New applicant</span> to add the first one.
      </div>
    );
  const sorted = [...applicants].sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage));
  return (
    <div className="divide-y rounded-lg border bg-card">
      {sorted.map((a) => (
        <div key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 text-sm" data-testid="applicant-row">
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium">
              {a.name}{' '}
              <Badge variant={a.stage === 'hired' ? 'success' : a.stage === 'rejected' || a.stage === 'withdrawn' ? 'outline' : 'primary'} data-testid="applicant-stage">
                {LABEL[a.stage]}
              </Badge>
            </p>
            {a.contact && <p className="text-muted-foreground">{a.contact}</p>}
            {a.profile && <p className="text-muted-foreground">{a.profile}</p>}
            {a.stage === 'interview' && a.interviewAt && <p>Interview: {formatDateTimePk(a.interviewAt)}</p>}
            {a.score && <p data-testid="applicant-score">Interview score: {a.score}</p>}
            {a.offer && <p data-testid="applicant-offer">{a.offer}</p>}
            {a.lastNote && <p className="italic text-muted-foreground">“{a.lastNote}”</p>}
          </div>
          <div className="flex flex-wrap gap-1">
            {a.stage === 'interview' && (
              <Button size="sm" variant="outline" onClick={() => setScoring(a)}>
                Score interview
              </Button>
            )}
            {(NEXT[a.stage] ?? []).map((s) => (
              <Button key={s} size="sm" variant={s === 'rejected' || s === 'withdrawn' ? 'ghost' : 'outline'} onClick={() => setMoving({ applicant: a, stage: s })}>
                {ACTION[s]}
              </Button>
            ))}
          </div>
        </div>
      ))}
      {moving?.stage === 'offered' && <OfferModal applicationId={moving.applicant.id} name={moving.applicant.name} onClose={() => setMoving(null)} />}
      {moving?.stage === 'hired' && <HireModal applicationId={moving.applicant.id} name={moving.applicant.name} onClose={() => setMoving(null)} />}
      {moving && moving.stage !== 'offered' && moving.stage !== 'hired' && <MoveModal applicant={moving.applicant} stage={moving.stage} onClose={() => setMoving(null)} />}
      {scoring && <ScoreModal applicationId={scoring.id} name={scoring.name} onClose={() => setScoring(null)} />}
    </div>
  );
}
