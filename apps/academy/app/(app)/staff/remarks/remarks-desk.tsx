'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { decideRemark, editRemark, setApproval, submitRemark } from './actions';
import { formatDatePk } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Textarea } from '@/components/ui/textarea';

export type StudentOption = { id: string; name: string; gr: string; cls?: string };
export type Note = {
  remarkId: string;
  versionId: string;
  student: string;
  gr: string;
  author: string;
  mine: boolean;
  body: string;
  language: 'en' | 'ur';
  status: 'pending' | 'approved' | 'rejected';
  reason: string | null;
  written: string;
  parentsSeeEarlier: boolean;
};
type Setting = { campusId: string; campus: string; approvalRequired: boolean };

const STATUS: Record<Note['status'], { label: string; variant: 'warning' | 'success' | 'destructive' }> = {
  pending: { label: 'Waiting for principal', variant: 'warning' },
  approved: { label: 'Parents can see it', variant: 'success' },
  rejected: { label: 'Sent back', variant: 'destructive' },
};

const noteSchema = z.object({
  studentId: z.string().min(1, 'Choose a student.'),
  body: z.string().trim().min(1, 'Write the note.').max(2000, 'Keep it under 2000 characters.'),
  language: z.enum(['en', 'ur']),
});
type NoteValues = z.infer<typeof noteSchema>;

/** `notes` is one page of every note; `toCheck` and `mine` are complete. */
export function RemarksDesk({
  students,
  notes,
  toCheck,
  mine,
  settings,
  canApprove,
  pager,
}: {
  students: StudentOption[];
  notes: Note[];
  toCheck: Note[];
  mine: Note[];
  settings: Setting[];
  canApprove: boolean;
  pager?: ReactNode;
}) {
  const tabs = canApprove
    ? ([['check', `To check (${toCheck.length})`], ['all', 'All notes'], ['write', 'Write a note'], ['settings', 'Settings']] as const)
    : ([['write', 'Write a note'], ['mine', `My notes (${mine.length})`]] as const);
  const [tab, setTab] = useState<string>(tabs[0][0]);
  const approvalOn = settings.some((s) => s.approvalRequired);

  return (
    <div className="space-y-5">
      <div className="flex gap-1 border-b" role="tablist">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === key ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'write' && <WriteNote students={students} approvalOn={approvalOn} onDone={() => setTab(canApprove ? 'all' : 'mine')} />}
      {tab === 'mine' && <NoteList notes={mine} empty="You have not written any notes yet." showAuthor={false} />}
      {tab === 'check' && <CheckQueue notes={toCheck} />}
      {tab === 'all' && (
        <>
          <NoteList notes={notes} empty="No notes have been written yet." showAuthor />
          {pager}
        </>
      )}
      {tab === 'settings' && <Settings settings={settings} />}
    </div>
  );
}

