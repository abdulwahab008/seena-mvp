import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor } from '@/lib/hr/current-role';
import { pickActiveCampus } from '@/lib/campus-context';
import { formatDatePk } from '@/lib/dates';
import { formatPkr } from '@/lib/challan/html';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { AddApplicantButton, ApplicantBoard, NewOpeningButton, OpeningActions, OpeningForm } from './recruitment-forms';

export const metadata = { title: 'Recruitment' };

export const dynamic = 'force-dynamic';

const RECRUITERS = ['super_admin', 'owner', 'principal', 'vice_principal', 'hr_manager'];

export default async function RecruitmentPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const actor = await getCurrentActor();
  if (!actor || !RECRUITERS.includes(actor.role)) notFound();
  const { job } = await searchParams;

  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id, name').eq('status', 'active').order('code');
  const campus = await pickActiveCampus(campuses);
  if (!campus) return <EmptyState title="No campus selected" description="Choose a campus from the switcher at the top." />;

  const { data: openings } = await supabase
    .from('job_opening')
    .select('id, title, positions, status, closes_on, salary_range, description, job_application(stage)')
    .eq('campus_id', campus.id)
    .order('created_at', { ascending: false });
  const selected = (openings ?? []).find((o) => o.id === job) ?? (openings ?? [])[0];
  const { data: applicants } = selected
    ? await supabase
        .from('job_application')
        .select('id, candidate_name, phone, email, qualification, experience_yrs, source, stage, interview_at, offer_salary_paisa, offer_joining_on, job_application_event(to_stage, note, created_at), interview_score(subject_knowledge, communication, teaching_demo, attitude, recommendation)')
        .eq('job_opening_id', selected.id)
        .order('created_at')
    : { data: [] };

  const list = openings ?? [];
  if (list.length === 0) {
    return (
      <>
        <PageHeader title="Recruitment" description="Post a job, add the people who apply, and move each one from application to hire." />
        <div className="mx-auto max-w-2xl rounded-lg border bg-card p-6">
          <h2 className="text-lg font-semibold">Post your first job opening</h2>
          <p className="mb-5 text-sm text-muted-foreground">Once it is posted you can add applicants to it and track interviews, offers and hiring.</p>
          <OpeningForm campusId={campus.id} />
        </div>
      </>
    );
  }

  const stages = (selected?.job_application ?? []).map((a) => a.stage);
  const count = (s: string) => stages.filter((x) => x === s).length;

  return (
    <>
      <PageHeader title="Recruitment" description="Post a job, add the people who apply, and move each one from application to hire." actions={<NewOpeningButton campusId={campus.id} />} />
      <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
        <nav className="h-fit rounded-lg border bg-card" aria-label="Openings">
          <h2 className="border-b px-4 py-3 text-sm font-semibold">Openings ({list.length})</h2>
          <ul className="divide-y">
            {list.map((o) => {
              const inProgress = (o.job_application ?? []).filter((a) => !['hired', 'rejected', 'withdrawn'].includes(a.stage)).length;
              const hired = (o.job_application ?? []).filter((a) => a.stage === 'hired').length;
              return (
                <li key={o.id}>
                  <Link
                    href={`/staff/recruitment?job=${o.id}`}
                    className={cn('block border-l-2 px-4 py-3 text-sm', o.id === selected?.id ? 'border-l-primary bg-primary/5' : 'border-l-transparent hover:bg-muted/50')}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{o.title}</span>
                      <Badge variant={o.status === 'open' ? 'success' : o.status === 'on_hold' ? 'warning' : 'outline'}>{STATUS[o.status] ?? o.status}</Badge>
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {inProgress} in progress · {hired} of {o.positions} hired
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {selected && (
          <section className="space-y-4">
            <div className="rounded-lg border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">{selected.title}</h2>
                  <p className="text-sm text-muted-foreground">
                    {selected.positions} {selected.positions === 1 ? 'post' : 'posts'}
                    {selected.salary_range ? ` · ${selected.salary_range}` : ''}
                    {selected.closes_on ? ` · closes ${formatDatePk(selected.closes_on)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <OpeningActions
                    campusId={campus.id}
                    opening={{
                      id: selected.id,
                      title: selected.title,
                      positions: selected.positions,
                      salaryRange: selected.salary_range ?? '',
                      closesOn: selected.closes_on ?? '',
                      description: selected.description ?? '',
                      status: selected.status,
                    }}
                  />
                  {selected.status !== 'closed' && <AddApplicantButton jobOpeningId={selected.id} />}
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {PIPELINE.map(([key, label]) => (
                  <div key={key} className={cn('rounded-md border px-3 py-2', count(key) > 0 ? 'border-primary/30 bg-primary/5' : 'bg-muted')}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className={cn('text-lg font-semibold tabular-nums', count(key) > 0 ? 'text-primary' : 'text-muted-foreground')}>{count(key)}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <ApplicantBoard
              applicants={(applicants ?? []).map((a) => ({
                id: a.id,
                name: a.candidate_name,
                contact: [a.phone, a.email].filter(Boolean).join(' · '),
                profile: [a.qualification, a.experience_yrs ? `${a.experience_yrs} yrs` : null, a.source].filter(Boolean).join(' · '),
                stage: a.stage,
                interviewAt: a.interview_at,
                score: scoreSummary(a.interview_score ?? []),
                offer: a.offer_salary_paisa ? `Offer: ${formatPkr(a.offer_salary_paisa)} a month from ${a.offer_joining_on ? formatDatePk(a.offer_joining_on) : 'a date to agree'}` : null,
                lastNote: [...(a.job_application_event ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at)).find((e) => e.note)?.note ?? null,
              }))}
            />
          </section>
        )}
      </div>
    </>
  );
}

const STATUS: Record<string, string> = { open: 'Open', on_hold: 'On hold', closed: 'Closed' };
const PIPELINE: [string, string][] = [
  ['applied', 'Applied'],
  ['shortlisted', 'Shortlisted'],
  ['interview', 'Interview'],
  ['offered', 'Offered'],
  ['hired', 'Hired'],
];

function scoreSummary(scores: { subject_knowledge: number; communication: number; teaching_demo: number; attitude: number; recommendation: string }[]): string | null {
  if (scores.length === 0) return null;
  const avg = scores.reduce((n, x) => n + (x.subject_knowledge + x.communication + x.teaching_demo + x.attitude) / 4, 0) / scores.length;
  const hires = scores.filter((x) => x.recommendation === 'hire').length;
  return `${avg.toFixed(1)} / 5 from ${scores.length} ${scores.length === 1 ? 'interviewer' : 'interviewers'}, ${hires} recommend hiring`;
}