function WriteNote({ students, approvalOn, onDone }: { students: StudentOption[]; approvalOn: boolean; onDone: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const { register, handleSubmit, watch, setValue, reset, formState: { errors } } = useForm<NoteValues>({
    resolver: zodResolver(noteSchema),
    defaultValues: { studentId: '', body: '', language: 'en' },
  });
  const language = watch('language');
  const q = search.trim().toLowerCase();
  const shown = q ? students.filter((s) => s.name.toLowerCase().includes(q) || s.gr.toLowerCase().includes(q)) : students;

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await submitRemark(v);
      if (r.error) return void toast.error(r.error);
      toast.success(approvalOn ? 'Note sent to the principal to check.' : 'Note sent. Parents can see it now.');
      reset({ studentId: '', body: '', language: v.language });
      router.refresh();
      onDone();
    }),
  );

  if (students.length === 0) {
    return (
      <p className="rounded-lg border border-dashed bg-card px-5 py-10 text-center text-sm text-muted-foreground">
        You are not the class or subject teacher of any section yet, so there is no one to write about. Ask the principal to assign your classes.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="max-w-2xl space-y-4 rounded-lg border bg-card p-5" noValidate>
      <p className="text-sm text-muted-foreground">
        {approvalOn ? 'The principal reads each note before parents see it.' : 'Parents see the note as soon as you send it.'} Keep it factual and kind; parents can screenshot and share it.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="note-student">Student</Label>
        {students.length > 15 && <Input aria-label="Find a student" placeholder="Type a name or GR number…" value={search} onChange={(e) => setSearch(e.target.value)} />}
        <select id="note-student" className="h-10 w-full rounded-md border bg-background px-2 text-sm" {...register('studentId')}>
          <option value="">Choose a student…</option>
          {shown.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {s.gr}
              {s.cls ? ` · ${s.cls}` : ''}
            </option>
          ))}
        </select>
        {errors.studentId && <p className="text-sm text-destructive">{errors.studentId.message}</p>}
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="note-body">Note</Label>
          <span className="flex gap-1 text-xs">
            {(['en', 'ur'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setValue('language', l)}
                className={cn('rounded px-2 py-0.5', language === l ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
              >
                {l === 'en' ? 'English' : 'اردو'}
              </button>
            ))}
          </span>
        </div>
        <Textarea
          id="note-body"
          rows={5}
          dir={language === 'ur' ? 'rtl' : 'ltr'}
          placeholder={language === 'ur' ? 'یہاں نوٹ لکھیں…' : 'e.g. Ayesha has improved a lot in reading this month. Please keep reading with her at home.'}
          {...register('body')}
        />
        {errors.body && <p className="text-sm text-destructive">{errors.body.message}</p>}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? 'Sending…' : 'Send note'}
      </Button>
    </form>
  );
}

function NoteList({ notes, empty, showAuthor }: { notes: Note[]; empty: string; showAuthor: boolean }) {
  const [editing, setEditing] = useState<Note | null>(null);
  if (notes.length === 0) return <p className="rounded-lg border border-dashed bg-card px-5 py-10 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <ul className="divide-y rounded-lg border bg-card">
        {notes.map((n) => (
          <li key={n.remarkId} className="space-y-2 px-5 py-4 text-sm" data-testid="note-row">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-medium">{n.student}</span> <span className="text-xs text-muted-foreground">{n.gr}</span>
                {showAuthor && <span className="text-muted-foreground"> · by {n.author}</span>}
              </span>
              <span className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{formatDatePk(n.written.slice(0, 10))}</span>
                <Badge variant={STATUS[n.status].variant}>{STATUS[n.status].label}</Badge>
              </span>
            </div>
            <p dir={n.language === 'ur' ? 'rtl' : 'ltr'} className="whitespace-pre-wrap">
              {n.body}
            </p>
            {n.status === 'rejected' && n.reason && <p className="rounded-md bg-destructive/5 px-3 py-2 text-destructive">Principal: {n.reason}</p>}
            {n.parentsSeeEarlier && <p className="text-xs text-muted-foreground">Parents still see the earlier approved version until this change is approved.</p>}
            {n.mine && (
              <Button size="sm" variant="outline" onClick={() => setEditing(n)}>
                {n.status === 'rejected' ? 'Fix and resend' : 'Change'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {editing && <EditNote note={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const editSchema = noteSchema.omit({ studentId: true });

function EditNote({ note, onClose }: { note: Note; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { register, handleSubmit, watch, formState: { errors } } = useForm<z.infer<typeof editSchema>>({
    resolver: zodResolver(editSchema),
    defaultValues: { body: note.body, language: note.language },
  });
  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await editRemark({ ...v, remarkId: note.remarkId });
      if (r.error) return void toast.error(r.error);
      toast.success('Note updated.');
      router.refresh();
      onClose();
    }),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Change the note about ${note.student}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="edit-note" disabled={pending}>
            Save
          </Button>
        </>
      }
    >
      <form id="edit-note" onSubmit={onSubmit} className="space-y-2" noValidate>
        <Label htmlFor="edit-note-body">Note</Label>
        <Textarea id="edit-note-body" rows={6} dir={watch('language') === 'ur' ? 'rtl' : 'ltr'} {...register('body')} />
        {errors.body && <p className="text-sm text-destructive">{errors.body.message}</p>}
      </form>
    </Modal>
  );
}

const reasonSchema = z.object({ reason: z.string().trim().min(1, 'Tell the teacher what to change.').max(500) });

function CheckQueue({ notes }: { notes: Note[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sendingBack, setSendingBack] = useState<Note | null>(null);
  const approve = (n: Note) =>
    startTransition(async () => {
      const r = await decideRemark({ versionId: n.versionId, action: 'approved' });
      if (r.error) return void toast.error(r.error);
      toast.success(`Approved. ${n.student}'s parents can see it now.`);
      router.refresh();
    });
  if (notes.length === 0) return <p className="rounded-lg border border-dashed bg-card px-5 py-10 text-center text-sm text-muted-foreground">Nothing to check. New notes from teachers appear here.</p>;
  return (
    <>
      <ul className="space-y-3">
        {notes.map((n) => (
          <li key={n.versionId} className="space-y-3 rounded-lg border bg-card p-5 text-sm" data-testid="check-row">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-medium">{n.student}</span> <span className="text-xs text-muted-foreground">{n.gr}</span>
                <span className="text-muted-foreground"> · by {n.author}, {formatDatePk(n.written.slice(0, 10))}</span>
              </span>
            </div>
            <p dir={n.language === 'ur' ? 'rtl' : 'ltr'} className="whitespace-pre-wrap rounded-md bg-muted/40 px-3 py-2">
              {n.body}
            </p>
            <div className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => approve(n)}>
                Approve
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => setSendingBack(n)}>
                Send back
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {sendingBack && <SendBack note={sendingBack} onClose={() => setSendingBack(null)} />}
    </>
  );
}

function SendBack({ note, onClose }: { note: Note; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { register, handleSubmit, formState: { errors } } = useForm<z.infer<typeof reasonSchema>>({ resolver: zodResolver(reasonSchema), defaultValues: { reason: '' } });
  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await decideRemark({ versionId: note.versionId, action: 'rejected', reason: v.reason });
      if (r.error) return void toast.error(r.error);
      toast.success(`Sent back to ${note.author}.`);
      router.refresh();
      onClose();
    }),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Send back the note about ${note.student}`}
      description="The teacher sees your reason and can fix the note. Parents never see a note that was sent back."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="send-back" disabled={pending}>
            Send back
          </Button>
        </>
      }
    >
      <form id="send-back" onSubmit={onSubmit} className="space-y-2" noValidate>
        <Label htmlFor="send-back-reason">What should the teacher change?</Label>
        <Textarea id="send-back-reason" rows={3} placeholder="e.g. Please remove the comparison with other students." {...register('reason')} />
        {errors.reason && <p className="text-sm text-destructive">{errors.reason.message}</p>}
      </form>
    </Modal>
  );
}

function Settings({ settings }: { settings: Setting[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const toggle = (s: Setting) =>
    startTransition(async () => {
      const r = await setApproval(s.campusId, !s.approvalRequired);
      if (r.error) return void toast.error(r.error);
      toast.success(s.approvalRequired ? 'Notes now go straight to parents.' : 'You will check every note before parents see it.');
      router.refresh();
    });
  return (
    <div className="max-w-2xl space-y-4">
      {settings.map((s) => (
        <div key={s.campusId} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-5">
          <div>
            <p className="font-medium">{settings.length > 1 ? s.campus : 'Check notes before parents see them'}</p>
            <p className="text-sm text-muted-foreground">
              {s.approvalRequired ? 'On: you read every note first, then approve it or send it back.' : 'Off: teachers’ notes reach parents straight away.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={s.approvalRequired}
            aria-label={`Check notes before parents see them${settings.length > 1 ? ` at ${s.campus}` : ''}`}
            disabled={pending}
            onClick={() => toggle(s)}
            className={cn('relative h-6 w-11 rounded-full transition-colors', s.approvalRequired ? 'bg-primary' : 'bg-muted-foreground/30')}
          >
            <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-card shadow transition-all', s.approvalRequired ? 'start-[22px]' : 'start-0.5')} />
          </button>
        </div>
      ))}
      <p className="text-sm text-muted-foreground">
        We recommend keeping this on. A written note about a child that a parent can screenshot and share can cause trouble for the teacher and the school if it is worded badly.
      </p>
    </div>
  );
}
